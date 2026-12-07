-- Migration 041(大会の時刻・大会単位の出欠・共有リンクの大会対応)と 042(プロ版の開放リクエスト)の適用状況(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値(未適用): applied_041 = false、applied_042 = false
-- 期待値(041 適用済み): tournament_time_columns = 2、attendance_allows_tournament = true、share_tournament_column = true、
--                       share_scope_default = 3、validate_handles_tournament = true、share_save_handles_tournament = true、purge_handles_tournament = true
-- 期待値(042 適用済み): pro_requests_table = true、request_fn = true、status_fn = true
-- share_links_stopped: 共有リンクの緊急停止中か(041 で変えない)。retention_job_count: 自動削除ジョブの数(0 のまま。041 で開始しない)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'start_time') as applied_041,
  to_regclass('public.pro_unlock_requests') is not null                                        as applied_042,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name in ('start_time', 'end_time')) as tournament_time_columns,
  exists (select 1 from pg_constraint where conrelid = 'public.event_attendance'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) ilike '%tournament%')                                 as attendance_allows_tournament,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') as share_tournament_column,
  (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'event_scope') as share_scope_default,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.event_attendance_validate()')) like '%tournament_key%', false) as validate_handles_tournament,
  coalesce(pg_get_functiondef(to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)')) like '%tournament_key%', false) as share_save_handles_tournament,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) like '%tournament_id%', false) as purge_handles_tournament,
  to_regprocedure('public.request_pro_unlock(uuid)') is not null                                as request_fn,
  to_regprocedure('public.get_pro_unlock_request(uuid)') is not null                            as status_fn,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text::int
  end                                                                                          as retention_job_count;
