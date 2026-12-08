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
--   ・スケジュール共有リンク: 041 以降に発行するリンク(event_scope = 3)で大会の出欠も回答できるようにする。
--     040 以前に発行したリンク(event_scope = 1・2)の対象は変えない(大会を含めない。公開範囲を広げない)。
--     関数は同じシグネチャで置き換えるため、実行権限(緊急停止中の状態を含む)は変わらない
--   ・保存期間: 大会の出欠も、大会の日程から1年(日本時間)で削除の対象にする(削除処理を置き換え。自動削除は開始しない)
--
-- 後方互換性
--   ・追加の列はすべて null 可・既定値なし。古いバージョンのアプリ(列を送らない)からの大会の作成・変更はそのまま動く
--   ・既存の出欠の行・主キー・列は変わらない(生成列の追加のみ)
--
-- 安全のための確認(どれかが想定と違えば、何も変更せずに中断する)
--   ・040 が適用済みで、041 がまだ適用されていない(041 の列・関数がない。二重の適用はしない)
--   ・置き換える CHECK 制約が 040 の名前・定義のまま(event_attendance_event_kind_check / schedule_shares_event_scope_check)。
--     ほかに event_kind・event_scope を含む CHECK 制約がない(外すのはこの2つだけ。名前で指定する)
--   ・置き換える関数が 040 のシグネチャで存在し、出欠の RLS(プロ版 = schedule の利用権限)が 040 のまま
--   ・既存の共有リンクの event_scope が 1・2 だけ
-- ロック: 変更する3つのテーブルを、最初に 大会 → 出欠 → 共有リンク の順で取得する(切り戻しSQLと同じ順序。デッドロックを避ける)。
--   列の追加に必要な強いロックを最初に取るため、途中でロックを強める必要がない。5秒以内に取れなければ中断する(何も変更されない)
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.event_attendance') is null or to_regclass('public.practice_sessions') is null
     or to_regclass('public.schedule_shares') is null then
    raise exception '先に 040_practice_sessions.sql を適用してください';
  end if;
end;
$$;

lock table public.tournaments, public.event_attendance, public.schedule_shares in access exclusive mode;

do $$
declare
  v_missing text;
begin
  -- 041 が適用済み(または一部だけ残っている)なら中断する
  if exists (select 1 from information_schema.columns where table_schema = 'public'
              and ((table_name = 'tournaments' and column_name in ('start_time', 'end_time'))
                or (table_name = 'event_attendance' and column_name = 'tournament_id')
                or (table_name = 'schedule_shares' and column_name = 'tournament_ids')))
     or to_regprocedure('app_private.tournament_key(public.tournaments)') is not null
     or exists (select 1 from pg_constraint where conname = 'tournaments_time_order') then
    raise exception '041 はすでに適用されているか、041 の一部が残っています。適用状況の確認SQL(041_042_applied_status.sql)で状態を確かめてください';
  end if;
  -- 置き換える CHECK 制約が 040 のまま
  if (select pg_get_constraintdef(c.oid) from pg_constraint c
       where c.conrelid = 'public.event_attendance'::regclass and c.conname = 'event_attendance_event_kind_check')
     is distinct from 'CHECK ((event_kind = ANY (ARRAY[''practice''::text, ''official''::text])))' then
    raise exception 'event_attendance_event_kind_check が 040 の定義と違うため中断します';
  end if;
  if (select pg_get_constraintdef(c.oid) from pg_constraint c
       where c.conrelid = 'public.schedule_shares'::regclass and c.conname = 'schedule_shares_event_scope_check')
     is distinct from 'CHECK ((event_scope = ANY (ARRAY[1, 2])))' then
    raise exception 'schedule_shares_event_scope_check が 040 の定義と違うため中断します';
  end if;
  if exists (select 1 from pg_constraint c where c.conrelid = 'public.event_attendance'::regclass and c.contype = 'c'
              and c.conname <> 'event_attendance_event_kind_check' and pg_get_constraintdef(c.oid) ilike '%event_kind%')
     or exists (select 1 from pg_constraint c where c.conrelid = 'public.schedule_shares'::regclass and c.contype = 'c'
              and c.conname <> 'schedule_shares_event_scope_check' and pg_get_constraintdef(c.oid) ilike '%event_scope%') then
    raise exception 'event_kind・event_scope を含む想定外の CHECK 制約があるため中断します';
  end if;
  -- 置き換える関数・使う関数が 040 のシグネチャで存在する
  select string_agg(f, ', ') into v_missing
    from unnest(array[
      'public.is_team_member(uuid)',
      'app_private.event_belongs_to_team(uuid, text, uuid)',
      'app_private.event_attendance_validate()',
      'app_private.practice_session_key(public.practice_sessions)',
      'app_private.schedule_key_of(public.games)',
      'app_private.schedule_retention_cutoff(date)',
      'app_private.count_expired_schedule_data(date)',
      'app_private.purge_expired_schedule_data(date, text)',
      'app_private.schedule_share_open(text)',
      'app_private.schedule_share_events(public.schedule_shares)',
      'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)',
      'public.get_shared_schedule(text, uuid)',
      'public.save_shared_attendance(text, uuid, uuid, text, text)'
    ]) f
   where to_regprocedure(f) is null;
  if v_missing is not null then
    raise exception '040 の関数が見つかりません(%)。040 の適用状況を確かめてください', v_missing;
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'event_attendance'
                  and policyname = 'schedule feature required' and permissive = 'RESTRICTIVE') then
    raise exception '出欠の RLS(schedule feature required)が 040 のままではないため中断します';
  end if;
  if exists (select 1 from public.schedule_shares where event_scope not in (1, 2)) then
    raise exception '想定外の event_scope の共有リンクがあるため中断します';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. 大会の開始・終了時刻
-- ---------------------------------------------------------------------------
alter table public.tournaments add column start_time time;
alter table public.tournaments add column end_time time;
alter table public.tournaments add constraint tournaments_time_order
  check (start_time is null or end_time is null or end_time > start_time);

-- ---------------------------------------------------------------------------
-- 2. 大会単位の出欠
-- ---------------------------------------------------------------------------
-- event_kind の制約を置き換える(040 の制約を名前で指定して外す。定義は最初の確認で 040 のままであることを確かめている)
alter table public.event_attendance drop constraint event_attendance_event_kind_check;
alter table public.event_attendance add constraint event_attendance_event_kind_check
  check (event_kind in ('practice', 'official', 'tournament'));

alter table public.event_attendance add column tournament_id uuid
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

-- ---------------------------------------------------------------------------
-- 4. スケジュール共有リンク: 大会の出欠も回答できるようにする(040 の関数を同じシグネチャ・実行権限のまま置き換える)
-- ---------------------------------------------------------------------------
-- 公開範囲を広げないため、041 以降に発行するリンクだけを新しい範囲(event_scope = 3)にする:
--   event_scope = 2(040 以降・041 より前に発行): 対象は従来どおり練習・公式戦だけ(大会は含めない)。「期間内のすべて」のリンクも大会を含まない
--   event_scope = 3(041 以降に発行): 練習・公式戦・大会。tournament_ids = 選んだ大会のID。3つの列がすべて null なら期間内のすべて
-- トークンの検証・有効期限・無効化・緊急停止・呼び出し回数の上限(schedule_share_open)、選んだ選手1人分だけを返すこと、
-- schedule_key の照合、保存期間の確認は 040 と同じ。共有リンクから見えるのは、そのリンクの対象期間・対象の予定だけ
alter table public.schedule_shares add column tournament_ids uuid[]
  check (tournament_ids is null or cardinality(tournament_ids) between 1 and 100);
alter table public.schedule_shares drop constraint schedule_shares_event_scope_check;
alter table public.schedule_shares add constraint schedule_shares_event_scope_check check (event_scope in (1, 2, 3));
alter table public.schedule_shares alter column event_scope set default 3;

-- 共有の対象の予定(練習・公式戦・大会)
create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope in (2, 3)
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope in (2, 3)
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')))
  union all
  -- 大会(041。event_scope = 3 のリンクだけ。opponent_name の列には大会名を入れて返す)
  select 'tournament', t.id, t.game_date, t.start_time, t.end_time, t.location, t.name, app_private.tournament_key(t)
    from public.tournaments t
   where p_share.event_scope = 3
     and t.team_id = p_share.team_id
     and t.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null and p_share.tournament_ids is null) or t.id = any(coalesce(p_share.tournament_ids, '{}')));
$$;
revoke all on function app_private.schedule_share_events(public.schedule_shares) from public, anon, authenticated, service_role;

-- 共有リンクの発行。p_event_ids には練習・公式戦・大会のIDを入れられる(DBで種類を判定し、別々の列に保存する)
create or replace function public.create_schedule_share(
  p_team_id uuid,
  p_kinds text[],
  p_start date,
  p_end date,
  p_event_ids uuid[] default null,
  p_title text default '',
  p_deadline date default null
) returns table (id uuid, token text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_kinds text[];
  v_sessions uuid[];
  v_games uuid[];
  v_tournaments uuid[];
  v_selected uuid[];
  v_expires timestamptz;
  v_token text;
  v_id uuid;
begin
  if not app_private.team_has_feature(p_team_id, 'schedule') then
    raise exception 'このチームではスケジュールを共有できません' using errcode = '42501';
  end if;
  select array_agg(distinct k order by k) into v_kinds from unnest(p_kinds) k;
  if v_kinds is null or not (v_kinds <@ array['events', 'availability', 'attendance']::text[]) then
    raise exception '共有する内容を選んでください' using errcode = '22023';
  end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception '期間の開始日と終了日を確認してください' using errcode = '22023';
  end if;
  if p_end - p_start > 61 then
    raise exception '共有できる期間は62日までです' using errcode = '22023';
  end if;
  if p_end < v_today - 31 then
    raise exception '終わってから1か月以上たった期間は共有できません' using errcode = '22023';
  end if;
  if p_deadline is not null and p_deadline < v_today then
    raise exception '回答期限は今日以降にしてください' using errcode = '22023';
  end if;
  -- 予定を選んだ場合: そのチームの練習・公式戦・大会で、開催日が共有期間内のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_selected from unnest(p_event_ids) e;
    select array_agg(s.id) into v_sessions from public.practice_sessions s
     where s.id = any(v_selected) and s.team_id = p_team_id and s.session_date between p_start and p_end;
    select array_agg(g.id) into v_games from public.games g
     where g.id = any(v_selected) and g.team_id = p_team_id and g.game_type = 'official' and g.game_date between p_start and p_end;
    select array_agg(t.id) into v_tournaments from public.tournaments t
     where t.id = any(v_selected) and t.team_id = p_team_id and t.game_date between p_start and p_end;
    if cardinality(v_selected) > 100
       or coalesce(cardinality(v_sessions), 0) + coalesce(cardinality(v_games), 0) + coalesce(cardinality(v_tournaments), 0) <> cardinality(v_selected) then
      raise exception '選んだ予定が共有する期間内にありません。期間か予定を選び直してください' using errcode = '22023';
    end if;
    -- 選んだ予定がある場合、選ばなかった種類(列が null)は「なし」として扱う(期間内のすべてにはしない。schedule_share_events を参照)
  end if;
  v_expires := ((greatest(p_end, coalesce(p_deadline, p_end)) + 8)::timestamp at time zone 'Asia/Tokyo');
  if v_expires <= now() then
    raise exception 'リンクの有効期限がすでに過ぎる設定のため発行できません' using errcode = '22023';
  end if;
  if v_expires > now() + interval '120 days' then
    raise exception 'リンクの有効期限が発行から120日を超えるため発行できません。期間の終了日・回答期限を近くしてください' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('schedule_shares:' || p_team_id::text, 0));
  if (select count(*) from public.schedule_shares s
       where s.team_id = p_team_id and s.revoked_at is null and s.expires_at > now()) >= 100 then
    raise exception '有効な共有リンクが多すぎます。不要なリンクを無効化してください' using errcode = '54000';
  end if;
  if (select count(*) from public.schedule_shares s where s.team_id = p_team_id) >= 300 then
    raise exception '共有リンクが多すぎます。無効化・期限切れのリンクを削除してください' using errcode = '54000';
  end if;
  if (select count(*) from public.schedule_shares s where s.team_id = p_team_id and s.created_at > now() - interval '24 hours') >= 50 then
    raise exception '短い時間に多くの共有リンクが発行されています。時間をおいてから発行してください' using errcode = '54000';
  end if;

  v_token := rtrim(replace(replace(encode(extensions.gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=');
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, tournament_ids, event_scope, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end,
          v_sessions, v_games, v_tournaments, 3,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

-- 共有の内容。大会は kind = 'tournament'、name = 大会名
create or replace function public.get_shared_schedule(p_token text, p_player_id uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  v_writable boolean;
  v_result jsonb;
  v_player boolean := false;
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  v_writable := s.kinds && array['availability', 'attendance']::text[];

  v_result := jsonb_build_object(
    'status', 'ok',
    'share', jsonb_build_object(
      'id', s.id, 'team_id', s.team_id,
      'team_name', (select t.name from public.teams t where t.id = s.team_id),
      'kinds', to_jsonb(s.kinds), 'start_date', s.start_date, 'end_date', s.end_date,
      'title', s.title, 'deadline', s.deadline
    ),
    'events', case when s.kinds && array['events', 'attendance']::text[] then coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'kind', x.kind, 'game_type', x.kind,
               'opponent_name', case when x.kind = 'tournament' then null else x.opponent_name end,
               'name', case when x.kind = 'tournament' then x.opponent_name end,
               'game_date', x.event_date,
               'start_time', x.start_time, 'end_time', x.end_time, 'location', x.location
             ) order by x.event_date, x.start_time nulls last, x.kind, x.id)
        from app_private.schedule_share_events(s) x
    ), '[]'::jsonb) else '[]'::jsonb end,
    'roster', case when v_writable then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'number', p.number, 'position', p.position)
                       order by p.sort_order, p.number nulls last, p.name)
        from public.players p
       where p.team_id = s.team_id and p.guest_game_id is null
    ), '[]'::jsonb) else '[]'::jsonb end
  );

  if v_writable and p_player_id is not null then
    select exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null)
      into v_player;
  end if;
  if v_player then
    v_result := v_result || jsonb_build_object('member', jsonb_build_object(
      'player_id', p_player_id,
      'availability', case when 'availability' = any(s.kinds) then coalesce((
        select jsonb_agg(jsonb_build_object('date', a.date, 'hour_mask', a.hour_mask) order by a.date)
          from public.player_availability a
         where a.player_id = p_player_id and a.team_id = s.team_id
           and a.date between s.start_date and s.end_date and a.hour_mask is not null
      ), '[]'::jsonb) else '[]'::jsonb end,
      'attendance', case when 'attendance' = any(s.kinds) then coalesce((
        select jsonb_agg(jsonb_build_object('game_id', ea.event_id, 'kind', ea.event_kind, 'response', ea.response, 'schedule_key', ea.schedule_key))
          from public.event_attendance ea
          join app_private.schedule_share_events(s) x on x.kind = ea.event_kind and x.id = ea.event_id
         where ea.player_id = p_player_id and ea.team_id = s.team_id and ea.response is not null
      ), '[]'::jsonb) else '[]'::jsonb end
    ));
  end if;
  return v_result;
end;
$$;

-- 出欠の保存(練習・公式戦・大会)。種類は共有の対象の予定から判定する(端末から種類を受け取らない)
create or replace function public.save_shared_attendance(p_token text, p_game_id uuid, p_player_id uuid, p_response text, p_schedule_key text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  x record;
  v_key text;
  v_cutoff date := app_private.schedule_retention_cutoff((now() at time zone 'Asia/Tokyo')::date);
begin
  select * into r from app_private.schedule_share_open(p_token);
  if r.status <> 'ok' then
    return jsonb_build_object('status', r.status);
  end if;
  s := r.share;
  if not ('attendance' = any(s.kinds))
     or not exists (select 1 from public.players p where p.id = p_player_id and p.team_id = s.team_id and p.guest_game_id is null) then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if (p_response is not null and p_response not in ('yes', 'maybe', 'no')) or p_schedule_key is null or char_length(p_schedule_key) > 300 then
    return jsonb_build_object('status', 'invalid_request');
  end if;
  select * into x from app_private.schedule_share_events(s) e where e.id = p_game_id;
  if x.id is null or x.event_date < v_cutoff then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  -- 予定の行をロックし(同時に予定が変更されても、どちらか一方の後に処理される)、ロック後の最新の内容で照合する
  if x.kind = 'practice' then
    select app_private.practice_session_key(ps) into v_key from public.practice_sessions ps
     where ps.id = x.id and ps.team_id = s.team_id and ps.session_date between s.start_date and s.end_date for share;
  elsif x.kind = 'tournament' then
    select app_private.tournament_key(t) into v_key from public.tournaments t
     where t.id = x.id and t.team_id = s.team_id and t.game_date between s.start_date and s.end_date for share;
  else
    select app_private.schedule_key_of(g) into v_key from public.games g
     where g.id = x.id and g.team_id = s.team_id and g.game_type = 'official' and g.game_date between s.start_date and s.end_date for share;
  end if;
  if v_key is null then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  if p_schedule_key is distinct from v_key then
    return jsonb_build_object('status', 'stale');
  end if;

  insert into public.event_attendance (team_id, event_kind, event_id, player_id, response, schedule_key)
  values (s.team_id, x.kind, x.id, p_player_id, p_response, case when p_response is null then null else v_key end)
  on conflict (event_kind, event_id, player_id) do update set response = excluded.response, schedule_key = excluded.schedule_key
   where public.event_attendance.team_id = excluded.team_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

-- PostgREST のスキーマキャッシュを更新する(追加した列をすぐに使えるようにする)
notify pgrst, 'reload schema';

commit;
