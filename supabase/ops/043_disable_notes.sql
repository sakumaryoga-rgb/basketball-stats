-- 出欠のメモの保存の停止(緊急対応・データを保持する。SQL Editorで実行する。043 の適用後に使う)
--
-- 止めるもの(アプリ・共有リンク・旧クライアントのどの経路からも):
--   ・メモの保存の停止・再開の設定(app_private.attendance_note_switch.saving_enabled)を false にする
--     → トリガーがメモの登録・変更・削除を拒否する(note を送らない出欠の回答の保存はこれまでどおりできる)
--     → 共有リンクのメモの保存(save_shared_attendance_note)は 'unavailable' を返し、共有画面にはメモの欄を出さない
--   ・念のため、アプリ(ログインしたメンバー)の event_attendance の挿入・更新の権限を note 以外の列だけに絞り、
--     save_shared_attendance_note の実行権限を外す
-- 変えないもの: 登録済みのメモ(削除しない)・アプリでのメモの表示・出欠の回答・RLS・
--               共有リンクの停止/稼働の状態(共有リンクのほかの関数の実行権限には触れない)
-- この停止は共有リンクの停止・再開(043_disable_share_links.sql / 043_enable_share_links.sql)とは別の状態として残る。
-- 共有リンクを停止・再開しても、メモの保存は止まったまま。再開するときは supabase/ops/043_enable_notes.sql を実行する

begin;
update app_private.attendance_note_switch set saving_enabled = false, changed_at = now() where id;
revoke insert, update on table public.event_attendance from authenticated;
grant insert (team_id, event_kind, event_id, player_id, response, schedule_key) on table public.event_attendance to authenticated;
grant update (team_id, event_kind, event_id, player_id, response, schedule_key) on table public.event_attendance to authenticated;
revoke execute on function public.save_shared_attendance_note(text, uuid, uuid, text) from anon, authenticated;
commit;

-- 確認(期待: notes_stopped = true、note_insert = false、note_update = false、response_update = true、
--       share_note_anon = false、share_note_authenticated = false、share_links_stopped は実行前と同じ)
select (select not saving_enabled from app_private.attendance_note_switch where id)            as notes_stopped,
       has_column_privilege('authenticated', 'public.event_attendance', 'note', 'insert')     as note_insert,
       has_column_privilege('authenticated', 'public.event_attendance', 'note', 'update')     as note_update,
       has_column_privilege('authenticated', 'public.event_attendance', 'response', 'update') as response_update,
       has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute')          as share_note_anon,
       has_function_privilege('authenticated', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute') as share_note_authenticated,
       not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')                          as share_links_stopped;
