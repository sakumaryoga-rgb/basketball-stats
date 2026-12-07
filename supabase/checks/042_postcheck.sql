-- 042_pro_unlock_requests.sql 実行後の確認(読み取りのみ。何も変更しない)
-- 期待値:
--   table_exists = true、rls_enabled = true、requests = 0(適用直後)
--   anon_no_access = true、authenticated_no_direct_access = true(テーブルを直接読み書きできない)
--   request_fn_authenticated_only = true、status_fn_authenticated_only = true(anon・PUBLIC は実行できない)
--   grants_active・subscriptions = precheck と同じ(リクエストの仕組みで利用権限・契約は変わらない)
select
  to_regclass('public.pro_unlock_requests') is not null      as table_exists,
  (select relrowsecurity from pg_class where oid = 'public.pro_unlock_requests'::regclass) as rls_enabled,
  (select count(*) from public.pro_unlock_requests)           as requests,
  not has_table_privilege('anon', 'public.pro_unlock_requests', 'select')                  as anon_no_access,
  not has_table_privilege('authenticated', 'public.pro_unlock_requests', 'select')
    and not has_table_privilege('authenticated', 'public.pro_unlock_requests', 'insert')   as authenticated_no_direct_access,
  has_function_privilege('authenticated', 'public.request_pro_unlock(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.request_pro_unlock(uuid)', 'execute')   as request_fn_authenticated_only,
  has_function_privilege('authenticated', 'public.get_pro_unlock_request(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.get_pro_unlock_request(uuid)', 'execute') as status_fn_authenticated_only,
  (select count(*) from public.team_feature_grants where revoked_at is null) as grants_active,
  (select count(*) from public.team_subscriptions)           as subscriptions;
