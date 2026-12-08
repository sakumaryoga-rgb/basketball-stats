-- 新しいお知らせの記事を、いいねの対象として登録する(記事を公開するときに運営者が SQL Editor で実行する)
-- 記事 ID と公開日時は、記事の Markdown(src/content/announcements/<id>.md)の id・publishedAt と同じ値にする。
-- 登録しない記事では、アプリにいいねの欄が表示されない(共有ボタンは表示される)。同じ ID の再実行は何も変更しない
begin;
insert into public.announcement_like_targets (announcement_id, published_at)
values ('YYYY-MM-DD-xxxx', 'YYYY-MM-DDTHH:MM:00+09:00')   -- ← 記事の id・publishedAt に置き換える
on conflict (announcement_id) do nothing;
commit;

-- 特定の記事のいいねの受付だけを止める場合(いいね数の表示とデータは残る):
--   update public.announcement_like_targets set accepting = false where announcement_id = '<記事ID>';

select announcement_id, published_at, accepting from public.announcement_like_targets order by published_at;
