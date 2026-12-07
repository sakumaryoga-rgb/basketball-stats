-- 出欠のメモの保存の再開(043_disable_notes.sql で止めた後に実行する)
--   ・メモの保存の停止・再開の設定を true に戻す
--   ・event_attendance: authenticated のテーブル単位の挿入・更新(040 と同じ)に戻す
--   ・save_shared_attendance_note: 共有リンクが稼働中(緊急停止中でない)ときだけ anon・authenticated に実行権限を付ける
-- 共有リンクの停止は解除しない(共有リンクが停止中なら、共有リンクからのメモの保存は共有リンクの再開
-- 043_enable_share_links.sql まで止まったまま。アプリからのメモの保存だけが再開する)

begin;
update app_private.attendance_note_switch set saving_enabled = true, changed_at = now() where id;
revoke insert, update on table public.event_attendance from authenticated;
grant insert, update on table public.event_attendance to authenticated;
do $$
begin
  if has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute') then
    grant execute on function public.save_shared_attendance_note(text, uuid, uuid, text) to anon, authenticated;
  end if;
end;
$$;
commit;

-- 確認(期待: notes_stopped = false、note_insert = true、note_update = true、share_note_anon = share_links_active と同じ)
select (select not saving_enabled from app_private.attendance_note_switch where id)            as notes_stopped,
       has_column_privilege('authenticated', 'public.event_attendance', 'note', 'insert')     as note_insert,
       has_column_privilege('authenticated', 'public.event_attendance', 'note', 'update')     as note_update,
       has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute')      as share_links_active,
       has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute')       as share_note_anon;
