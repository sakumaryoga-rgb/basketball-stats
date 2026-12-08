-- Migration 038(スケジュール関連データの保存期間)が本番に適用済みかの確認(読み取りのみ。何も変更しない)
-- 039を適用する前に実行する。039は038を前提にしている(038の削除処理を置き換えるため)。
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す。
--
-- 期待値(038適用済み・039未適用・自動削除は未開始の場合):
--   runs_table / cutoff_fn / count_fn / purge_fn          = true(4つとも false なら038は未適用)
--   purge_executable_by_anon / purge_executable_by_authenticated = false(038未適用なら null)
--   replaced_by_039                                       = false(039適用後は true。038未適用なら null)
--   cron_installed                                        = false(true の場合は retention_job_count を確認)
--   retention_job_count                                   = null または 0(自動削除を開始していない)
--   retention_runs                                        = null または 0(削除処理を一度も実行していない)
--   share_table_exists                                    = false(039未適用)
select
  to_regclass('public.schedule_retention_runs') is not null                                   as runs_table,
  to_regprocedure('app_private.schedule_retention_cutoff(date)') is not null                as cutoff_fn,
  to_regprocedure('app_private.count_expired_schedule_data(date)') is not null              as count_fn,
  to_regprocedure('app_private.purge_expired_schedule_data(date, text)') is not null         as purge_fn,
  has_function_privilege('anon', to_regprocedure('app_private.purge_expired_schedule_data(date, text)'), 'execute')          as purge_executable_by_anon,
  has_function_privilege('authenticated', to_regprocedure('app_private.purge_expired_schedule_data(date, text)'), 'execute') as purge_executable_by_authenticated,
  pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) like '%schedule_shares%'         as replaced_by_039,
  exists (select 1 from pg_extension where extname = 'pg_cron')                                as cron_installed,
  -- cron・実行記録のテーブルが無い環境でもエラーにならないよう、テーブルがあるときだけ件数を数える
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text::int
  end                                                                                          as retention_job_count,
  case when to_regclass('public.schedule_retention_runs') is not null then
    (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.schedule_retention_runs', false, true, '')))[1]::text::int
  end                                                                                          as retention_runs,
  to_regclass('public.schedule_shares') is not null                                           as share_table_exists;
