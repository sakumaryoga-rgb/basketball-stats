-- 練習のスケジュール調整・出欠(PRACTICEカレンダー / 週間スケジュール画面)。
--
-- 1. games(practice/shooting)に開始・終了時刻を追加する。開催日(game_date)・場所(location)は既存カラムを使う。
--    時刻はgame_dateと同じく「チームの現地時刻」(タイムゾーンなし)。日付をまたぐ練習は扱わず、終了は開始より後
--    (24:00まで)とする。既存の試合・練習は時刻なし(null)のまま=「時間未定」として表示する。
-- 2. player_availability: 選手ごと・日付ごとの参加可能な時間帯。1日1行で、0〜23時の1時間枠をビットで持つ。
--    行なし/hour_mask=null=未入力、hour_mask=0=終日参加不可、全ビット(16777215)=終日参加可能、それ以外=一部の時間帯のみ。
--    未入力に戻すときは行を消さずにnullへ更新する(RealtimeはDELETEをteam_idで絞り込めないため、UPDATEで他端末へ届ける)。
--    1枠ごとに行を作らないので、ドラッグで何枠選んでも変更した日の数だけの1回のupsertで保存できる。
-- 3. practice_attendance: 練習予定(practice/shooting)への出欠回答(yes=○ / maybe=△ / no=×)。
--    参加可能時間帯とは別データで、自動では作らない。回答の取り消しは同じ理由でresponse=nullへ更新する。回答時の開催日時をschedule_keyに残し、
--    日時が変わった後の回答は画面上で「変更前の回答」と分かるようにする(回答自体は消さない)。
--
-- 選手名簿はplayers(PLAYERS)をそのまま使う。選手を削除するとその選手の参加可能日時・出欠もcascadeで消え、
-- 練習予定(games)を削除するとその出欠も消える。試合記録・スタッツには一切触れない。
-- 選手はゲスト(guest_game_id付き)を除くチームの選手のみ登録でき、所属していないチームのデータは読み書きできない。
-- 参加可能日時・出欠は、チームのメンバーなら誰の分でも編集できる(既存のPLAYERS・記録と同じ共有URLモデル。
-- 画面で選ぶ「自分」は本人確認ではない)。

alter table games add column if not exists start_time time;
alter table games add column if not exists end_time time;

alter table games drop constraint if exists games_practice_time_order;
alter table games add constraint games_practice_time_order
  check (start_time is null or end_time is null or end_time > start_time);

-- その選手がチームの通常選手(ゲストではない)か
create or replace function public.is_team_regular_player(p_team_id uuid, p_player_id uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from players where id = p_player_id and team_id = p_team_id and guest_game_id is null
  );
$$;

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

drop policy if exists "update own team availability" on player_availability;
create policy "update own team availability" on player_availability for update
  using (is_team_member(team_id))
  with check (is_team_member(team_id) and is_team_regular_player(team_id, player_id));

drop policy if exists "delete own team availability" on player_availability;
create policy "delete own team availability" on player_availability for delete
  using (is_team_member(team_id));

create table if not exists practice_attendance (
  team_id uuid not null references teams(id) on delete cascade,
  game_id uuid not null references games(id) on delete cascade,
  player_id uuid not null references players(id) on delete cascade,
  response text check (response in ('yes', 'maybe', 'no')),
  schedule_key text,
  updated_at timestamptz not null default now(),
  primary key (game_id, player_id)
);

create index if not exists idx_practice_attendance_team on practice_attendance(team_id);

alter table practice_attendance enable row level security;

-- 出欠の対象はそのチームの練習(スクリメージ・シューティング)だけ
create or replace function public.is_team_practice_game(p_team_id uuid, p_game_id uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from games where id = p_game_id and team_id = p_team_id and game_type in ('practice', 'shooting')
  );
$$;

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

-- updated_atはサーバー側の時刻で更新する(端末の時計に依存しない)
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_player_availability_touch on player_availability;
create trigger trg_player_availability_touch before insert or update on player_availability
  for each row execute function touch_updated_at();

drop trigger if exists trg_practice_attendance_touch on practice_attendance;
create trigger trg_practice_attendance_touch before insert or update on practice_attendance
  for each row execute function touch_updated_at();

-- 複数端末での同時入力を反映するため、スケジュール画面を開いている間だけRealtimeで購読する
alter publication supabase_realtime add table player_availability;
alter publication supabase_realtime add table practice_attendance;
