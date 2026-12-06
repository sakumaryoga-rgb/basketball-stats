-- Migration 038(スケジュール関連データの保存期間)が本番に適用済みかの確認(読み取りのみ。何も変更しない)
-- 039を適用する前に実行する。039は038を前提にしている(038の削除処理を置き換えるため)。

-- 1. 038のオブジェクトがそろっているか
--    期待(適用済み): runs_table = true、cutoff_fn = true、count_fn = true、purge_fn = true
--    すべて false なら 038 は未適用 → 先に 038_precheck.sql → 038本体 → 038_postcheck.sql を実行する
--    一部だけ true の場合は、適用が途中で止まっていないか確認する(038は1トランザクションなので通常は起きない)
select to_regclass('public.schedule_retention_runs') is not null                                   as runs_table,
       to_regprocedure('app_private.schedule_retention_cutoff(date)') is not null                as cutoff_fn,
       to_regprocedure('app_private.count_expired_schedule_data(date)') is not null              as count_fn,
       to_regprocedure('app_private.purge_expired_schedule_data(date, text)') is not null         as purge_fn;

-- 2. 一般ユーザー(anon・authenticated)が削除処理を実行できないこと(期待: すべて false。038未適用の場合は0行)
select p.proname,
       has_function_privilege('anon', p.oid, 'execute')          as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_execute
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app_private' and p.proname in ('purge_expired_schedule_data', 'count_expired_schedule_data', 'schedule_retention_cutoff');

-- 3. 削除処理が039で置き換え済みか(期待: 039適用前は false、039適用後は true)
--    (038未適用の場合は null)
select pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) like '%schedule_shares%' as replaced_by_039;

-- 4. 自動削除(pg_cron)を開始済みか(期待: 運営者が開始を承認するまでは cron_installed = false または job_count = 0)
select exists (select 1 from pg_extension where extname = 'pg_cron') as cron_installed;
-- cron_installed = true の場合だけ、次も実行する(false のときに実行すると cron スキーマが無いためエラーになる)
-- select jobid, jobname, schedule, active from cron.job where jobname = 'purge-expired-schedule-data';

-- 5. 実行記録(038適用済みの場合のみ。自動削除を開始していなければ0行)
-- select ran_at, status, availability_deleted, attendance_deleted from public.schedule_retention_runs order by ran_at desc limit 5;
