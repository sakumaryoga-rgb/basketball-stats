-- スケジュール関連データの保存期間(自動削除)の状況確認(読み取りのみ)。pg_cron が未インストールでもエラーにならない
-- (2026-12-08: ジョブの登録直後で実行履歴が0件のときに XML の解析エラーになる問題を修正。結果が0行なら null を返す)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
select
  exists (select 1 from pg_extension where extname = 'pg_cron')                                as cron_installed,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', nullif(query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')::text, '')::xml))[1]::text::int
  end                                                                                          as retention_job_count,
  case when to_regclass('cron.job_run_details') is not null and to_regclass('cron.job') is not null then
    (xpath('/row/s/text()', nullif(query_to_xml('select status as s from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = ''purge-expired-schedule-data'' order by d.start_time desc limit 1', false, true, '')::text, '')::xml))[1]::text
  end                                                                                          as last_cron_status,
  (select count(*) from public.schedule_retention_runs)                                        as retention_runs,
  (select max(ran_at) from public.schedule_retention_runs)                                     as last_run_at,
  (select status from public.schedule_retention_runs order by ran_at desc limit 1)             as last_run_status,
  (select availability_deleted || '/' || attendance_deleted || '/' || shares_deleted from public.schedule_retention_runs order by ran_at desc limit 1) as last_deleted_availability_attendance_shares,
  (select cutoff_date from app_private.count_expired_schedule_data())                          as next_cutoff_date,
  (select availability_rows from app_private.count_expired_schedule_data())                    as next_availability_rows,
  (select attendance_rows from app_private.count_expired_schedule_data())                      as next_attendance_rows;
