-- [R04] 削除関数・実行権限・cron ジョブの状態確認(読み取りのみ)。pg_cron が未インストールでもエラーにならない
-- 期待値(自動削除の有効化前):
--   purge_src_md5 = c41ff7b1db1168b982ab1d99f031000b、count_src_md5 = 4592af2d13dbb07633692ddd716acde9、
--   cutoff_src_md5 = 629f9636d44579061ff9ebc1cdb94a02(041 の定義のまま。R06 の dry_run はこの定義の条件を写している)
--   purge_definer = true、purge_search_path_empty = true
--   purge_exec_public・purge_exec_anon・purge_exec_authenticated・purge_exec_service_role = false(誰もアプリから実行できない)
--   runs_select_anon = false、runs_select_authenticated = false
--   retention_job_count = 0 または null(有効化前)
-- 停止条件: md5 が異なる(本番の関数が想定と違う)/ anon・authenticated・PUBLIC が実行できる → 以降に進まず、定義を確認する
select
  md5((select prosrc from pg_proc where oid = 'app_private.purge_expired_schedule_data(date, text)'::regprocedure)) as purge_src_md5,
  md5((select prosrc from pg_proc where oid = 'app_private.count_expired_schedule_data(date)'::regprocedure))       as count_src_md5,
  md5((select prosrc from pg_proc where oid = 'app_private.schedule_retention_cutoff(date)'::regprocedure))         as cutoff_src_md5,
  (select prosecdef from pg_proc where oid = 'app_private.purge_expired_schedule_data(date, text)'::regprocedure)   as purge_definer,
  coalesce((select proconfig @> array['search_path=""'] from pg_proc where oid = 'app_private.purge_expired_schedule_data(date, text)'::regprocedure), false) as purge_search_path_empty,
  exists (select 1 from aclexplode((select proacl from pg_proc where oid = 'app_private.purge_expired_schedule_data(date, text)'::regprocedure)) a where a.grantee = 0) as purge_exec_public,
  has_function_privilege('anon', 'app_private.purge_expired_schedule_data(date, text)', 'execute')          as purge_exec_anon,
  has_function_privilege('authenticated', 'app_private.purge_expired_schedule_data(date, text)', 'execute') as purge_exec_authenticated,
  has_function_privilege('service_role', 'app_private.purge_expired_schedule_data(date, text)', 'execute')  as purge_exec_service_role,
  has_table_privilege('anon', 'public.schedule_retention_runs', 'select')                                   as runs_select_anon,
  has_table_privilege('authenticated', 'public.schedule_retention_runs', 'select')                          as runs_select_authenticated,
  exists (select 1 from pg_extension where extname = 'pg_cron')                                             as cron_installed,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', nullif(query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text::int
  end                                                                                                       as retention_job_count,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', nullif(query_to_xml('select string_agg(schedule || '' '' || active::text || '' '' || command, '' / '') as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text
  end                                                                                                       as retention_job_definition;
