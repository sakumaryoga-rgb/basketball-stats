-- お知らせのいいねの登録・取り消しの受付を有効にする(Migration 046 の適用直後は無効。046_stop_like_writes.sql で止めた後の再開にも使う)
-- 実行してよいのは、次のすべてを満たした後だけ:
--   1. いいねに対応したプライバシーポリシーの新版が施行されている(アプリの PRIVACY_VERSION が新版)
--   2. supabase/ops/046_set_required_consent.sql で、要求する版を新版に更新した
--   3. 新版を公開した本番のアプリで、新版に同意できることを確かめた(Tokyo Comets の端末で再同意する)
--   4. 運営者が受付の開始を承認した
-- 次の場合は、何も変更せずに中断する:
--   - 要求する版が、いいねを記載していない 2026-12-07-3 のまま
--   - 要求する版の利用規約・プライバシーポリシーへの同意の記録(user_consents)が1件もない
--     (新版の公開前・新版に同意できることを確かめる前に、受付を始めないため。件数だけを確かめ、記録の内容は出力しない)
begin;
do $$
begin
  if (select required_privacy_version from public.announcement_like_settings where singleton) = '2026-12-07-3' then
    raise exception '要求するプライバシーポリシーの版が 2026-12-07-3(いいねの記載なし)のままです。先に 046_set_required_consent.sql で新版に更新してください(何も変更していません)';
  end if;
  if not exists (
    select 1 from public.user_consents c, public.announcement_like_settings s
    where s.singleton and c.terms_version = s.required_terms_version and c.privacy_version = s.required_privacy_version
  ) then
    raise exception '要求する版への同意の記録がまだありません。新版を公開したアプリで同意できることを確かめてから実行してください(何も変更していません)';
  end if;
end;
$$;
update public.announcement_like_settings set writes_enabled = true, updated_at = now() where singleton;
commit;

-- 期待値: writes_enabled = true・要求する版が新版
select writes_enabled, required_terms_version, required_privacy_version from public.announcement_like_settings;
