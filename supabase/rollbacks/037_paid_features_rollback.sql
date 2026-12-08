-- 037_paid_features.sql のロールバック(SQL Editorで手動実行する。migrationsフォルダではないので自動では実行されない)
--
-- 036の「誰も利用できない」状態に戻す(app_private.team_has_feature を常にfalseへ戻す)。
-- 036の初期版のような「全チームが利用できる」状態には戻らない。
--
-- 注意: 有料契約・決済・無料開放・チームの属性(テスト専用)・操作履歴の記録は削除される(元に戻せない)。
--       本番で有料契約が始まった後は、まずアプリ側を切り戻し、このSQLは原則として使わないこと。
--       Stripe側の契約はこのSQLでは解約されない(必要ならStripeの管理画面で解約する)。
-- スケジュール・出欠のデータ(036のテーブル)は削除しない。

begin;

set local lock_timeout = '5s';

-- 1. 利用権限を先に閉じる(以降の処理が途中で失敗しても、誰も利用できない状態にしておく)
create or replace function app_private.team_has_feature(p_team_id uuid, p_feature text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select false;
$$;
revoke all on function app_private.team_has_feature(uuid, text) from public, anon;
grant execute on function app_private.team_has_feature(uuid, text) to authenticated;

-- 2. チーム削除の制限を外す
drop trigger if exists trg_prevent_team_delete_with_billing on teams;
drop function if exists app_private.prevent_team_delete_with_billing();

-- 3. 関数
drop function if exists public.admin_usage_series(timestamptz, text, boolean);
drop function if exists public.admin_usage_metrics(boolean, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz);
drop function if exists public.billing_team_feature_active(uuid, text);
drop function if exists public.billing_finish_webhook_event(text, text, text);
drop function if exists public.billing_claim_webhook_event(text, text, text, timestamptz);
drop function if exists public.billing_upsert_subscription(jsonb);
drop function if exists public.get_my_billing_contracts();
drop function if exists public.get_team_entitlements(uuid);
drop function if exists app_private.subscription_access_until(text, timestamptz, timestamptz, boolean, integer);
drop function if exists app_private.team_feature_active(uuid, text);

-- 4. テーブル
drop table if exists team_attributes;
drop table if exists admin_audit_logs;
drop table if exists stripe_webhook_events;
drop table if exists billing_fee_records;
drop table if exists billing_refunds;
drop table if exists billing_payments;
drop table if exists team_subscriptions;
drop table if exists billing_checkout_sessions;
drop table if exists billing_customers;
drop table if exists team_feature_grants;
drop table if exists feature_prices;
drop table if exists paid_features;
drop table if exists billing_settings;

commit;
