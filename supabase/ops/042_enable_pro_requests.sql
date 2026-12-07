-- 緊急対応の解除: プロ版の開放リクエストの受付を再開する(042 の適用時と同じ実行権限に戻す。authenticated だけ)
begin;
grant execute on function public.request_pro_unlock(uuid) to authenticated;
commit;

-- 期待値: request_authenticated = true、request_other_roles = false
select
  has_function_privilege('authenticated', 'public.request_pro_unlock(uuid)', 'execute')      as request_authenticated,
  has_function_privilege('anon', 'public.request_pro_unlock(uuid)', 'execute')
    or has_function_privilege('service_role', 'public.request_pro_unlock(uuid)', 'execute')
    or exists (select 1 from aclexplode((select proacl from pg_proc where oid = 'public.request_pro_unlock(uuid)'::regprocedure)) a
                where a.grantee = 0)                                                         as request_other_roles;
