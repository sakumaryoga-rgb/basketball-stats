-- 041: 大会の開始・終了時刻と、大会単位の出欠
--
-- 前提: 040 を適用済みであること。036〜040 は変更しない(040 の関数は同じシグネチャのまま置き換える)。
--
-- 1. 大会の開始・終了時刻(任意)
--   tournaments に start_time / end_time(time、null = 未設定)を追加する。既存の大会は両方 null(= 終日の予定)のまま。
--   開始・終了の両方があるときは、終了は開始より後(練習 practice_sessions と同じ制約)。
--
-- 2. 大会単位の出欠
--   event_attendance の event_kind に 'tournament'(event_id = 大会のID)を加える。
--   大会自体への出欠と、大会に属する個別の公式戦('official'、event_id = 試合のID)への出欠は別の行として持つ
--   (個別の試合の回答から大会の出欠を作らない。既存の公式戦の出欠は変更しない)。
--   参照整合性: 生成列 tournament_id(event_kind = 'tournament' のときだけ値が入る)で tournaments を参照し、
--   大会を削除すると、その大会の出欠も削除される(練習・公式戦と同じ)。
--   回答の照合(schedule_key)は、大会の 日付|開始|終了|場所(公式戦と同じ形式)。大会の日時・場所を変えると、それまでの回答は再確認待ちになる。
--
-- 権限
--   ・tournaments の RLS は変更しない(チームのメンバーが読み書きできる。追加の列も同じ)
--   ・event_attendance の RLS ポリシーは変更しない。予定の判定(app_private.event_belongs_to_team)に大会を加えるため、
--     大会の出欠も「メンバー + 通常選手 + そのチームの大会 + スケジュール調整(プロ版)の利用権限」で読み書きできる
--   ・スケジュール共有リンク(039・040)の対象は変えない(練習・公式戦のみ。大会は共有リンクに含めない)
--   ・保存期間: 大会の出欠も、大会の日程から1年(日本時間)で削除の対象にする(削除処理を置き換え。自動削除は開始しない)
--
-- 後方互換性
--   ・追加の列はすべて null 可・既定値なし。古いバージョンのアプリ(列を送らない)からの大会の作成・変更はそのまま動く
--   ・既存の出欠の行・主キー・列は変わらない(生成列の追加のみ)
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.event_attendance') is null or to_regclass('public.practice_sessions') is null then
    raise exception '先に 040_practice_sessions.sql を適用してください';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. 大会の開始・終了時刻
-- ---------------------------------------------------------------------------
alter table public.tournaments add column if not exists start_time time;
alter table public.tournaments add column if not exists end_time time;
alter table public.tournaments drop constraint if exists tournaments_time_order;
alter table public.tournaments add constraint tournaments_time_order
  check (start_time is null or end_time is null or end_time > start_time);

-- ---------------------------------------------------------------------------
-- 2. 大会単位の出欠
-- ---------------------------------------------------------------------------
-- event_kind の制約を置き換える(040 で列に付けた check の名前は自動のため、定義から探して外す)
do $$
declare r record;
begin
  for r in
    select c.conname from pg_constraint c
     where c.conrelid = 'public.event_attendance'::regclass and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%event_kind%'
  loop
    execute format('alter table public.event_attendance drop constraint %I', r.conname);
  end loop;
end;
$$;
alter table public.event_attendance add constraint event_attendance_event_kind_check
  check (event_kind in ('practice', 'official', 'tournament'));

alter table public.event_attendance add column if not exists tournament_id uuid
  generated always as (case when event_kind = 'tournament' then event_id end) stored
  references public.tournaments(id) on delete cascade;
create index if not exists idx_event_attendance_tournament on public.event_attendance(tournament_id) where tournament_id is not null;

-- 大会の日時・場所の識別子(アプリの scheduleKey と同じ形式。公式戦の schedule_key_of と同じ作り方)
create or replace function app_private.tournament_key(p_tournament public.tournaments)
returns text
language sql immutable set search_path = '' as $$
  select p_tournament.game_date::text || '|' || coalesce(left(p_tournament.start_time::text, 5), '') || '|'
      || coalesce(left(p_tournament.end_time::text, 5), '') || '|'
      || regexp_replace(coalesce(p_tournament.location, ''),
           '^[[:space:]   -     　﻿]+|[[:space:]   -     　﻿]+$',
           '', 'g');
$$;
revoke all on function app_private.tournament_key(public.tournaments) from public, anon, authenticated, service_role;

-- その予定(練習・公式戦・大会)が、そのチームのものか(040 の関数に大会を加える。シグネチャ・権限は同じ)
create or replace function app_private.event_belongs_to_team(p_team_id uuid, p_kind text, p_event_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'practice' then exists (select 1 from public.practice_sessions s where s.id = p_event_id and s.team_id = p_team_id)
    when 'official' then exists (select 1 from public.games g where g.id = p_event_id and g.team_id = p_team_id and g.game_type = 'official')
    when 'tournament' then exists (select 1 from public.tournaments t where t.id = p_event_id and t.team_id = p_team_id)
    else false end;
$$;
revoke all on function app_private.event_belongs_to_team(uuid, text, uuid) from public, anon, authenticated, service_role;

-- 出欠の行の整合性(040 の関数に大会を加える。照合・保存期間・選手の確認は同じ)
create or replace function app_private.event_attendance_validate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_date date;
begin
  if new.event_kind = 'practice' then
    select app_private.practice_session_key(ps), ps.session_date into v_key, v_date
      from public.practice_sessions ps where ps.id = new.event_id and ps.team_id = new.team_id for share;
  elsif new.event_kind = 'official' then
    select app_private.schedule_key_of(g), g.game_date into v_key, v_date
      from public.games g where g.id = new.event_id and g.team_id = new.team_id and g.game_type = 'official' for share;
  elsif new.event_kind = 'tournament' then
    select app_private.tournament_key(t), t.game_date into v_key, v_date
      from public.tournaments t where t.id = new.event_id and t.team_id = new.team_id for share;
  end if;
  if v_date is null then
    raise exception 'この予定には回答できません' using errcode = '42501';
  end if;
  if not exists (select 1 from public.players p where p.id = new.player_id and p.team_id = new.team_id and p.guest_game_id is null) then
    raise exception 'この選手は回答できません' using errcode = '42501';
  end if;
  if new.response is null then
    new.schedule_key := null;
  else
    if v_date < app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date) then
      raise exception 'schedule_expired' using errcode = '22023', hint = '保存期間を過ぎた予定には回答できません';
    end if;
    if new.schedule_key is distinct from v_key then
      raise exception 'schedule_stale' using errcode = '40001', hint = '予定の日時・場所が変更されています';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function app_private.event_attendance_validate() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. 保存期間: 大会の出欠も、大会の日程から1年(日本時間)で削除の対象にする
--    (関数名・引数・戻り値の形は 040 と同じ。自動削除のジョブは開始しない)
-- ---------------------------------------------------------------------------
create or replace function app_private.count_expired_schedule_data(p_today date default (now() at time zone 'Asia/Tokyo')::date)
returns table (cutoff_date date, availability_rows bigint, attendance_rows bigint)
language sql stable security definer set search_path = '' as $$
  select app_private.schedule_retention_cutoff(p_today),
         (select count(*) from public.player_availability a where a.date < app_private.schedule_retention_cutoff(p_today)),
         (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id
           where g.game_date < app_private.schedule_retention_cutoff(p_today))
         + (select count(*) from public.event_attendance ea
              left join public.practice_sessions s on s.id = ea.session_id
              left join public.games g on g.id = ea.game_id
              left join public.tournaments t on t.id = ea.tournament_id
             where coalesce(s.session_date, g.game_date, t.game_date) < app_private.schedule_retention_cutoff(p_today));
$$;
revoke all on function app_private.count_expired_schedule_data(date) from public, anon, authenticated, service_role;

create or replace function app_private.purge_expired_schedule_data(
  p_today date default (now() at time zone 'Asia/Tokyo')::date,
  p_triggered_by text default 'cron'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cutoff date := app_private.schedule_retention_cutoff(p_today);
  v_share_before timestamptz := ((p_today - 30)::timestamp at time zone 'Asia/Tokyo');
  v_availability integer := 0;
  v_attendance integer := 0;
  v_event_attendance integer := 0;
  v_shares integer := 0;
  v_state text;
  v_message text;
begin
  begin
    delete from public.practice_attendance pa
     using public.games g
     where g.id = pa.game_id and g.game_date < v_cutoff;
    get diagnostics v_attendance = row_count;

    delete from public.event_attendance ea
     where (ea.session_id is not null and exists (select 1 from public.practice_sessions s where s.id = ea.session_id and s.session_date < v_cutoff))
        or (ea.game_id is not null and exists (select 1 from public.games g where g.id = ea.game_id and g.game_date < v_cutoff))
        or (ea.tournament_id is not null and exists (select 1 from public.tournaments t where t.id = ea.tournament_id and t.game_date < v_cutoff));
    get diagnostics v_event_attendance = row_count;

    delete from public.player_availability a where a.date < v_cutoff;
    get diagnostics v_availability = row_count;

    delete from public.schedule_shares s
     where s.expires_at < v_share_before or s.revoked_at < v_share_before;
    get diagnostics v_shares = row_count;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    insert into public.schedule_retention_runs(run_date, cutoff_date, status, error_code, error_message, triggered_by)
    values (p_today, v_cutoff, 'error', v_state, left(v_message, 500), left(p_triggered_by, 40));
    return jsonb_build_object('status', 'error', 'cutoff_date', v_cutoff, 'error_code', v_state);
  end;

  insert into public.schedule_retention_runs(run_date, cutoff_date, availability_deleted, attendance_deleted, shares_deleted, status, triggered_by)
  values (p_today, v_cutoff, v_availability, v_attendance + v_event_attendance, v_shares, 'ok', left(p_triggered_by, 40));
  return jsonb_build_object('status', 'ok', 'cutoff_date', v_cutoff, 'availability_deleted', v_availability,
                            'attendance_deleted', v_attendance + v_event_attendance, 'event_attendance_deleted', v_event_attendance,
                            'legacy_attendance_deleted', v_attendance, 'shares_deleted', v_shares);
end;
$$;
revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated, service_role;

-- PostgREST のスキーマキャッシュを更新する(追加した列をすぐに使えるようにする)
notify pgrst, 'reload schema';

commit;
