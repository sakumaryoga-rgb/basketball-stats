-- 緊急対応: プロ版の開放リクエストの受付を止める(データは削除しない。042 を適用したまま実行する)
-- アプリ(/pro)の「開放をリクエストする」は「リクエストを送信できませんでした」となり、完了扱いにはならない。
-- リクエスト済みの表示(get_pro_unlock_request)と ADMIN の集計はそのまま使える。再開は 042_enable_pro_requests.sql
begin;
revoke execute on function public.request_pro_unlock(uuid) from authenticated;
commit;

-- 期待値: request_authenticated = false(停止中)、status_authenticated = true、anon・PUBLIC・service_role はどちらも false
select
  has_function_privilege('authenticated', 'public.request_pro_unlock(uuid)', 'execute')      as request_authenticated,
  has_function_privilege('authenticated', 'public.get_pro_unlock_request(uuid)', 'execute')  as status_authenticated,
  has_function_privilege('anon', 'public.request_pro_unlock(uuid)', 'execute')
    or has_function_privilege('service_role', 'public.request_pro_unlock(uuid)', 'execute')
    or exists (select 1 from aclexplode((select proacl from pg_proc where oid = 'public.request_pro_unlock(uuid)'::regprocedure)) a
                where a.grantee = 0)                                                         as request_other_roles;
