-- [R09] 自動削除ジョブの有効化後の確認(読み取りのみ)。038_enable_retention_job.sql(R08)の実行直後と、翌日の実行後に行う
-- 期待値(有効化直後):
--   job_count = 1、job_active = true、job_schedule = '30 18 * * *'(毎日 03:30 JST)、
--   job_command = 'select app_private.purge_expired_schedule_data()'
--   purge_exec_anon = false、purge_exec_authenticated = false(有効化で実行権限は変わらない)
-- 期待値(翌日 03:30 JST 以降): last_run_status = 'ok'、last_cron_status = 'succeeded'
-- 停止条件: job_count が 2 以上 / last_run_status = 'error' / last_cron_status = 'failed' → R10 で停止し、R11 でエラーを確認する
select
  (xpath('/row/c/text()', nullif(query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text::int as job_count,
  (xpath('/row/c/text()', nullif(query_to_xml('select bool_and(active) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text as job_active,
  (xpath('/row/c/text()', nullif(query_to_xml('select max(schedule) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text as job_schedule,
  (xpath('/row/c/text()', nullif(query_to_xml('select max(command) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text as job_command,
  has_function_privilege('anon', 'app_private.purge_expired_schedule_data(date, text)', 'execute')          as purge_exec_anon,
  has_function_privilege('authenticated', 'app_private.purge_expired_schedule_data(date, text)', 'execute') as purge_exec_authenticated,
  (select status from public.schedule_retention_runs order by ran_at desc limit 1)                          as last_run_status,
  (select ran_at at time zone 'Asia/Tokyo' from public.schedule_retention_runs order by ran_at desc limit 1) as last_run_at_jst,
  (xpath('/row/s/text()', nullif(query_to_xml('select status as s from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = ''purge-expired-schedule-data'' order by d.start_time desc limit 1', false, true, '')::text, '')::xml))[1]::text as last_cron_status;
