-- 044: 記録のテーブル(client_errors・page_views・user_consents)の権限の最小化(候補。本番への適用は運営者の承認後)
--
-- 背景: Supabase の既定の権限(ALTER DEFAULT PRIVILEGES)により、anon・authenticated に全権限
--   (DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE)が付いていた。
--   RLS のポリシーがない操作(select・update・delete)は RLS で拒否されるが、TRUNCATE は RLS の対象外のため、
--   権限そのものを最小にする(二重の防御)。
-- 変更後:
--   client_errors : anon なし / authenticated INSERT のみ / service_role 変更なし
--   page_views    : anon なし / authenticated INSERT のみ / service_role 変更なし
--   user_consents : anon なし / authenticated SELECT・INSERT のみ / service_role 変更なし
-- 変更しないもの: RLS の有効化・ポリシー(4つ)、管理用の関数(10個)とその実行権限、認証方式、テーブルの定義・データ
-- アプリの動作: アプリ(現行の main・feature/practice-schedule とも)は、client_errors・page_views へは insert だけ(結果を読まない=return=minimal)、
--   user_consents へは本人の行の select と insert だけを行う。管理画面・管理用API は service_role を使う。
-- REVOKE ... ON TABLE は、列単位の権限も取り消す(PostgreSQL の仕様)。PUBLIC への権限も取り消す(既定では付いていない)。
-- 何度実行しても同じ結果になる(冪等)。

begin;

revoke all on table public.client_errors from public, anon, authenticated;
revoke all on table public.page_views    from public, anon, authenticated;
revoke all on table public.user_consents from public, anon, authenticated;

grant insert on table public.client_errors to authenticated;
grant insert on table public.page_views    to authenticated;
grant select, insert on table public.user_consents to authenticated;

commit;
