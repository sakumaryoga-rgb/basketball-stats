-- スケジュール共有リンクの再開(039_disable_share_links.sql で止めた後に実行する)
-- 実行権限を migration 039 の適用時と同じ状態に戻す。無効化済み・期限切れのリンクは再開しない

begin;
grant execute on function public.get_shared_schedule(text, uuid) to anon, authenticated;
grant execute on function public.save_shared_availability(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.save_shared_attendance(text, uuid, uuid, text, text) to anon, authenticated;
grant execute on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) to authenticated;
grant execute on function public.list_schedule_shares(uuid) to authenticated;
grant execute on function public.manage_schedule_share(uuid, text) to authenticated;
commit;

-- 確認(期待: create / list / manage は anon = false・authenticated = true、get / save_* は両方 true)
select p.proname,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                               'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance')
 order by p.proname;
