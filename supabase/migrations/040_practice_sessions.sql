-- 040: 練習(親)の下にスクリメージ・シューティングをまとめる構造と、練習単位の出欠
--
-- 前提: 036〜039を適用済みであること。036〜039は変更しない(039の関数はこのmigrationで置き換える)。
--
-- 構造
--   チーム
--   └ 練習 practice_sessions(開催日・場所・開始/終了時刻)          … 新しい親のテーブル
--     ├ スクリメージ games(game_type='practice', practice_session_id) … 既存の games をそのまま使う(IDは変えない)
--     └ シューティング games(game_type='shooting', practice_session_id)
--   公式戦(game_type='official')は練習に含めない(practice_session_id は常に null)。
--
-- 既存データの移行(このmigrationの中で実行。何度実行しても練習は重複しない)
--   ・練習(practice_session_id が未設定)のスクリメージ・シューティングを、同じチーム・同じ開催日ごとに1つの練習にまとめる。
--     既存の games の行(ID・開催日・場所・時刻・スタッツ・シュート記録など)は変更しない。参照(practice_session_id)を付けるだけ。
--   ・練習の場所 = その日の練習で入力されていた場所が1種類だけならその場所、複数あれば空(元の場所は各スクリメージ・シューティングに残り、
--     画面ではそれぞれの場所を表示する)。開始 = その日の最も早い開始、終了 = 最も遅い終了(どれも元の値は各行に残る)。
--   ・出欠: 同じ練習のスクリメージ・シューティングへの回答が、選手ごとにすべて同じ回答(参加/未定/不参加)のときだけ、
--     練習単位の回答(practice_session_attendance)にする。回答が分かれている選手は練習単位の回答を作らず(どちらかを採用しない)、
--     元の回答(practice_attendance)をそのまま残す。画面では「回答が分かれています」として元の回答を表示し、再回答は任意。
--     予定変更後の再確認待ちだった回答は、再確認待ちのまま移す(元の schedule_key を残し、今の練習の内容とは一致させない)。
--   ・元の出欠(practice_attendance)は削除・変更しない(このmigration以降、アプリからは書き込まない)。
--
-- 以後の整合性(トリガーで保証。古いバージョンのアプリから作成・変更された場合も含む)
--   ・練習を指定せずに作成されたスクリメージ・シューティングは、同じチーム・同じ開催日の練習に入る(なければ練習を作る)
--   ・練習の開催日を変えると、その練習のスクリメージ・シューティングの開催日も同じ日に変わる
--   ・スクリメージ・シューティングの開催日だけを直接変えた場合は、その日の練習へ移る(元の練習は残る)
--   ・別チームの練習は指定できない。スクリメージ・シューティングを追加・削除しても、練習(親)の内容は変わらない
--   ・練習を削除すると、その練習のスクリメージ・シューティング(とその記録)も削除される(画面で件数を示して確認してから削除する)
--
-- 権限
--   ・practice_sessions: チームのメンバーが読み書きできる(PRACTICEは無料の機能。既存の games と同じ)
--   ・practice_session_attendance: 既存の practice_attendance と同じ(メンバー + 通常選手 + そのチームの練習 + スケジュール機能の利用権限)
--   ・スケジュール共有リンクの関数(039)を、練習(親)を対象にするよう置き換える。シグネチャ・実行権限・緊急停止SQLは変えない。
--     発行済みのリンクの event_ids(スクリメージ・シューティングのID)は、そのIDを含む練習として扱う(互換性)
--   ・保存期間: 練習単位の出欠も、練習の開催日から1年(日本時間)で削除する(038・039の削除処理を置き換え。自動削除は開始しない)
--
-- 全体を1つのトランザクションで実行する。途中で失敗した場合は何も変更されない。

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.schedule_shares') is null or to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)') is null then
    raise exception '先に 039_schedule_share.sql を適用してください';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. 練習(親)
-- ---------------------------------------------------------------------------
create table if not exists practice_sessions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  session_date date not null,
  start_time time,
  end_time time,
  location text check (location is null or char_length(location) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (start_time is null or end_time is null or end_time > start_time)
);

create index if not exists idx_practice_sessions_team_date on practice_sessions(team_id, session_date desc);

alter table practice_sessions enable row level security;
revoke all on table practice_sessions from public, anon, authenticated;
grant select, insert, update, delete on table practice_sessions to authenticated;
grant all on table practice_sessions to service_role;

drop policy if exists "manage own team practice sessions" on practice_sessions;
create policy "manage own team practice sessions" on practice_sessions for all
  using (is_team_member(team_id))
  with check (is_team_member(team_id));

drop trigger if exists trg_practice_sessions_touch on practice_sessions;
create trigger trg_practice_sessions_touch before update on practice_sessions
  for each row execute function app_private.schedule_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 2. スクリメージ・シューティング → 練習の参照
-- ---------------------------------------------------------------------------
alter table games add column if not exists practice_session_id uuid references practice_sessions(id) on delete cascade;
create index if not exists idx_games_practice_session on games(practice_session_id) where practice_session_id is not null;

alter table games drop constraint if exists games_practice_session_type;
alter table games add constraint games_practice_session_type
  check (practice_session_id is null or game_type in ('practice', 'shooting')) not valid;
alter table games validate constraint games_practice_session_type;

-- その日の練習(同じチーム・同じ開催日。複数あれば最初に作られたもの)。なければ作る。
-- 同じチーム・同じ日の作成は1件ずつ順番に処理する(同時に作成されても練習が重複しない)
create or replace function app_private.practice_session_for(
  p_team_id uuid, p_date date, p_location text default null, p_start time default null, p_end time default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('practice_sessions:' || p_team_id::text || ':' || p_date::text, 0));
  select s.id into v_id from public.practice_sessions s
   where s.team_id = p_team_id and s.session_date = p_date
   order by s.created_at, s.id
   limit 1;
  if v_id is null then
    insert into public.practice_sessions (team_id, session_date, location, start_time, end_time)
    values (p_team_id, p_date, nullif(btrim(p_location), ''), p_start,
            case when p_start is not null and p_end is not null and p_end <= p_start then null else p_end end)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function app_private.practice_session_for(uuid, date, text, time, time) from public, anon, authenticated, service_role;

-- games の作成・変更時に、練習との関係を保つ
create or replace function app_private.games_practice_session() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_session public.practice_sessions;
begin
  if new.game_type not in ('practice', 'shooting') then
    new.practice_session_id := null;   -- 公式戦は練習に含めない
    return new;
  end if;
  if new.practice_session_id is not null then
    select * into v_session from public.practice_sessions s where s.id = new.practice_session_id;
    if v_session.id is null or v_session.team_id <> new.team_id then
      raise exception 'この練習には追加できません' using errcode = '42501';
    end if;
    if v_session.session_date <> new.game_date then
      if tg_op = 'UPDATE' and new.practice_session_id is not distinct from old.practice_session_id and new.game_date <> old.game_date then
        -- 開催日だけを直接変えた(古いバージョンのアプリなど): その日の練習へ移す
        new.practice_session_id := app_private.practice_session_for(new.team_id, new.game_date, new.location, new.start_time, new.end_time);
      else
        -- 練習を指定して作成・移動した: 開催日は練習に合わせる
        new.game_date := v_session.session_date;
      end if;
    end if;
    return new;
  end if;
  -- 練習を指定せずに作成・変更された: その日の練習に入れる(なければ作る)
  new.practice_session_id := app_private.practice_session_for(new.team_id, new.game_date, new.location, new.start_time, new.end_time);
  return new;
end;
$$;
revoke all on function app_private.games_practice_session() from public, anon, authenticated, service_role;

drop trigger if exists trg_games_practice_session on games;
create trigger trg_games_practice_session before insert or update of game_type, game_date, practice_session_id, team_id on games
  for each row execute function app_private.games_practice_session();

-- 練習の開催日を変えたら、その練習のスクリメージ・シューティングの開催日も合わせる(場所・時刻は各行の元の値を残す)
create or replace function app_private.practice_session_date_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.session_date is distinct from old.session_date then
    update public.games g set game_date = new.session_date
     where g.practice_session_id = new.id and g.game_date <> new.session_date;
  end if;
  if new.team_id <> old.team_id then
    raise exception '練習のチームは変更できません' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app_private.practice_session_date_sync() from public, anon, authenticated, service_role;

drop trigger if exists trg_practice_session_date_sync on practice_sessions;
create trigger trg_practice_session_date_sync after update of session_date, team_id on practice_sessions
  for each row execute function app_private.practice_session_date_sync();

-- ---------------------------------------------------------------------------
-- 3. 練習単位の出欠
-- ---------------------------------------------------------------------------
create table if not exists practice_session_attendance (
  team_id uuid not null references teams(id) on delete cascade,
  session_id uuid not null references practice_sessions(id) on delete cascade,
  player_id uuid not null references players(id) on delete cascade,
  response text check (response in ('yes', 'maybe', 'no')),
  schedule_key text,
  updated_at timestamptz not null default now(),
  primary key (session_id, player_id)
);
create index if not exists idx_practice_session_attendance_team on practice_session_attendance(team_id, session_id);
create index if not exists idx_practice_session_attendance_player on practice_session_attendance(player_id);

alter table practice_session_attendance enable row level security;
revoke all on table practice_session_attendance from public, anon, authenticated;
grant select, insert, update, delete on table practice_session_attendance to authenticated;
grant all on table practice_session_attendance to service_role;

-- その練習が、自分の所属するチームの練習か
create or replace function app_private.is_team_practice_session(p_team_id uuid, p_session_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_team_member(p_team_id) and exists (
    select 1 from public.practice_sessions s where s.id = p_session_id and s.team_id = p_team_id
  );
$$;
revoke all on function app_private.is_team_practice_session(uuid, uuid) from public, anon;
grant execute on function app_private.is_team_practice_session(uuid, uuid) to authenticated;

drop policy if exists "select own team session attendance" on practice_session_attendance;
create policy "select own team session attendance" on practice_session_attendance for select
  using (is_team_member(team_id));
drop policy if exists "insert own team session attendance" on practice_session_attendance;
create policy "insert own team session attendance" on practice_session_attendance for insert
  with check (
    is_team_member(team_id) and app_private.is_team_regular_player(team_id, player_id) and app_private.is_team_practice_session(team_id, session_id)
  );
drop policy if exists "update own team session attendance" on practice_session_attendance;
create policy "update own team session attendance" on practice_session_attendance for update
  using (is_team_member(team_id))
  with check (
    is_team_member(team_id) and app_private.is_team_regular_player(team_id, player_id) and app_private.is_team_practice_session(team_id, session_id)
  );
drop policy if exists "delete own team session attendance" on practice_session_attendance;
create policy "delete own team session attendance" on practice_session_attendance for delete
  using (is_team_member(team_id));
-- 有料機能(スケジュール調整)の利用権限(036の practice_attendance と同じ RESTRICTIVE ポリシー)
drop policy if exists "schedule feature required" on practice_session_attendance;
create policy "schedule feature required" on practice_session_attendance as restrictive for all
  using (app_private.team_has_feature(team_id, 'schedule'))
  with check (app_private.team_has_feature(team_id, 'schedule'));

drop trigger if exists trg_practice_session_attendance_touch on practice_session_attendance;
create trigger trg_practice_session_attendance_touch before insert or update on practice_session_attendance
  for each row execute function app_private.schedule_touch_updated_at();

-- 練習の日時・場所の識別子(アプリの scheduleKey と同じ形式: 日付|開始HH:MM|終了HH:MM|場所。場所の前後のUnicodeの空白は除く)
create or replace function app_private.practice_session_key(p_session public.practice_sessions)
returns text
language sql immutable set search_path = '' as $$
  select p_session.session_date::text || '|' || coalesce(left(p_session.start_time::text, 5), '') || '|'
      || coalesce(left(p_session.end_time::text, 5), '') || '|'
      || regexp_replace(coalesce(p_session.location, ''),
           '^[[:space:]   -     　﻿]+|[[:space:]   -     　﻿]+$',
           '', 'g');
$$;
revoke all on function app_private.practice_session_key(public.practice_sessions) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. 既存データの移行(何度実行しても同じ結果になる)
-- ---------------------------------------------------------------------------
-- 4-1. 練習が未設定のスクリメージ・シューティングを、同じチーム・同じ開催日ごとに練習へまとめる
create or replace function app_private.backfill_practice_sessions() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_session uuid;
  v_games integer := 0;
  v_count integer;
begin
  for r in
    select g.team_id, g.game_date,
           case when count(distinct nullif(btrim(g.location), '')) = 1 then min(nullif(btrim(g.location), '')) end as location,
           min(g.start_time) as start_time, max(g.end_time) as end_time
      from public.games g
     where g.game_type in ('practice', 'shooting') and g.practice_session_id is null
     group by g.team_id, g.game_date
  loop
    v_session := app_private.practice_session_for(r.team_id, r.game_date, r.location, r.start_time, r.end_time);
    update public.games g set practice_session_id = v_session
     where g.team_id = r.team_id and g.game_date = r.game_date
       and g.game_type in ('practice', 'shooting') and g.practice_session_id is null;
    get diagnostics v_count = row_count;
    v_games := v_games + v_count;
  end loop;
  return v_games;
end;
$$;
revoke all on function app_private.backfill_practice_sessions() from public, anon, authenticated, service_role;

-- 4-2. 出欠: 選手ごとに、その練習のスクリメージ・シューティングへの回答がすべて同じときだけ練習単位の回答にする
create or replace function app_private.backfill_practice_session_attendance() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  insert into public.practice_session_attendance (team_id, session_id, player_id, response, schedule_key, updated_at)
  select s.team_id, s.id, a.player_id, min(a.response),
         -- 現在の内容への回答が1つでもあれば、今の練習への回答として移す。すべて再確認待ちなら元のキーのまま(再確認待ちを保つ)
         case when bool_or(a.schedule_key = app_private.schedule_key_of(g)) then app_private.practice_session_key(s)
              else min(a.schedule_key) end,
         max(a.updated_at)
    from public.practice_attendance a
    join public.games g on g.id = a.game_id
    join public.practice_sessions s on s.id = g.practice_session_id
   where a.response is not null
   group by s.team_id, s.id, s.session_date, s.start_time, s.end_time, s.location, s.created_at, s.updated_at, a.player_id
  having count(distinct a.response) = 1
  on conflict (session_id, player_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function app_private.backfill_practice_session_attendance() from public, anon, authenticated, service_role;

do $$
declare
  v_games integer := app_private.backfill_practice_sessions();
  v_attendance integer := app_private.backfill_practice_session_attendance();
begin
  raise notice '練習にまとめたスクリメージ・シューティング: % 件、練習単位にした出欠: % 件', v_games, v_attendance;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. スケジュール共有リンク(039の関数を、練習(親)を対象に置き換える。シグネチャ・実行権限は変えない)
-- ---------------------------------------------------------------------------
-- 共有の対象の練習: そのチームの練習で、開催日が共有期間内のもの。予定を選んだ共有は、選んだ練習
-- (発行済みのリンクの event_ids がスクリメージ・シューティングのIDの場合は、それを含む練習)
create or replace function app_private.schedule_share_sessions(p_share public.schedule_shares)
returns setof public.practice_sessions
language sql stable security definer set search_path = '' as $$
  select s.* from public.practice_sessions s
   where s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and (p_share.event_ids is null
          or s.id = any(p_share.event_ids)
          or exists (select 1 from public.games g where g.practice_session_id = s.id and g.id = any(p_share.event_ids)));
$$;
revoke all on function app_private.schedule_share_sessions(public.schedule_shares) from public, anon, authenticated, service_role;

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
  v_events uuid[];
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
  -- 予定を選んだ場合: そのチームの練習(親)で、開催日が共有期間内のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_events from unnest(p_event_ids) e;
    if cardinality(v_events) > 100 or exists (
      select 1 from unnest(v_events) e
       where not exists (
         select 1 from public.practice_sessions s
          where s.id = e and s.team_id = p_team_id and s.session_date between p_start and p_end
       )
    ) then
      raise exception '選んだ練習予定が共有する期間内にありません。期間か練習予定を選び直してください' using errcode = '22023';
    end if;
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
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end, v_events,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

-- 共有の内容。events は練習(親)を、これまでと同じ形({ id, game_type, game_date, start_time, end_time, location })で返す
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
               'id', x.id, 'game_type', 'practice', 'opponent_name', null, 'game_date', x.session_date,
               'start_time', x.start_time, 'end_time', x.end_time, 'location', x.location
             ) order by x.session_date, x.start_time nulls last, x.id)
        from app_private.schedule_share_sessions(s) x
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
        select jsonb_agg(jsonb_build_object('game_id', pa.session_id, 'response', pa.response, 'schedule_key', pa.schedule_key))
          from public.practice_session_attendance pa
          join app_private.schedule_share_sessions(s) x on x.id = pa.session_id
         where pa.player_id = p_player_id and pa.response is not null
      ), '[]'::jsonb) else '[]'::jsonb end
    ));
  end if;
  return v_result;
end;
$$;

-- 出欠の保存(練習単位)。p_game_id は練習(親)のID(get_shared_schedule の events の id)。
-- 回答者が見ていた練習の schedule_key を、練習の行をロックしたうえで現在の値と照合し、違えば stale で拒否する
create or replace function public.save_shared_attendance(p_token text, p_game_id uuid, p_player_id uuid, p_response text, p_schedule_key text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  s public.schedule_shares;
  x public.practice_sessions;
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
  select s2.* into x from public.practice_sessions s2
   where s2.id = p_game_id and s2.team_id = s.team_id
     and s2.session_date between s.start_date and s.end_date
     and (s.event_ids is null
          or s2.id = any(s.event_ids)
          or exists (select 1 from public.games g where g.practice_session_id = s2.id and g.id = any(s.event_ids)))
     for share;
  if x.id is null or x.session_date < v_cutoff then
    return jsonb_build_object('status', 'out_of_scope');
  end if;
  if p_schedule_key is distinct from app_private.practice_session_key(x) then
    return jsonb_build_object('status', 'stale');
  end if;

  insert into public.practice_session_attendance (team_id, session_id, player_id, response, schedule_key)
  values (s.team_id, x.id, p_player_id, p_response, case when p_response is null then null else app_private.practice_session_key(x) end)
  on conflict (session_id, player_id) do update set response = excluded.response, schedule_key = excluded.schedule_key
   where public.practice_session_attendance.team_id = excluded.team_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

-- 置き換えた関数の実行権限を、039と同じ状態に明示する
revoke all on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) from public, anon, authenticated, service_role;
revoke all on function public.get_shared_schedule(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_shared_attendance(text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) to authenticated;
grant execute on function public.get_shared_schedule(text, uuid) to anon, authenticated;
grant execute on function public.save_shared_attendance(text, uuid, uuid, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. 保存期間: 練習単位の出欠も、練習の開催日から1年(日本時間)で削除する
--    (件数確認・削除処理の関数名・引数・戻り値の形は038・039と同じ。出欠の件数は、練習単位と元の出欠の合計)
-- ---------------------------------------------------------------------------
create or replace function app_private.count_expired_schedule_data(p_today date default (now() at time zone 'Asia/Tokyo')::date)
returns table (cutoff_date date, availability_rows bigint, attendance_rows bigint)
language sql stable security definer set search_path = '' as $$
  select app_private.schedule_retention_cutoff(p_today),
         (select count(*) from public.player_availability a where a.date < app_private.schedule_retention_cutoff(p_today)),
         (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id
           where g.game_date < app_private.schedule_retention_cutoff(p_today))
         + (select count(*) from public.practice_session_attendance psa join public.practice_sessions s on s.id = psa.session_id
           where s.session_date < app_private.schedule_retention_cutoff(p_today));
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
  v_session_attendance integer := 0;
  v_shares integer := 0;
  v_state text;
  v_message text;
begin
  begin
    delete from public.practice_attendance pa
     using public.games g
     where g.id = pa.game_id and g.game_date < v_cutoff;
    get diagnostics v_attendance = row_count;

    delete from public.practice_session_attendance psa
     using public.practice_sessions s
     where s.id = psa.session_id and s.session_date < v_cutoff;
    get diagnostics v_session_attendance = row_count;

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
  values (p_today, v_cutoff, v_availability, v_attendance + v_session_attendance, v_shares, 'ok', left(p_triggered_by, 40));
  return jsonb_build_object('status', 'ok', 'cutoff_date', v_cutoff, 'availability_deleted', v_availability,
                            'attendance_deleted', v_attendance + v_session_attendance, 'session_attendance_deleted', v_session_attendance,
                            'shares_deleted', v_shares);
end;
$$;
revoke all on function app_private.purge_expired_schedule_data(date, text) from public, anon, authenticated, service_role;

commit;
