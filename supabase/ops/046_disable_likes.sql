-- 緊急対応: お知らせのいいねの登録・取り消しを止める(データは削除しない。046 を適用したまま実行する)
-- アプリでは、いいね数の表示はそのまま、押すと「いいねを保存できませんでした」となり元の表示に戻る。再開は 046_enable_likes.sql
begin;
revoke execute on function public.set_announcement_like(text, boolean) from authenticated;
commit;

-- 期待値: set_authenticated = false(停止中)、get_anon = true、get_authenticated = true
select
  has_function_privilege('authenticated', 'public.set_announcement_like(text, boolean)', 'execute') as set_authenticated,
  has_function_privilege('anon', 'public.get_announcement_like(text)', 'execute')                  as get_anon,
  has_function_privilege('authenticated', 'public.get_announcement_like(text)', 'execute')         as get_authenticated;
