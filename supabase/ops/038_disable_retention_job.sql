-- スケジュール関連データの自動削除を止める(関数・実行記録は残す)。再開は 038_enable_retention_job.sql
select cron.unschedule(jobid) from cron.job where jobname = 'purge-expired-schedule-data';
select count(*) as remaining_jobs from cron.job where jobname = 'purge-expired-schedule-data'; -- 期待: 0
