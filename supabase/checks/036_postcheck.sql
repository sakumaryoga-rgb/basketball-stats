-- 036_practice_schedule.sql 実行後の確認(読み取りのみ。何も変更しない)

-- 1. 列・制約(期待: start_time / end_time が time 型で2行、制約は検証済み convalidated = true)
select column_name, data_type, is_nullable from information_schema.columns
 where table_schema = 'public' and table_name = 'games' and column_name in ('start_time', 'end_time') order by 1;
select conname, convalidated from pg_constraint where conname = 'games_practice_time_order';

-- 2. 新しいテーブルとRLS(期待: 2行とも rowsecurity = true)
select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename in ('player_availability', 'practice_attendance') order by 1;

-- 3. ポリシー(期待: 各テーブルに SELECT / INSERT / UPDATE / DELETE の4つ(PERMISSIVE) と
--    「schedule feature required」(RESTRICTIVE・ALL) の1つ、計10行)
select tablename, cmd, permissive, policyname from pg_policies where tablename in ('player_availability', 'practice_attendance') order by 1, 3, 2;

-- 3b. 036だけを適用した時点では誰も利用できない(期待: false)
select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and p.proname = 'team_has_feature';

-- 4. テーブルの権限(期待: authenticated=arwd のみ。anon と PUBLIC が無いこと)
select relname, relacl from pg_class where relnamespace = 'public'::regnamespace and relname in ('player_availability', 'practice_attendance') order by 1;

-- 5. 判定関数(期待: app_privateにあり、security_definer=true、search_path=""、実行権限は authenticated のみ。
--    schedule_touch_updated_at は誰にも実行権限なし)
select n.nspname || '.' || p.proname as function, p.prosecdef as security_definer, p.proconfig, p.proacl
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app_private' order by 1;
select nspname, nspacl from pg_namespace where nspname = 'app_private';  -- 期待: authenticated=U のみ(anon が無い)

-- 6. Realtimeに新しいテーブルを登録していないこと(期待: 0行)
select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('player_availability', 'practice_attendance');

-- 7. 既存データが変わっていないこと(期待: games_with_time = 0、新しいテーブルは 0 行)
select count(*) as games_total,
       count(*) filter (where start_time is not null or end_time is not null) as games_with_time
  from public.games;
select (select count(*) from public.player_availability) as availability_rows,
       (select count(*) from public.practice_attendance) as attendance_rows;

-- 8. 管理ダッシュボード関数が動くこと(期待: エラーなく結果が返る。予定として作っただけの練習は含まれない)
select * from public.admin_games_series(now() - interval '30 days', 'week');
