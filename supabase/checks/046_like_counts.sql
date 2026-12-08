-- お知らせのいいね数(記事ごとの件数だけ。user_id・個別のいいねは表示しない。読み取りのみ)
-- 切り戻しの前に実行し、件数を控えておく(切り戻しで、いいねはすべて削除される)
select t.announcement_id, t.published_at, t.accepting, count(l.user_id) as like_count
  from public.announcement_like_targets t
  left join public.announcement_likes l on l.announcement_id = t.announcement_id
 group by t.announcement_id, t.published_at, t.accepting
 order by t.published_at;
