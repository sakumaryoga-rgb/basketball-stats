-- 038_schedule_retention.sql のロールバック(SQL Editorで手動実行する)
--
-- 自動削除のジョブを止め、削除処理の関数と実行記録のテーブルを削除する。
-- 注意: 自動削除で既に削除された参加できる日時・出欠は、このSQLでは戻らない。
--       戻す必要がある場合は、自動削除を始める前に取ったバックアップから復元する(docs/billing-setup.md「スケジュールデータの保存期間」)。

begin;

set local lock_timeout = '5s';

-- 1. 自動削除のジョブ(pg_cron)が登録されていれば止める
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-expired-schedule-data';
  end if;
end;
$$;

-- 2. 関数と実行記録
drop function if exists app_private.purge_expired_schedule_data(date, text);
drop function if exists app_private.count_expired_schedule_data(date);
drop function if exists app_private.schedule_retention_cutoff(date);
drop table if exists schedule_retention_runs;

commit;
