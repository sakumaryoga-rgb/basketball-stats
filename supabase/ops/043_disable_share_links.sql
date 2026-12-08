-- スケジュール共有リンクの緊急停止(043 の適用後の版。SQL Editorで実行する)
--
-- 共有用の関数7つ(043 のメモの保存 save_shared_attendance_note を含む)の実行権限を外し、すべての共有リンクの閲覧・回答と、新しいリンクの発行・一覧・無効化を止める。
-- 共有リンクの設定(schedule_shares)と、共有リンクから保存済みの回答はそのまま残す(データは変更しない)。
-- アプリのSCHEDULE画面からは共有アイコンが消え、開いている共有画面は次の通信から「読み込めませんでした」になる。
-- 再開するときは supabase/ops/043_enable_share_links.sql を実行する。
-- メモの保存の停止・再開の設定(043_disable_notes.sql / 043_enable_notes.sql)には触れない(別の状態として残る)。
-- 特定のチームだけ止める場合は、この操作ではなく schedule_shares の revoked_at を設定する(docs/billing-setup.md 2-3c)。

begin;
revoke execute on function public.get_shared_schedule(text, uuid) from anon, authenticated;
revoke execute on function public.save_shared_availability(text, uuid, jsonb) from anon, authenticated;
revoke execute on function public.save_shared_attendance(text, uuid, uuid, text, text) from anon, authenticated;
revoke execute on function public.save_shared_attendance_note(text, uuid, uuid, text) from anon, authenticated;
revoke execute on function public.create_schedule_share(uuid, text[], date, date, uuid[], text, date) from authenticated;
revoke execute on function public.list_schedule_shares(uuid) from authenticated;
revoke execute on function public.manage_schedule_share(uuid, text) from authenticated;
commit;

-- 確認(期待: すべて false)
select p.proname,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                               'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance', 'save_shared_attendance_note')
 order by p.proname;
