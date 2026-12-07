-- 042_pro_unlock_requests.sql 実行後の確認(読み取りのみ。何も変更しない)
-- 実行権限は実際の ACL(pg_proc.proacl)と has_function_privilege・has_table_privilege から求める(固定値は使わない)
-- 期待値:
--   table_exists = true、rls_enabled = true、requests = 0(適用直後。新しいデータがない)
--   table_closed = true(anon・authenticated はテーブルを直接 select/insert/update/delete できない)、service_role_table = true(ADMIN の集計用)
--   request_fn_public = false、request_fn_anon = false、request_fn_service_role = false、request_fn_authenticated = true
--   status_fn_public = false、status_fn_anon = false、status_fn_service_role = false、status_fn_authenticated = true
--   fns_definer = true(SECURITY DEFINER・search_path = '' に固定)
--   grants_active・subscriptions = 042_precheck.sql と同じ(リクエストの仕組みで利用権限・契約は変わらない)
select
  to_regclass('public.pro_unlock_requests') is not null      as table_exists,
  (select relrowsecurity from pg_class where oid = 'public.pro_unlock_requests'::regclass) as rls_enabled,
  (select count(*) from public.pro_unlock_requests)           as requests,
  not (has_table_privilege('anon', 'public.pro_unlock_requests', 'select') or has_table_privilege('anon', 'public.pro_unlock_requests', 'insert')
       or has_table_privilege('anon', 'public.pro_unlock_requests', 'update') or has_table_privilege('anon', 'public.pro_unlock_requests', 'delete')
       or has_table_privilege('authenticated', 'public.pro_unlock_requests', 'select') or has_table_privilege('authenticated', 'public.pro_unlock_requests', 'insert')
       or has_table_privilege('authenticated', 'public.pro_unlock_requests', 'update') or has_table_privilege('authenticated', 'public.pro_unlock_requests', 'delete')) as table_closed,
  has_table_privilege('service_role', 'public.pro_unlock_requests', 'select')                 as service_role_table,
  exists (select 1 from aclexplode(coalesce((select proacl from pg_proc where oid = 'public.request_pro_unlock(uuid)'::regprocedure),
            acldefault('f', (select proowner from pg_proc where oid = 'public.request_pro_unlock(uuid)'::regprocedure)))) e
           where e.grantee = 0 and e.privilege_type = 'EXECUTE')                              as request_fn_public,
  has_function_privilege('anon', 'public.request_pro_unlock(uuid)', 'execute')               as request_fn_anon,
  has_function_privilege('service_role', 'public.request_pro_unlock(uuid)', 'execute')       as request_fn_service_role,
  has_function_privilege('authenticated', 'public.request_pro_unlock(uuid)', 'execute')      as request_fn_authenticated,
  exists (select 1 from aclexplode(coalesce((select proacl from pg_proc where oid = 'public.get_pro_unlock_request(uuid)'::regprocedure),
            acldefault('f', (select proowner from pg_proc where oid = 'public.get_pro_unlock_request(uuid)'::regprocedure)))) e
           where e.grantee = 0 and e.privilege_type = 'EXECUTE')                              as status_fn_public,
  has_function_privilege('anon', 'public.get_pro_unlock_request(uuid)', 'execute')           as status_fn_anon,
  has_function_privilege('service_role', 'public.get_pro_unlock_request(uuid)', 'execute')   as status_fn_service_role,
  has_function_privilege('authenticated', 'public.get_pro_unlock_request(uuid)', 'execute')  as status_fn_authenticated,
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p
    where p.oid in ('public.request_pro_unlock(uuid)'::regprocedure, 'public.get_pro_unlock_request(uuid)'::regprocedure)) as fns_definer,
  (select count(*) from public.team_feature_grants where revoked_at is null) as grants_active,
  (select count(*) from public.team_subscriptions)           as subscriptions;
