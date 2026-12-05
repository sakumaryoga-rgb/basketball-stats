-- 037_paid_features.sql 実行前の確認(読み取りのみ。何も変更しない)
--
-- 実行順: 036_precheck.sql → 036_practice_schedule.sql → 036_postcheck.sql → このファイル → 037_paid_features.sql → 037_postcheck.sql
-- このファイルは 036 を適用した「後」に実行する(036が未適用だと 1. の has_036 が false になる)

-- 1. 036が適用済みで、037のオブジェクトがまだ無いこと(期待: has_036 = true、それ以外は null / false)
select
  to_regprocedure('app_private.team_has_feature(uuid, text)') is not null as has_036,
  to_regclass('public.paid_features') as paid_features,
  to_regclass('public.team_subscriptions') as team_subscriptions,
  to_regclass('public.admin_audit_logs') as admin_audit_logs,
  exists (select 1 from pg_trigger where tgname = 'trg_prevent_team_delete_with_billing') as delete_trigger_exists;

-- 2. 同名の関数・テーブルが無いこと(期待: 0行)
select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where p.proname in ('get_team_entitlements', 'get_my_billing_contracts', 'billing_upsert_subscription',
                     'billing_claim_webhook_event', 'billing_finish_webhook_event', 'billing_team_feature_active',
                     'team_feature_active', 'subscription_access_until', 'prevent_team_delete_with_billing',
                     'admin_usage_metrics', 'admin_usage_series');
select tablename from pg_tables where schemaname = 'public'
 and tablename in ('billing_settings', 'feature_prices', 'team_feature_grants', 'billing_customers', 'billing_checkout_sessions',
                   'billing_payments', 'billing_refunds', 'billing_fee_records', 'stripe_webhook_events', 'team_attributes');

-- 3. 036時点で誰もスケジュール機能を使えていないこと(期待: 0 / 0。RESTRICTIVEポリシーで止まっているため、
--    行があっても一般ユーザーからは見えない。ここではpostgres権限で件数だけ確認する)
select (select count(*) from public.player_availability) as availability_rows,
       (select count(*) from public.practice_attendance) as attendance_rows;

-- 4. 開発者チームとして無料開放する2チーム(適用後に管理ダッシュボードから付与する。同名チームが無いことの確認)
--    期待: WEST PALACE と Tokyo Comets がそれぞれ1行ずつ
select id, name, created_at from public.teams
 where lower(trim(name)) in ('west palace', 'tokyo comets') order by name, created_at;
