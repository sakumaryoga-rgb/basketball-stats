-- Migration 040(練習(親)・練習と公式戦の出欠)が適用済みかの確認(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値(040 未適用): practice_sessions_table = false、session_column = false、event_attendance_table = false
-- 期待値(040 適用済み): すべて true(cron_installed・share_links_stopped は運営者の設定による)
-- 期待値(040 をロールバック中): practice_sessions_table = true、games_trigger = false、share_uses_events = false
select
  to_regclass('public.practice_sessions') is not null                                          as practice_sessions_table,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'games' and column_name = 'practice_session_id') as session_column,
  to_regclass('public.event_attendance') is not null                                           as event_attendance_table,
  exists (select 1 from pg_trigger where tgname = 'trg_games_practice_session')                as games_trigger,
  exists (select 1 from pg_policies where tablename = 'practice_attendance' and policyname = 'per-menu attendance retired insert') as per_menu_attendance_retired,
  coalesce(pg_get_functiondef(to_regprocedure('public.get_shared_schedule(text, uuid)')) like '%schedule_share_events%', false) as share_uses_events,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) like '%event_attendance%', false) as purge_counts_events,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  exists (select 1 from pg_extension where extname = 'pg_cron')                                as cron_installed;
