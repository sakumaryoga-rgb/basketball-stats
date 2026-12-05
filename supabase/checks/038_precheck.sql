-- 038_schedule_retention.sql 実行前の確認(読み取りのみ。何も変更しない)

-- 1. 036・037が適用済みで、038のオブジェクトがまだ無いこと(期待: has_036 = true、has_037 = true、それ以外は null / false)
select to_regclass('public.player_availability') is not null as has_036,
       to_regclass('public.team_feature_grants') is not null as has_037,
       to_regclass('public.schedule_retention_runs')          as retention_runs_table,
       exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'app_private' and p.proname in ('purge_expired_schedule_data', 'count_expired_schedule_data')) as retention_functions_exist;

-- 2. 自動削除を始めた場合に、最初の実行で削除される件数(日本時間の今日を基準。対象日が1年より前のもの)
--    参加できる日時は行の日付、出欠は練習予定の開催日で判定する
select (now() at time zone 'Asia/Tokyo')::date                                   as today_jst,
       ((now() at time zone 'Asia/Tokyo')::date - interval '1 year')::date      as cutoff_date,
       (select count(*) from public.player_availability
         where date < ((now() at time zone 'Asia/Tokyo')::date - interval '1 year')::date) as availability_to_delete,
       (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id
         where g.game_date < ((now() at time zone 'Asia/Tokyo')::date - interval '1 year')::date) as attendance_to_delete,
       (select count(*) from public.player_availability) as availability_total,
       (select count(*) from public.practice_attendance) as attendance_total;

-- 3. pg_cron(毎日の自動実行に使う)が使えるか(期待: available = true。installed は自動削除を始めるまで false でよい)
select exists (select 1 from pg_available_extensions where name = 'pg_cron') as available,
       exists (select 1 from pg_extension where extname = 'pg_cron')          as installed;

-- 4. 実行中の長いトランザクションがないこと(期待: 0行)
select pid, state, now() - xact_start as running_for, left(query, 80) as query
  from pg_stat_activity
 where datname = current_database() and xact_start is not null and now() - xact_start > interval '10 seconds' and pid <> pg_backend_pid();
