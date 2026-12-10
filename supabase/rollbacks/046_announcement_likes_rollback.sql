-- 046(お知らせのいいね)の切り戻し。3つの関数と2つのテーブルを削除する(いいねのデータもすべて削除される。元に戻せない)
-- 実行前に supabase/checks/046_like_counts.sql で件数を控える。データを残したまま止めるだけなら supabase/ops/046_disable_likes.sql を使う。
-- 他のテーブル・036〜045 には影響しない。アプリ(いいねの欄)は関数が無いと表示されなくなる(共有ボタンはそのまま使える)
begin;
set local lock_timeout = '5s';
drop function if exists public.set_announcement_like(text, boolean);
drop function if exists public.get_announcement_like(text);
drop function if exists public.get_announcement_likes(text[]);
drop table if exists public.announcement_likes;
drop table if exists public.announcement_like_calls;
drop table if exists public.announcement_like_settings;
drop table if exists public.announcement_like_targets;
notify pgrst, 'reload schema';
commit;

-- 期待値: 6つとも false
select
  to_regclass('public.announcement_like_targets') is not null                as targets_table,
  to_regclass('public.announcement_likes') is not null                       as likes_table,
  to_regprocedure('public.get_announcement_like(text)') is not null          as get_fn,
  to_regprocedure('public.set_announcement_like(text, boolean)') is not null as set_fn,
  to_regprocedure('public.get_announcement_likes(text[])') is not null       as get_list_fn,
  to_regclass('public.announcement_like_settings') is not null or to_regclass('public.announcement_like_calls') is not null as settings_tables;
