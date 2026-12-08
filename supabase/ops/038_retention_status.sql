-- スケジュール関連データの自動削除の実行状況(読み取りのみ)

-- 1. 直近の実行記録(削除件数・失敗時のエラー)
select ran_at at time zone 'Asia/Tokyo' as ran_at_jst, run_date, cutoff_date, availability_deleted, attendance_deleted, status, error_code, error_message, triggered_by
  from public.schedule_retention_runs order by ran_at desc limit 30;

-- 2. pg_cron 側の実行結果(関数の外で失敗した場合はこちらに残る)
select start_time at time zone 'Asia/Tokyo' as start_jst, status, return_message
  from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'purge-expired-schedule-data')
 order by start_time desc limit 30;

-- 3. 次回の削除対象の件数
select * from app_private.count_expired_schedule_data();
