-- Migration 040(練習(親)・練習単位の出欠)が適用済みかの確認(読み取りのみ。何も変更しない)
-- 期待値(040 未適用): practice_sessions_table = false、session_column = false、ほかは null または false
-- 期待値(040 適用済み): practice_sessions_table = true、session_column = true、session_attendance_table = true、
--                      games_trigger = true、share_uses_sessions = true、purge_counts_sessions = true
select
  to_regclass('public.practice_sessions') is not null                                          as practice_sessions_table,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'games' and column_name = 'practice_session_id') as session_column,
  to_regclass('public.practice_session_attendance') is not null                                as session_attendance_table,
  exists (select 1 from pg_trigger where tgname = 'trg_games_practice_session')                as games_trigger,
  pg_get_functiondef(to_regprocedure('public.get_shared_schedule(text, uuid)')) like '%schedule_share_sessions%' as share_uses_sessions,
  pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) like '%practice_session_attendance%' as purge_counts_sessions,
  exists (select 1 from pg_extension where extname = 'pg_cron')                                as cron_installed;
