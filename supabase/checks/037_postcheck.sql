-- 037_paid_features.sql 実行後の確認(読み取りのみ。何も変更しない)

-- 1. テーブルとRLS(期待: 13行すべて rowsecurity = true)
select tablename, rowsecurity from pg_tables where schemaname = 'public'
 and tablename in ('billing_settings', 'paid_features', 'feature_prices', 'team_feature_grants', 'billing_customers',
                   'billing_checkout_sessions', 'team_subscriptions', 'billing_payments', 'billing_refunds',
                   'billing_fee_records', 'stripe_webhook_events', 'admin_audit_logs', 'team_attributes')
 order by 1;

-- 2. 課金関連テーブルの権限(期待: service_role だけ。anon・authenticated が含まれないこと)
select relname, relacl from pg_class where relnamespace = 'public'::regnamespace
 and relname in ('billing_settings', 'paid_features', 'feature_prices', 'team_feature_grants', 'billing_customers',
                 'billing_checkout_sessions', 'team_subscriptions', 'billing_payments', 'billing_refunds',
                 'billing_fee_records', 'stripe_webhook_events', 'admin_audit_logs', 'team_attributes')
 order by 1;

-- 3. 一般ユーザー向けのポリシーが無いこと(期待: 0行)
select tablename, policyname from pg_policies
 where tablename in ('billing_settings', 'paid_features', 'feature_prices', 'team_feature_grants', 'billing_customers',
                     'billing_checkout_sessions', 'team_subscriptions', 'billing_payments', 'billing_refunds',
                     'billing_fee_records', 'stripe_webhook_events', 'admin_audit_logs', 'team_attributes');

-- 4. 関数の権限(期待: get_team_entitlements・get_my_billing_contracts・app_private.team_has_feature は authenticated、
--    billing_* は service_role だけ、app_private.team_feature_active などは誰にも付与しない。anon はどれにも無い)
select n.nspname || '.' || p.proname as function, p.prosecdef as security_definer, p.proconfig, p.proacl
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where (n.nspname = 'app_private') or p.proname in ('get_team_entitlements', 'get_my_billing_contracts', 'billing_upsert_subscription',
        'billing_claim_webhook_event', 'billing_finish_webhook_event', 'billing_team_feature_active',
        'admin_usage_metrics', 'admin_usage_series')
 order by 1;

-- 5. 初期データ(期待: schedule / 200円 / 公開 false / 新規受付 false / 提供 true / 猶予14日、entitlement_mode = live)
--    第1段階は非公開・受付停止のまま。正式リリース時に管理ダッシュボードで変更する
select key, name, price_jpy, is_public, accepting_new, service_enabled, past_due_grace_days from public.paid_features;
select entitlement_mode from public.billing_settings;

-- 6. この時点では、どのチームもスケジュール機能を利用できない(期待: 0行。無料開放・契約はまだ無い)
select * from public.team_feature_grants;
select * from public.team_subscriptions;

-- 7. チーム削除の保護トリガー(期待: 1行)
select tgname from pg_trigger where tgname = 'trg_prevent_team_delete_with_billing';

-- 8. 既存データに影響がないこと(期待: games・players・teams の件数が実行前と同じ)
select (select count(*) from public.teams) as teams, (select count(*) from public.players) as players, (select count(*) from public.games) as games;
