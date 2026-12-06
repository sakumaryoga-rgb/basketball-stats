-- 040: 練習(親)の下にスクリメージ・シューティングをまとめる構造と、練習・公式戦の出欠
--
-- 前提: 036〜039を適用済みであること。036〜039は変更しない(039の共有リンクの関数は同じシグネチャのまま置き換える)。
--
-- 構造
--   チーム
--   ├ 練習 practice_sessions(開催日・場所・開始/終了時刻)                  … 新しい親のテーブル。出欠の対象
--   │  ├ スクリメージ games(game_type='practice', practice_session_id)    … 既存の games をそのまま使う(IDは変えない)。出欠の対象ではない
--   │  └ シューティング games(game_type='shooting', practice_session_id)
--   └ 公式戦 games(game_type='official'。練習には含めない)                 … 出欠の対象
--   出欠 event_attendance(event_kind = 'practice' | 'official'、event_id = 練習のID | 公式戦のID、選手ごとに1件)
--
-- 既存データ
--   ・練習(practice_session_id が未設定、または開催日・チームが練習と合わない)のスクリメージ・シューティングを、
--     同じチーム・同じ開催日ごとに1つの練習にまとめる(既にその日の練習があればそれを使う)。何度実行しても重複しない。
--     games のほかの列(ID・開催日・場所・時刻・状態・得点など)とスタッツ・シュート記録・ラインナップ・相手の得点・選手は変更しない。
--     この migration の最後に、変更前後の値を同じ時点の内容で比べ、practice_session_id 以外が変わっていれば失敗させる(何も変更されない)。
--   ・練習の場所 = その日に入力された場所(前後の空白を除く)が1種類ならその場所、複数なら空。開始 = 最も早い開始、終了 = 最も遅い終了。
--     元の場所・時刻は各スクリメージ・シューティングに残る。
--   ・これまでのスクリメージ・シューティング単位の出欠(practice_attendance)は新しい出欠へ移さない(本番の回答はすべて動作確認用のため)。
--     削除はこの migration では行わない(確認・承認後に supabase/ops/040_delete_test_practice_attendance.sql で行う)。
--     以後、アプリからの practice_attendance への書き込み(古いバージョンのアプリ)は、RLSで拒否する(読み取り・削除はそのまま)。
--
-- 以後の整合性(トリガーで保証。古いバージョンのアプリから作成・変更された場合も含む)
--   ・練習を指定せずに作成されたスクリメージ・シューティングは、同じチーム・同じ開催日の練習に入る(なければ練習を作る)
--   ・練習の開催日を変えると、その練習のスクリメージ・シューティングの開催日も同じ日に変わる
--   ・スクリメージ・シューティングの開催日だけを直接変えた場合は、その日の練習へ移る(元の練習は残る)
--   ・別チームの練習は指定できない。公式戦は練習に含めない。練習のチームは変更できない
--   ・スクリメージ・シューティングを追加・削除しても、練習(親)の内容・出欠は変わらない
--   ・練習を削除すると、その練習のスクリメージ・シューティングとその記録・練習の出欠も削除される(画面で件数を示して確認する)。
--     公式戦を削除すると、その公式戦の出欠も削除される
--   ・出欠は、その予定と同じチームの通常選手(ゲストではない)だけ。公式戦の出欠は公式戦(game_type='official')だけ
--
-- 権限
--   ・practice_sessions: チームのメンバーが読み書きできる(PRACTICEは無料の機能。既存の games と同じ)
--   ・event_attendance: メンバー + 通常選手 + そのチームの練習/公式戦 + スケジュール機能の利用権限(036の出欠と同じ。新しい課金区分は作らない)
--   ・スケジュール共有リンクの関数(039)を、練習・公式戦を対象にするよう同じシグネチャで置き換える。実行権限は変更しない
--     (create or replace は既存の権限を引き継ぐため、運営者が緊急停止している場合は停止したまま)
--   ・039以前に発行した共有リンク(event_scope = 1)は、予定の指定がスクリメージ・シューティングのIDのため、出欠・練習予定の対象を持たない
--     (アクセス範囲を広げない。参加可能時間はそのまま使える。出欠を集めるには再発行する)
--   ・保存期間: 新しい出欠も、練習・公式戦の開催日から1年(日本時間)で削除する(削除処理を置き換え。自動削除は開始しない)
--
-- 全体を1つのトランザクション(REPEATABLE READ)で実行する。途中で失敗した場合は何も変更されない。
-- アプリからの同時の変更と、この migration の変更が同じ行で重なった場合は失敗する(その場合は時間をおいて再実行する)。

begin isolation level repeatable read;

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.schedule_shares') is null or to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)') is null then
    raise exception '先に 039_schedule_share.sql を適用してください';
  end if;
end;
$$;

-- これまでのスクリメージ・シューティング単位の出欠(practice_attendance)は、開発・テスト専用チーム1チームのダミーだけであること。
-- ほかのチームの回答や、チーム・種類が合わない参照がある場合は、何も変更せずに止める(削除はしない。運営者に報告する)
do $$
declare
  v_teams bigint;
  v_non_test bigint;
  v_bad bigint;
begin
  select count(distinct a.team_id) into v_teams from public.practice_attendance a;
  select count(*) into v_non_test from public.practice_attendance a
   where not exists (select 1 from public.team_attributes ta where ta.team_id = a.team_id and ta.is_test_team);
  select count(*) into v_bad from public.practice_attendance a
   where not exists (select 1 from public.games g where g.id = a.game_id and g.team_id = a.team_id and g.game_type in ('practice', 'shooting'))
      or not exists (select 1 from public.players p where p.id = a.player_id and p.team_id = a.team_id);
  if v_teams > 1 or v_non_test > 0 then
    raise exception 'これまでの出欠が、開発・テスト専用チーム以外(または複数のチーム)にあります(テスト専用でないチームの件数: %)。040_precheck.sql の結果を運営者に報告してください', v_non_test;
  end if;
  if v_bad > 0 then
    raise exception 'これまでの出欠に、チーム・種類が合わない参照が % 件あります。040_precheck.sql の結果を運営者に報告してください', v_bad;
  end if;
end;
$$;

-- 変更前の既存データの値(最後に比べる)。games は practice_session_id を除いた全列、ほかは全列を JSON にして比べる
create temp table _m040_before on commit drop as
select
  (select md5(coalesce(string_agg((to_jsonb(g) - 'practice_session_id')::text, E'\n' order by g.id), '')) from public.games g) as games,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.stat_events x) as stat_events,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.shooting_entries x) as shooting_entries,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.game_lineups x) as game_lineups,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.opponent_score_events x) as opponent_score_events,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.players x) as players,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.teams x) as teams,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.tournaments x) as tournaments,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.player_id, x.date), '')) from public.player_availability x) as player_availability,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.game_id, x.player_id), '')) from public.practice_attendance x) as practice_attendance,
  (select md5(coalesce(string_agg((to_jsonb(x) - 'event_scope' - 'official_game_ids')::text, E'\n' order by x.id), '')) from public.schedule_shares x) as schedule_shares,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.team_members x) as team_members;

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
-- SCHEDULEで公式戦を期間で取得するため
create index if not exists idx_games_team_type_date on games(team_id, game_type, game_date);

-- その日の練習(同じチーム・同じ開催日。複数あれば最初に作られたもの)。なければ作る。
-- 同じチーム・同じ日の作成は1件ずつ順番に処理する(同時に作成されても練習が重複しない)
create or replace function app_private.practice_session_for(
  p_team_id uuid, p_date date, p_location text default null, p_start time default null, p_end time default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_location text := nullif(btrim(p_location), '');
begin
  perform pg_advisory_xact_lock(hashtextextended('practice_sessions:' || p_team_id::text || ':' || p_date::text, 0));
  select s.id into v_id from public.practice_sessions s
   where s.team_id = p_team_id and s.session_date = p_date
   order by s.created_at, s.id
   limit 1;
  if v_id is null then
    insert into public.practice_sessions (team_id, session_date, location, start_time, end_time)
    values (p_team_id, p_date,
            case when char_length(v_location) <= 200 then v_location end,
            p_start,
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

-- 練習の開催日を変えたら、その練習のスクリメージ・シューティングの開催日も合わせる(場所・時刻は各行の元の値を残す)
create or replace function app_private.practice_session_date_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.team_id <> old.team_id then
    raise exception '練習のチームは変更できません' using errcode = '42501';
  end if;
  if new.session_date is distinct from old.session_date then
    update public.games g set game_date = new.session_date
     where g.practice_session_id = new.id and g.game_date <> new.session_date;
  end if;
  return new;
end;
$$;
revoke all on function app_private.practice_session_date_sync() from public, anon, authenticated, service_role;

-- 練習との関係を整える(初回の適用・ロールバック後の再適用の両方で使う。何度実行しても同じ結果になる):
--   公式戦の参照を外す / 練習が未設定・別チーム・開催日が合わないスクリメージ・シューティングを、同じチーム・同じ開催日の練習へ入れる
create or replace function app_private.backfill_practice_sessions() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_session uuid;
  v_games integer := 0;
  v_count integer;
begin
  update public.games g set practice_session_id = null
   where g.game_type not in ('practice', 'shooting') and g.practice_session_id is not null;
  get diagnostics v_count = row_count;
  v_games := v_games + v_count;
  for r in
    select g.team_id, g.game_date,
           case when count(distinct nullif(btrim(g.location), '')) = 1 then min(nullif(btrim(g.location), '')) end as location,
           min(g.start_time) as start_time, max(g.end_time) as end_time
      from public.games g
      left join public.practice_sessions s on s.id = g.practice_session_id
     where g.game_type in ('practice', 'shooting')
       and (s.id is null or s.team_id <> g.team_id or s.session_date <> g.game_date)
     group by g.team_id, g.game_date
  loop
    v_session := app_private.practice_session_for(r.team_id, r.game_date, r.location, r.start_time, r.end_time);
    update public.games g set practice_session_id = v_session
      from (select g2.id from public.games g2
              left join public.practice_sessions s2 on s2.id = g2.practice_session_id
             where g2.team_id = r.team_id and g2.game_date = r.game_date and g2.game_type in ('practice', 'shooting')
               and (s2.id is null or s2.team_id <> g2.team_id or s2.session_date <> g2.game_date)) x
     where g.id = x.id;
    get diagnostics v_count = row_count;
    v_games := v_games + v_count;
  end loop;
  return v_games;
end;
$$;
revoke all on function app_private.backfill_practice_sessions() from public, anon, authenticated, service_role;

-- 整える処理はトリガーなしで行い、その後にトリガーを付ける
drop trigger if exists trg_games_practice_session on games;
drop trigger if exists trg_practice_session_date_sync on practice_sessions;
do $$
begin
  raise notice '練習との関係を整えたスクリメージ・シューティング・公式戦: % 件', app_private.backfill_practice_sessions();
end;
$$;

alter table games drop constraint if exists games_practice_session_type;
alter table games add constraint games_practice_session_type
  check (practice_session_id is null or game_type in ('practice', 'shooting')) not valid;
alter table games validate constraint games_practice_session_type;

create trigger trg_games_practice_session before insert or update of game_type, game_date, practice_session_id, team_id on games
  for each row execute function app_private.games_practice_session();
create trigger trg_practice_session_date_sync after update of session_date, team_id on practice_sessions
  for each row execute function app_private.practice_session_date_sync();

-- ---------------------------------------------------------------------------
-- 3. 出欠(練習・公式戦)
-- ---------------------------------------------------------------------------
create table if not exists event_attendance (
  team_id uuid not null references teams(id) on delete cascade,
  event_kind text not null check (event_kind in ('practice', 'official')),
  event_id uuid not null,
  -- 参照整合性(練習・公式戦の削除で出欠も削除する)。event_kind に応じてどちらか一方だけに値が入る
  session_id uuid generated always as (case when event_kind = 'practice' then event_id end) stored
    references practice_sessions(id) on delete cascade,
  game_id uuid generated always as (case when event_kind = 'official' then event_id end) stored
    references games(id) on delete cascade,
  player_id uuid not null references players(id) on delete cascade,
  response text check (response in ('yes', 'maybe', 'no')),
  schedule_key text check (schedule_key is null or char_length(schedule_key) <= 300),
  updated_at timestamptz not null default now(),
  primary key (event_kind, event_id, player_id)
);
create index if not exists idx_event_attendance_team on event_attendance(team_id, event_kind, event_id);
create index if not exists idx_event_attendance_session on event_attendance(session_id) where session_id is not null;
create index if not exists idx_event_attendance_game on event_attendance(game_id) where game_id is not null;
create index if not exists idx_event_attendance_player on event_attendance(player_id);

alter table event_attendance enable row level security;
revoke all on table event_attendance from public, anon, authenticated;
grant select, insert, update, delete on table event_attendance to authenticated;
grant all on table event_attendance to service_role;

-- その予定(練習・公式戦)が、そのチームのものか(メンバーかどうかは見ない。RLS・トリガー・共有リンクの関数で共通に使う)
create or replace function app_private.event_belongs_to_team(p_team_id uuid, p_kind text, p_event_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'practice' then exists (select 1 from public.practice_sessions s where s.id = p_event_id and s.team_id = p_team_id)
    when 'official' then exists (select 1 from public.games g where g.id = p_event_id and g.team_id = p_team_id and g.game_type = 'official')
    else false end;
$$;
revoke all on function app_private.event_belongs_to_team(uuid, text, uuid) from public, anon, authenticated, service_role;

-- その予定が、自分の所属するチームの練習・公式戦か(RLS用)
create or replace function app_private.is_team_event(p_team_id uuid, p_kind text, p_event_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_team_member(p_team_id) and app_private.event_belongs_to_team(p_team_id, p_kind, p_event_id);
$$;
revoke all on function app_private.is_team_event(uuid, text, uuid) from public, anon;
grant execute on function app_private.is_team_event(uuid, text, uuid) to authenticated;

-- 出欠の行の整合性(通常の画面・共有リンク・運営者からの書き込みのすべてで常に確認する):
--   ・予定と選手が同じチームで、選手はゲストではない
--   ・回答(参加・未定・欠席)は、回答者が見ていた予定の schedule_key が、DB上の最新の予定(日時・場所)と一致する場合だけ保存する。
--     予定の行をロックしてから照合するため、予定の変更と回答の保存が同時でも、どちらか一方の後に処理される(古い内容への回答は保存されない)
--   ・保存期間(開催日から1年)を過ぎた予定には、新しく回答できない
--   ・未回答への取り消し(response = null)は照合しない(予定が変わっていても取り消せる)。schedule_key は空にする
--   練習の schedule_key はスクリメージ・シューティングを含まないため、メニューを追加しても回答は無効にならない。
--   予定が変わった後も既存の回答の schedule_key はそのまま残るため、画面では「再確認待ち」として表示される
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

drop trigger if exists trg_event_attendance_validate on event_attendance;
create trigger trg_event_attendance_validate before insert or update on event_attendance
  for each row execute function app_private.event_attendance_validate();

drop policy if exists "select own team event attendance" on event_attendance;
create policy "select own team event attendance" on event_attendance for select
  using (is_team_member(team_id));
drop policy if exists "insert own team event attendance" on event_attendance;
create policy "insert own team event attendance" on event_attendance for insert
  with check (
    is_team_member(team_id) and app_private.is_team_regular_player(team_id, player_id) and app_private.is_team_event(team_id, event_kind, event_id)
  );
drop policy if exists "update own team event attendance" on event_attendance;
create policy "update own team event attendance" on event_attendance for update
  using (is_team_member(team_id))
  with check (
    is_team_member(team_id) and app_private.is_team_regular_player(team_id, player_id) and app_private.is_team_event(team_id, event_kind, event_id)
  );
drop policy if exists "delete own team event attendance" on event_attendance;
create policy "delete own team event attendance" on event_attendance for delete
  using (is_team_member(team_id));
-- 有料機能(スケジュール調整)の利用権限(036の出欠と同じ RESTRICTIVE ポリシー)
drop policy if exists "schedule feature required" on event_attendance;
create policy "schedule feature required" on event_attendance as restrictive for all
  using (app_private.team_has_feature(team_id, 'schedule'))
  with check (app_private.team_has_feature(team_id, 'schedule'));

-- 予定の日時・場所の識別子(アプリの scheduleKey と同じ形式: 日付|開始HH:MM|終了HH:MM|場所。場所の前後のUnicodeの空白は除く)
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

-- 廃止したスクリメージ・シューティング単位の出欠(practice_attendance)への新しい書き込みを拒否する(古いバージョンのアプリ)。
-- 読み取り・削除はそのまま(RESTRICTIVE: 036の許可ポリシーとAND条件)
drop policy if exists "per-menu attendance retired insert" on practice_attendance;
create policy "per-menu attendance retired insert" on practice_attendance as restrictive for insert to authenticated
  with check (false);
drop policy if exists "per-menu attendance retired update" on practice_attendance;
create policy "per-menu attendance retired update" on practice_attendance as restrictive for update to authenticated
  using (false) with check (false);

-- ---------------------------------------------------------------------------
-- 4. スケジュール共有リンク(039の関数を同じシグネチャで置き換える。実行権限は変更しない)
-- ---------------------------------------------------------------------------
-- event_scope: 1 = 039以前に発行(予定の指定はスクリメージ・シューティングのID。出欠・練習予定の対象を持たない)
--              2 = 040以降に発行(event_ids = 練習のID、official_game_ids = 公式戦のID。どちらも null なら期間内のすべて)
alter table schedule_shares add column if not exists event_scope smallint not null default 1 check (event_scope in (1, 2));
alter table schedule_shares alter column event_scope set default 2;
alter table schedule_shares add column if not exists official_game_ids uuid[]
  check (official_game_ids is null or cardinality(official_game_ids) between 1 and 100);

-- 039の共有リンクの関数が使う予定の範囲(スクリメージ・シューティング)。040では使わないが、040をロールバックして039の関数に戻した間に、
-- 040以降に発行したリンク(event_scope = 2。event_ids は練習のID、公式戦だけを選んだ場合は null)が
-- 期間内のすべてのスクリメージ・シューティングを対象にしないよう、039以前に発行したリンク(event_scope = 1)だけに限る
create or replace function app_private.schedule_share_games(p_share public.schedule_shares)
returns setof public.games
language sql stable security definer set search_path = '' as $$
  select g.* from public.games g
   where p_share.event_scope = 1
     and g.team_id = p_share.team_id
     and g.game_type in ('practice', 'shooting')
     and g.game_date between p_share.start_date and p_share.end_date
     and (p_share.event_ids is null or g.id = any(p_share.event_ids));
$$;
revoke all on function app_private.schedule_share_games(public.schedule_shares) from public, anon, authenticated, service_role;

-- 共有の対象の予定(練習・公式戦)。そのチームの予定で、開催日が共有期間内のもの。予定を選んだ共有は選んだ予定だけ。
-- 練習のID と 公式戦のID は別々の列で持ち、種類ごとに照合する(混同しない)
create or replace function app_private.schedule_share_events(p_share public.schedule_shares)
returns table (kind text, id uuid, event_date date, start_time time, end_time time, location text, opponent_name text, schedule_key text)
language sql stable security definer set search_path = '' as $$
  select 'practice', s.id, s.session_date, s.start_time, s.end_time, s.location, null::text, app_private.practice_session_key(s)
    from public.practice_sessions s
   where p_share.event_scope = 2
     and s.team_id = p_share.team_id
     and s.session_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or s.id = any(coalesce(p_share.event_ids, '{}')))
  union all
  select 'official', g.id, g.game_date, g.start_time, g.end_time, g.location, g.opponent_name, app_private.schedule_key_of(g)
    from public.games g
   where p_share.event_scope = 2
     and g.team_id = p_share.team_id
     and g.game_type = 'official'
     and g.game_date between p_share.start_date and p_share.end_date
     and ((p_share.event_ids is null and p_share.official_game_ids is null) or g.id = any(coalesce(p_share.official_game_ids, '{}')));
$$;
revoke all on function app_private.schedule_share_events(public.schedule_shares) from public, anon, authenticated, service_role;

-- 共有リンクの発行。p_event_ids には練習のIDと公式戦のIDを入れられる(DBで種類を判定し、別々の列に保存する)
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
  -- 予定を選んだ場合: そのチームの練習・公式戦で、開催日が共有期間内のものだけ
  if p_event_ids is not null and cardinality(p_event_ids) > 0 and v_kinds && array['events', 'attendance']::text[] then
    select array_agg(distinct e) into v_selected from unnest(p_event_ids) e;
    select array_agg(s.id) into v_sessions from public.practice_sessions s
     where s.id = any(v_selected) and s.team_id = p_team_id and s.session_date between p_start and p_end;
    select array_agg(g.id) into v_games from public.games g
     where g.id = any(v_selected) and g.team_id = p_team_id and g.game_type = 'official' and g.game_date between p_start and p_end;
    if cardinality(v_selected) > 100 or coalesce(cardinality(v_sessions), 0) + coalesce(cardinality(v_games), 0) <> cardinality(v_selected) then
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
  insert into public.schedule_shares (team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at)
  values (p_team_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_kinds, p_start, p_end,
          v_sessions, v_games, 2,
          left(coalesce(p_title, ''), 40), p_deadline, v_expires)
  returning schedule_shares.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

-- 共有の内容。events は練習・公式戦を、これまでと同じ形({ id, game_type, game_date, start_time, end_time, location })に kind を加えて返す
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
               'id', x.id, 'kind', x.kind, 'game_type', x.kind, 'opponent_name', x.opponent_name, 'game_date', x.event_date,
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

-- 出欠の保存(練習・公式戦)。p_game_id は get_shared_schedule の events の id(練習のID または 公式戦のID)。
-- 種類は共有の対象の予定から判定する(端末から種類を受け取らない)。予定の行をロックして現在の schedule_key と照合し、違えば stale で拒否する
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

-- ---------------------------------------------------------------------------
-- 5. 保存期間: 練習・公式戦の出欠も、開催日から1年(日本時間)で削除する
--    (件数確認・削除処理の関数名・引数・戻り値の形は038・039と同じ。出欠の件数は、新しい出欠とこれまでの出欠の合計)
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
             where coalesce(s.session_date, g.game_date) < app_private.schedule_retention_cutoff(p_today));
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
        or (ea.game_id is not null and exists (select 1 from public.games g where g.id = ea.game_id and g.game_date < v_cutoff));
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
-- 6. 既存データが変わっていないことの確認(同じ時点の内容で比べる。practice_session_id 以外が変わっていれば失敗させる)
-- ---------------------------------------------------------------------------
do $$
declare
  v_before jsonb;
  v_after jsonb;
begin
  select to_jsonb(t) into v_before from _m040_before t;
  select to_jsonb(x) into v_after from (
    select
      (select md5(coalesce(string_agg((to_jsonb(g) - 'practice_session_id')::text, E'\n' order by g.id), '')) from public.games g) as games,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.stat_events x) as stat_events,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.shooting_entries x) as shooting_entries,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.game_lineups x) as game_lineups,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.opponent_score_events x) as opponent_score_events,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.players x) as players,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.teams x) as teams,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.tournaments x) as tournaments,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.player_id, x.date), '')) from public.player_availability x) as player_availability,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.game_id, x.player_id), '')) from public.practice_attendance x) as practice_attendance,
      (select md5(coalesce(string_agg((to_jsonb(x) - 'event_scope' - 'official_game_ids')::text, E'\n' order by x.id), '')) from public.schedule_shares x) as schedule_shares,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.team_members x) as team_members
  ) x;
  if v_after is distinct from v_before then
    raise exception '既存データが変わったため、040の適用を取り消しました(変更前: %、変更後: %)', v_before, v_after;
  end if;
end;
$$;

commit;
