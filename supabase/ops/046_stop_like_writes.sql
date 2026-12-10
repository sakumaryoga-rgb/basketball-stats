-- 緊急対応(サーバー側の受付スイッチ): お知らせのいいねの登録・取り消しを止める(データ・いいね数の表示は残す)。
-- 関数の実行権限(046_disable_likes.sql)・アプリのビルド時の設定(VITE_ANNOUNCEMENT_LIKES)とは独立に効く。再開は 046_resume_like_writes.sql
begin;
update public.announcement_like_settings set writes_enabled = false, updated_at = now() where singleton;
commit;

-- 期待値: writes_enabled = false
select writes_enabled from public.announcement_like_settings;
