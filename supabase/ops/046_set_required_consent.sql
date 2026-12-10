-- いいねの登録・取り消しに必要な、利用規約・プライバシーポリシーの版を更新する(規約・ポリシーを改定し、アプリで再同意を求め始めたときに実行する)。
-- 版は src/lib/legal.js の TERMS_VERSION・PRIVACY_VERSION と同じ値にする。更新後は、新しい版に同意した匿名アカウントだけがいいねできる
-- (いいね済みの行・いいね数は変わらない)
begin;
update public.announcement_like_settings
   set required_terms_version = 'YYYY-MM-DD',          -- ← TERMS_VERSION に置き換える
       required_privacy_version = 'YYYY-MM-DD-N',      -- ← PRIVACY_VERSION に置き換える
       updated_at = now()
 where singleton;
-- 置き換え忘れ(YYYY のまま)の場合は中断し、何も変更しない
do $$
begin
  if (select required_terms_version like 'YYYY%' or required_privacy_version like 'YYYY%' from public.announcement_like_settings where singleton) then
    raise exception '版が YYYY-MM-DD のままです。TERMS_VERSION・PRIVACY_VERSION の値に置き換えてください(何も変更していません)';
  end if;
end;
$$;
commit;

select required_terms_version, required_privacy_version, writes_enabled, max_calls_per_window from public.announcement_like_settings;
