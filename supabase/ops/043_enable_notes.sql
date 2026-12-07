-- 出欠のメモの保存の再開(043_disable_notes.sql で止めた後に実行する)
-- 権限を 043 の適用時と同じ状態に戻す:
--   ・event_attendance: authenticated のテーブル単位の挿入・更新(040 と同じ)
--   ・save_shared_attendance_note: 共有リンクが稼働中(緊急停止中でない)ときだけ anon・authenticated に実行権限を付ける

begin;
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

-- 確認(期待: note_insert = true、note_update = true、share_note_anon = share_links_active と同じ)
select has_column_privilege('authenticated', 'public.event_attendance', 'note', 'insert')     as note_insert,
       has_column_privilege('authenticated', 'public.event_attendance', 'note', 'update')     as note_update,
       has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute')      as share_links_active,
       has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute')       as share_note_anon;
