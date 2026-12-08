-- 043 の完全な切り戻し(043_attendance_notes_rollback.sql)の後の確認(読み取りのみ。何も変更しない)
-- 043 で追加・変更したもの(列・制約・関数・トリガー・権限)が残っておらず、041 の状態に戻っていることを確かめる。
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   leftovers = ''(043 の列・制約・関数・トリガー・設定のテーブルが残っていない。残っていれば名前を並べる)
--   attendance_table_acl = 'insert=1 update=1 delete=1'(authenticated のテーブル単位。043_disable_notes.sql の列単位の権限が残っていない)
--   attendance_policies = 5、schedule_feature_policy = true(RLS のポリシーは 043 で変更していない = 041 のまま)
--   validate_is_041 = true(event_attendance_validate が 041 の定義 = メモの処理を含まない)
--   shared_is_041 = true(get_shared_schedule が 041 の定義 = note・notes を返さない)
--   share_links_stopped: 切り戻しの前と同じ(緊急停止の状態を変えない)
select
  concat_ws(', ',
    case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') then 'event_attendance.note' end,
    case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed') then 'schedule_shares.notes_allowed' end,
    case when exists (select 1 from pg_constraint where conname in ('event_attendance_note_length', 'event_attendance_note_kind')) then 'note constraints' end,
    case when to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null then 'save_shared_attendance_note' end,
    case when to_regprocedure('public.get_attendance_note_status()') is not null then 'get_attendance_note_status' end,
    case when to_regprocedure('app_private.attendance_note_saving_enabled()') is not null then 'attendance_note_saving_enabled' end,
    case when to_regprocedure('app_private.event_attendance_note_delete_guard()') is not null then 'event_attendance_note_delete_guard' end,
    case when exists (select 1 from pg_trigger where tgrelid = 'public.event_attendance'::regclass and tgname = 'trg_event_attendance_note_delete_guard') then 'trg_event_attendance_note_delete_guard' end,
    case when to_regclass('app_private.attendance_note_switch') is not null then 'attendance_note_switch' end
  )                                                                                              as leftovers,
  'insert=' || (case when has_table_privilege('authenticated', 'public.event_attendance', 'insert') then '1' else '0' end)
    || ' update=' || (case when has_table_privilege('authenticated', 'public.event_attendance', 'update') then '1' else '0' end)
    || ' delete=' || (case when has_table_privilege('authenticated', 'public.event_attendance', 'delete') then '1' else '0' end) as attendance_table_acl,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'event_attendance')  as attendance_policies,
  exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'event_attendance'
           and policyname = 'schedule feature required' and permissive = 'RESTRICTIVE')           as schedule_feature_policy,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.event_attendance_validate()')) like '%tournament_key%'
           and pg_get_functiondef(to_regprocedure('app_private.event_attendance_validate()')) not like '%note%', false) as validate_is_041,
  coalesce(pg_get_functiondef(to_regprocedure('public.get_shared_schedule(text, uuid)')) not like '%note%', false) as shared_is_041,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')        as share_links_stopped;
