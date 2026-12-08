-- お知らせのいいねの登録・取り消しを再開する(046_disable_likes.sql の取り消し)
begin;
grant execute on function public.set_announcement_like(text, boolean) to authenticated;
commit;

-- 期待値: set_authenticated = true、set_anon = false
select
  has_function_privilege('authenticated', 'public.set_announcement_like(text, boolean)', 'execute') as set_authenticated,
  has_function_privilege('anon', 'public.set_announcement_like(text, boolean)', 'execute')          as set_anon;
