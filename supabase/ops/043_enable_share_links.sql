-- スケジュール共有リンクの再開(043 の適用後の版。043_disable_share_links.sql・039_disable_share_links.sql で止めた後に実行する)
-- 実行権限を migration 039・043 の適用時と同じ状態に戻す。無効化済み・期限切れのリンクは再開しない。
-- 共有リンクのメモの保存(save_shared_attendance_note)は、メモの保存を停止していない(043_disable_notes.sql を実行していない)
-- ときだけ再開する。メモの保存の停止中は、共有リンクを再開してもメモの保存は止まったまま(設定 attendance_note_switch には触れない)

begin;
grant execute on function public.get_shared_schedule(text, uuid) to anon, authenticated;
grant execute on function public.save_shared_availability(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.save_shared_attendance(text, uuid, uuid, text, text) to anon, authenticated;
do $$
begin
  if coalesce((select saving_enabled from app_private.attendance_note_switch where id), false) then
    grant execute on function public.save_shared_attendance_note(text, uuid, uuid, text) to anon, authenticated;
  end if;
end;
$$;
grant execute on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) to authenticated;
grant execute on function public.list_schedule_shares(uuid) to authenticated;
grant execute on function public.manage_schedule_share(uuid, text) to authenticated;
commit;

-- 確認(期待: create / list / manage は anon = false・authenticated = true、get / save_availability / save_attendance は両方 true、
--       save_shared_attendance_note はメモの保存が停止中でなければ両方 true・停止中なら両方 false)
select p.proname,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                               'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance', 'save_shared_attendance_note')
 order by p.proname;
