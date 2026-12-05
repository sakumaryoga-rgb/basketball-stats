-- 036: 練習のスケジュール調整・出欠(PRACTICEカレンダー / SCHEDULE画面)
--
-- 1. games(スクリメージ・シューティング)に開始・終了時刻を追加する。開催日(game_date)・場所(location)は既存カラムを使う。
--    時刻はgame_dateと同じく「チームの現地時刻」(タイムゾーンなし)。日付をまたぐ練習は扱わず、終了は開始より後とする。
--    既存の試合・練習は時刻なし(null)のまま=「時間未定」として表示される。
-- 2. player_availability: 選手ごと・日付ごとの参加可能な時間帯。1日1行で、0〜23時の1時間枠をビットで持つ。
--    行なし/hour_mask=null = 未入力、0 = 終日参加不可、16777215(全ビット) = 終日参加可能、それ以外 = 一部の時間帯のみ。
--    未入力に戻すときは行を消さずnullへ更新する(RealtimeはDELETEをteam_idで絞り込めず他端末へ届かないため)。
--    1枠ごとに行を作らないので、何枠選んでも「変更した日の数」の行を1回のupsertで保存できる。
-- 3. practice_attendance: 練習(スクリメージ・シューティング)への出欠回答(yes=○ / maybe=△ / no=×、null=取り消し)。
--    参加可能時間帯とは別データで、自動では作らない。回答時点の開催日・時刻・場所をschedule_keyに残し、
--    それらが変わった後の回答は画面上で「再確認待ち」として○△×の人数とは分けて表示する(回答自体は消さない)。
--    出欠は試合の参加者・STARTING FIVE・シューティングの記録対象・スタッツには一切使われない。
-- 4. 管理ダッシュボードの「試合 / 練習 / シューティング推移」から、予定として作っただけの練習
--    (status='scheduled'のまま記録が1件もないスクリメージ・シューティング)を除外する。
--
-- 選手名簿はplayers(PLAYERS)をそのまま使う。選手を削除するとその選手の参加可能日時・出欠もcascadeで消え、
-- 練習(games)を削除するとその出欠も消える。既存の試合記録・スタッツのテーブルには変更を加えない。
-- アクセスモデルは既存のまま(匿名認証+共有URLで参加したチームのメンバーは、チームの誰の分でも入力できる)。
-- DBで防ぐのは、所属していないチームの読み書き、別チームの選手・ゲスト選手の登録、公式試合への出欠登録。
--
-- 全体を1つのトランザクションで実行する(途中で失敗した場合は何も変更されない)。

begin;

-- ---------------------------------------------------------------------------
-- 1. 練習の開始・終了時刻
-- ---------------------------------------------------------------------------
alter table games add column if not exists start_time time;
alter table games add column if not exists end_time time;

alter table games drop constraint if exists games_practice_time_order;
alter table games add constraint games_practice_time_order
  check (start_time is null or end_time is null or end_time > start_time);

-- ---------------------------------------------------------------------------
-- RLS用の判定関数(security definerでplayers/gamesを参照する。RLSの評価に必要なためauthenticatedにだけ実行を許可)
-- ---------------------------------------------------------------------------

-- その選手がチームの通常選手(ゲストではない)か
create or replace function public.is_team_regular_player(p_team_id uuid, p_player_id uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from players where id = p_player_id and team_id = p_team_id and guest_game_id is null
  );
$$;

-- その試合がチームの練習(スクリメージ・シューティング)か。公式試合(official)はfalse
create or replace function public.is_team_practice_game(p_team_id uuid, p_game_id uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from games where id = p_game_id and team_id = p_team_id and game_type in ('practice', 'shooting')
  );
$$;

revoke execute on function public.is_team_regular_player(uuid, uuid) from public, anon;
revoke execute on function public.is_team_practice_game(uuid, uuid) from public, anon;
grant execute on function public.is_team_regular_player(uuid, uuid) to authenticated;
grant execute on function public.is_team_practice_game(uuid, uuid) to authenticated;

-- updated_atはサーバー側の時刻で更新する(端末の時計に依存しない)
create or replace function public.schedule_touch_updated_at() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.schedule_touch_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. 参加可能日時
-- ---------------------------------------------------------------------------
create table if not exists player_availability (
  team_id uuid not null references teams(id) on delete cascade,
  player_id uuid not null references players(id) on delete cascade,
  date date not null,
  hour_mask integer check (hour_mask between 0 and 16777215),
  updated_at timestamptz not null default now(),
  primary key (player_id, date)
);

create index if not exists idx_player_availability_team_date on player_availability(team_id, date);

alter table player_availability enable row level security;

drop policy if exists "select own team availability" on player_availability;
create policy "select own team availability" on player_availability for select
  using (is_team_member(team_id));

drop policy if exists "insert own team availability" on player_availability;
create policy "insert own team availability" on player_availability for insert
  with check (is_team_member(team_id) and is_team_regular_player(team_id, player_id));

-- USING: 更新できるのは自分のチームの行だけ。WITH CHECK: 更新後もチームの通常選手の行であること
-- (team_id/player_idを別チーム・ゲストに書き換える更新を防ぐ)
drop policy if exists "update own team availability" on player_availability;
create policy "update own team availability" on player_availability for update
  using (is_team_member(team_id))
  with check (is_team_member(team_id) and is_team_regular_player(team_id, player_id));

drop policy if exists "delete own team availability" on player_availability;
create policy "delete own team availability" on player_availability for delete
  using (is_team_member(team_id));

drop trigger if exists trg_player_availability_touch on player_availability;
create trigger trg_player_availability_touch before insert or update on player_availability
  for each row execute function schedule_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 3. 出欠
-- ---------------------------------------------------------------------------
create table if not exists practice_attendance (
  team_id uuid not null references teams(id) on delete cascade,
  game_id uuid not null references games(id) on delete cascade,
  player_id uuid not null references players(id) on delete cascade,
  response text check (response in ('yes', 'maybe', 'no')),
  schedule_key text,
  updated_at timestamptz not null default now(),
  primary key (game_id, player_id)
);

create index if not exists idx_practice_attendance_team_game on practice_attendance(team_id, game_id);
create index if not exists idx_practice_attendance_player on practice_attendance(player_id);

alter table practice_attendance enable row level security;

drop policy if exists "select own team attendance" on practice_attendance;
create policy "select own team attendance" on practice_attendance for select
  using (is_team_member(team_id));

drop policy if exists "insert own team attendance" on practice_attendance;
create policy "insert own team attendance" on practice_attendance for insert
  with check (
    is_team_member(team_id) and is_team_regular_player(team_id, player_id) and is_team_practice_game(team_id, game_id)
  );

drop policy if exists "update own team attendance" on practice_attendance;
create policy "update own team attendance" on practice_attendance for update
  using (is_team_member(team_id))
  with check (
    is_team_member(team_id) and is_team_regular_player(team_id, player_id) and is_team_practice_game(team_id, game_id)
  );

drop policy if exists "delete own team attendance" on practice_attendance;
create policy "delete own team attendance" on practice_attendance for delete
  using (is_team_member(team_id));

drop trigger if exists trg_practice_attendance_touch on practice_attendance;
create trigger trg_practice_attendance_touch before insert or update on practice_attendance
  for each row execute function schedule_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Realtime(SCHEDULE画面を開いている間だけ購読する)。再実行しても失敗しないよう、未登録の場合だけ追加する
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'player_availability') then
    alter publication supabase_realtime add table player_availability;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'practice_attendance') then
    alter publication supabase_realtime add table practice_attendance;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. 管理ダッシュボード: 予定として作っただけの練習(未開始・記録なし)を作成数から除外する
--    (関数のシグネチャ・権限は032/033と同じ。create or replaceのため既存のgrant/revokeはそのまま)
-- ---------------------------------------------------------------------------
create or replace function admin_daily_games_by_type(since timestamptz)
returns table(day date, game_type text, count bigint)
language sql
stable
as $$
  select date(g.created_at at time zone 'Asia/Tokyo') as day, g.game_type, count(*)
  from games g
  where g.created_at >= since
    and not (
      g.game_type in ('practice', 'shooting')
      and g.status = 'scheduled'
      and not exists (select 1 from stat_events e where e.game_id = g.id)
      and not exists (select 1 from shooting_entries s where s.game_id = g.id)
    )
  group by 1, 2
  order by 1;
$$;

create or replace function admin_games_series(since timestamptz, granularity text)
returns table(bucket date, game_type text, count bigint)
language sql
stable
as $$
  select date_trunc(granularity, g.created_at at time zone 'Asia/Tokyo')::date as bucket,
         g.game_type,
         count(*)
  from games g
  where g.created_at >= since
    and not (
      g.game_type in ('practice', 'shooting')
      and g.status = 'scheduled'
      and not exists (select 1 from stat_events e where e.game_id = g.id)
      and not exists (select 1 from shooting_entries s where s.game_id = g.id)
    )
  group by 1, 2
  order by 1;
$$;

revoke execute on function admin_daily_games_by_type(timestamptz) from public, anon, authenticated;
revoke execute on function admin_games_series(timestamptz, text) from public, anon, authenticated;
grant execute on function admin_daily_games_by_type(timestamptz) to service_role;
grant execute on function admin_games_series(timestamptz, text) to service_role;

commit;
