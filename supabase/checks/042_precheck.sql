-- 042_pro_unlock_requests.sql 実行前の確認(読み取りのみ。何も変更しない)
-- 期待値: has_037 = true、already_042 = false、long_transactions = 0
--   grants_active・subscriptions: 無料開放・契約の件数(042 で変わらないこと)
select
  to_regclass('public.paid_features') is not null           as has_037,
  to_regclass('public.pro_unlock_requests') is not null      as already_042,
  (select count(*) from public.team_feature_grants where revoked_at is null) as grants_active,
  (select count(*) from public.team_subscriptions)           as subscriptions,
  (select count(*) from pg_stat_activity where state <> 'idle' and xact_start < now() - interval '1 minute' and pid <> pg_backend_pid()) as long_transactions;
