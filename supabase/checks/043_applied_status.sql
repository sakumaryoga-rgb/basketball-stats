-- Migration 043(出欠のメモ)の適用状況(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値(未適用): applied_043 = false(ほかの列は false または null)、has_041 = true
-- 期待値(適用済み): applied_043 = true、note_length_check = true、note_kind_check = true、validate_handles_note = true、
--                   shared_returns_note = true、share_note_fn = true、note_switch = true
-- share_links_stopped: 共有リンクの緊急停止中か(043 で変えない)。
-- notes_stopped: メモの保存の停止中か(043_disable_notes.sql。共有リンクの停止・再開とは別の状態)。
-- share_notes_active: 共有リンクからメモを保存できるか(共有リンクが稼働中 かつ メモの保存が停止中でない ときだけ true)
-- retention_job_count: 自動削除ジョブの数(0 のまま。043 で開始しない)
-- delete_guard: メモの保存の停止中の削除の防止のトリガーがあり有効か(適用済みなら true)
-- notes_allowed_column: 共有リンクごとのメモの公開の可否の列があるか(適用済みなら true)
-- notes_rpc_mismatch: メモの保存の設定・共有リンクの状態と、共有リンクのメモの保存の関数の実行権限が食い違っているか(期待: false)。
--   true のときは、043 の適用後に 039 の手順(039_enable_share_links.sql など)で共有リンクを再開したなどが考えられる。
--   043_enable_share_links.sql を実行すると直る(メモの保存の停止中なら、メモの保存の関数の実行権限は戻さない)
--   (食い違っていても、共有画面の入力欄は実際に保存できるときだけ出し、保存は関数の中でも確認する)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id') as has_041,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') as applied_043,
  exists (select 1 from pg_constraint where conname = 'event_attendance_note_length')            as note_length_check,
  exists (select 1 from pg_constraint where conname = 'event_attendance_note_kind')              as note_kind_check,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.event_attendance_validate()')) like '%v_note_only%', false) as validate_handles_note,
  coalesce(pg_get_functiondef(to_regprocedure('public.get_shared_schedule(text, uuid)')) like '%ea.note%', false) as shared_returns_note,
  to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null      as share_note_fn,
  to_regclass('app_private.attendance_note_switch') is not null                                 as note_switch,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  case when to_regclass('app_private.attendance_note_switch') is not null then
    (xpath('/row/c/text()', query_to_xml('select coalesce((select not saving_enabled from app_private.attendance_note_switch where id), true) as c', false, true, '')))[1]::text::boolean
  end                                                                                          as notes_stopped,
  case when to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null then
    has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute')
    and has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute')
    and (xpath('/row/c/text()', query_to_xml('select not coalesce((select not saving_enabled from app_private.attendance_note_switch where id), true) as c', false, true, '')))[1]::text::boolean
  end                                                                                          as share_notes_active,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text::int
  end                                                                                          as retention_job_count,
  exists (select 1 from pg_trigger where tgrelid = 'public.event_attendance'::regclass
           and tgname = 'trg_event_attendance_note_delete_guard' and tgenabled <> 'D')         as delete_guard,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares'
           and column_name = 'notes_allowed')                                                  as notes_allowed_column,
  case when to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null
            and to_regclass('app_private.attendance_note_switch') is not null then
    has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute')
    is distinct from (has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute')
                      and (xpath('/row/c/text()', query_to_xml('select coalesce((select saving_enabled from app_private.attendance_note_switch where id), false) as c', false, true, '')))[1]::text::boolean)
  end                                                                                          as notes_rpc_mismatch;
