-- 038_schedule_retention.sql 実行後の確認(読み取りのみ。削除は実行しない)

-- 1. 実行記録のテーブル(期待: rowsecurity = true、権限は service_role の SELECT のみ。anon・authenticated が無いこと)
select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename = 'schedule_retention_runs';
select grantee, string_agg(privilege_type, ',' order by privilege_type) as privileges
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'schedule_retention_runs' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
 group by grantee;

-- 2. 関数(期待: 3行。app_private にあり、anon・authenticated は実行できない)
select p.proname,
       has_function_privilege('anon', p.oid, 'execute')          as anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_exec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app_private' and p.proname in ('schedule_retention_cutoff', 'count_expired_schedule_data', 'purge_expired_schedule_data')
 order by 1;

-- 3. 基準日の計算(期待: 2027-02-28 / 2026-03-01 / 2025-02-28 / 2024-03-01)
select app_private.schedule_retention_cutoff('2028-02-29') as leap_day,
       app_private.schedule_retention_cutoff('2027-03-01') as after_feb,
       app_private.schedule_retention_cutoff('2026-02-28') as end_of_feb,
       app_private.schedule_retention_cutoff('2025-03-01') as after_leap_year;

-- 4. 削除対象の件数(読み取りのみ。038_precheck.sql の 2 と同じ値)
select * from app_private.count_expired_schedule_data();

-- 5. まだ自動削除は始まっていないこと(期待: 実行記録 0行)
select count(*) as retention_runs from public.schedule_retention_runs;
