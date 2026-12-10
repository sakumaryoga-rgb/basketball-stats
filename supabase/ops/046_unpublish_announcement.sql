-- お知らせの記事を非公開・削除にしたときの、いいねの扱い(運営者が SQL Editor で実行する。記事ID は Markdown の id)
--
-- (A) 一時的に非公開にする: いいね数・自分の状態を返さず、登録・取り消しも受け付けない。いいねのデータは残す(再公開は visible = true)
begin;
update public.announcement_like_targets set visible = false where announcement_id = 'YYYY-MM-DD-xxxx';   -- ← 記事ID に置き換える
commit;
--
-- (B) 記事を削除する: 登録を削除し、その記事のいいねもすべて削除する(on delete cascade。元に戻せない)
--   begin;
--   delete from public.announcement_like_targets where announcement_id = 'YYYY-MM-DD-xxxx';
--   commit;

select announcement_id, published_at, accepting, visible,
       (select count(*) from public.announcement_likes l where l.announcement_id = t.announcement_id) as like_count
  from public.announcement_like_targets t order by published_at;
