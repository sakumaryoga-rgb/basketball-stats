-- いいねの登録・取り消しに必要な、利用規約・プライバシーポリシーの版を更新する(規約・ポリシーを改定し、アプリで再同意を求め始めたときに実行する)。
-- 版は src/lib/legal.js の TERMS_VERSION・PRIVACY_VERSION と同じ値にする。更新後は、新しい版に同意した匿名アカウントだけがいいねできる
-- (いいね済みの行・いいね数は変わらない)
begin;
update public.announcement_like_settings
   set required_terms_version = 'YYYY-MM-DD',          -- ← TERMS_VERSION に置き換える
       required_privacy_version = 'YYYY-MM-DD-N',      -- ← PRIVACY_VERSION に置き換える
       updated_at = now()
 where singleton;
commit;

select required_terms_version, required_privacy_version, writes_enabled, max_calls_per_window from public.announcement_like_settings;
