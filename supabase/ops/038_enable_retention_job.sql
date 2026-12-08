-- スケジュール関連データ(参加できる日時・出欠)の自動削除を開始する(SQL Editorで、運営者が承認後に1回だけ実行)。
--
-- 実行前に必ず:
--   1. 038_precheck.sql の 2(または app_private.count_expired_schedule_data())で削除される件数を確認する
--   2. 2つのテーブルのバックアップを取る(docs/billing-setup.md「スケジュールデータの保存期間」)
--
-- 毎日 03:30(日本時間)= 18:30(UTC)に、対象日から1年を経過した分を削除する。
-- 同じ名前のジョブは上書きされるため、このSQLを再実行しても二重には登録されない。

-- 1. pg_cron(Supabaseの全プランで利用できる拡張機能。追加費用なし)
create extension if not exists pg_cron with schema pg_catalog;

-- 2. 毎日の自動実行を登録
select cron.schedule(
  'purge-expired-schedule-data',
  '30 18 * * *',
  $$select app_private.purge_expired_schedule_data()$$
);

-- 3. 確認(期待: 1行、active = true)
select jobid, jobname, schedule, command, active from cron.job where jobname = 'purge-expired-schedule-data';
