-- 036_practice_schedule.sql 実行前の確認(読み取りのみ。何も変更しない)
--
-- 実行順: このファイル → 036_practice_schedule.sql → 036_postcheck.sql → 037_precheck.sql → 037_paid_features.sql → 037_postcheck.sql
-- 各クエリの「期待」と結果が違う場合は、036を実行せずに相談してください。

-- 1. 名前の衝突がないこと(期待: すべて null / false)
select
  to_regclass('public.player_availability')                       as availability_table,
  to_regclass('public.practice_attendance')                       as attendance_table,
  exists (select 1 from pg_namespace where nspname = 'app_private') as app_private_schema_exists,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'games' and column_name in ('start_time', 'end_time')) as games_time_columns_exist,
  exists (select 1 from pg_constraint where conname = 'games_practice_time_order') as time_constraint_exists;

-- 2. 前提となる既存オブジェクトがあること(期待: すべて true)
select
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'is_team_member') as is_team_member,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_daily_games_by_type') as admin_daily_games_by_type,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_games_series') as admin_games_series,
  to_regclass('public.stat_events') is not null      as stat_events,
  to_regclass('public.shooting_entries') is not null as shooting_entries,
  exists (select 1 from pg_roles where rolname = 'authenticated') as role_authenticated;

-- 3. APIに公開されているスキーマ: SQLでは確認できないため、Supabaseダッシュボードの
--    Project Settings → Data API → Exposed schemas に app_private が含まれていないことを確認してください
--    (既定は public, graphql_public。036はapp_privateを公開スキーマに追加しない)

-- 4. 管理ダッシュボードの数値への影響: 036の実行後に「試合 / 練習 / シューティング推移」から外れる件数
--    (status='scheduled'のまま記録が1件もないスクリメージ・シューティング)
select g.game_type,
       count(*)                                                    as total_created,
       count(*) filter (where planned)                             as excluded_after_036,
       count(*) filter (where planned and g.created_at >= now() - interval '30 days') as excluded_last_30_days
  from (
    select g.*,
           (g.game_type in ('practice', 'shooting') and g.status = 'scheduled'
             and not exists (select 1 from public.stat_events e where e.game_id = g.id)
             and not exists (select 1 from public.shooting_entries s where s.game_id = g.id)) as planned
      from public.games g
  ) g
 group by g.game_type
 order by g.game_type;

-- 5. 実行中の長いトランザクションがないこと(期待: 0行。行がある場合は終わるのを待ってから実行)
select pid, state, now() - xact_start as running_for, left(query, 80) as query
  from pg_stat_activity
 where datname = current_database() and xact_start is not null and now() - xact_start > interval '10 seconds' and pid <> pg_backend_pid();
