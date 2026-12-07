-- 出欠のメモの保存の停止(緊急対応・データを保持する。SQL Editorで実行する。043 の適用後に使う)
--
-- 止めるもの:
--   ・アプリ(ログインしたメンバー)からのメモの登録・変更・削除: event_attendance の挿入・更新の権限を、note 以外の列だけに絞る
--     (出欠の回答の保存はこれまでどおりできる。メモを送る保存だけが権限のエラーになり、アプリは入力内容を残して「保存できませんでした」と表示する)
--   ・共有リンクからのメモの保存: save_shared_attendance_note の実行権限を外す
-- 変えないもの: 登録済みのメモ(削除しない)・メモの表示・出欠の回答・RLS・共有リンクのほかの関数(閲覧・出欠・参加可能時間)
-- 再開するときは supabase/ops/043_enable_notes.sql を実行する

begin;
revoke insert, update on table public.event_attendance from authenticated;
grant insert (team_id, event_kind, event_id, player_id, response, schedule_key) on table public.event_attendance to authenticated;
grant update (team_id, event_kind, event_id, player_id, response, schedule_key) on table public.event_attendance to authenticated;
revoke execute on function public.save_shared_attendance_note(text, uuid, uuid, text) from anon, authenticated;
commit;

-- 確認(期待: note_insert = false、note_update = false、response_update = true、share_note_anon = false、share_note_authenticated = false)
select has_column_privilege('authenticated', 'public.event_attendance', 'note', 'insert')     as note_insert,
       has_column_privilege('authenticated', 'public.event_attendance', 'note', 'update')     as note_update,
       has_column_privilege('authenticated', 'public.event_attendance', 'response', 'update') as response_update,
       has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute')          as share_note_anon,
       has_function_privilege('authenticated', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute') as share_note_authenticated;
