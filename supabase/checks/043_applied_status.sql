-- Migration 043(出欠のメモ)の適用状況(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値(未適用): applied_043 = false(ほかの列は false または null)、has_041 = true
-- 期待値(適用済み): applied_043 = true、note_length_check = true、note_kind_check = true、validate_handles_note = true、
--                   shared_returns_note = true、share_note_fn = true
-- share_links_stopped: 共有リンクの緊急停止中か(043 で変えない)。notes_stopped: メモの保存の停止中か(043_disable_notes.sql)
-- retention_job_count: 自動削除ジョブの数(0 のまま。043 で開始しない)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id') as has_041,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') as applied_043,
  exists (select 1 from pg_constraint where conname = 'event_attendance_note_length')            as note_length_check,
  exists (select 1 from pg_constraint where conname = 'event_attendance_note_kind')              as note_kind_check,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.event_attendance_validate()')) like '%v_note_only%', false) as validate_handles_note,
  coalesce(pg_get_functiondef(to_regprocedure('public.get_shared_schedule(text, uuid)')) like '%ea.note%', false) as shared_returns_note,
  to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null      as share_note_fn,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note')
       then not has_column_privilege('authenticated', 'public.event_attendance', 'note', 'update') end as notes_stopped,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text::int
  end                                                                                          as retention_job_count;
