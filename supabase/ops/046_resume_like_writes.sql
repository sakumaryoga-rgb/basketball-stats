-- 046_stop_like_writes.sql で止めた、お知らせのいいねの登録・取り消しを再開する
begin;
update public.announcement_like_settings set writes_enabled = true, updated_at = now() where singleton;
commit;

-- 期待値: writes_enabled = true
select writes_enabled from public.announcement_like_settings;
