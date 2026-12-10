-- 047 の適用後確認(読み取りのみ)
-- 期待値(1行): t|t|t|t|t|t|f|f|f|t|t|0|running(cols|func|events_047|gss_ssa_047|definer|auth_create|anon_create|public_create|service_create|share_read_anon|share_save_anon|new_links|fn_defs)
--   cols, func                      … 列・発行の関数がある
--   events_047, gss_047, ssa_047    … 3つの関数に 047 の条件が入っている
--   definer                         … 発行の関数が SECURITY DEFINER・search_path = ''
--   anon_create, public_create, service_create … anon・PUBLIC・service_role は発行できない
--   auth_create                     … authenticated は発行できる(共有リンクの緊急停止中は f が正しい)
--   share_read_anon                 … 共有リンクの閲覧の実行権限(緊急停止中でなければ t)
--   new_links                       … 適用直後の 047 のリンクの数(0)
-- fn_defs … 047 の5関数(置き換えた3関数・新しい発行の関数・一覧の日付の関数)と既存の発行・一覧の関数の本体の MD5・所有者・SECURITY DEFINER・search_path・実行権限
--           (047 の2つの新しい関数は、043 の緊急停止の手順では実行権限を外さず、関数の中で既存の発行・一覧の関数の実行権限を確かめて止まる。
--            そのため緊急停止中は 0010 と 0000 のどちらも stopped とみなす)
--           running = 047 の定義と一致(稼働中) / stopped = 一致(043 の緊急停止中に適用した場合。期待値の 6列目 auth_create・10〜11列目も f になる)
--           想定の MD5: schedule_share_events 98d09db3f067f57f235dfc77d1842c64 / get_shared_schedule 2e5a7508b0d4affe5836ce37764720f7 /
--                       save_shared_availability e460af0a6ae57c03476c3e0515029362 / create_schedule_share_dates 37a892c33b285097b868d3ad478dfadf /
--                       create_schedule_share 0805d438c18c0784663e897f99533838(変更しない) /
--                       list_schedule_shares 9b62e2046a58e338f2c7ef2b08a6ad3c(変更しない) / list_schedule_share_dates 4957b5c1b9d00c253b8bbb672770315d(実行権限は list_schedule_shares と同じ)
with fn(sig, md5, acl_running, acl_stopped) as (values
        ('app_private.schedule_share_events(public.schedule_shares)', '98d09db3f067f57f235dfc77d1842c64', '0000', '0000'),
        ('public.get_shared_schedule(text, uuid)', '2e5a7508b0d4affe5836ce37764720f7', '0110', '0000'),
        ('public.save_shared_availability(text, uuid, jsonb)', 'e460af0a6ae57c03476c3e0515029362', '0110', '0000'),
        ('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', '0805d438c18c0784663e897f99533838', '0010', '0000'),
        ('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', '37a892c33b285097b868d3ad478dfadf', '0010', '0010|0000'),
        ('public.list_schedule_shares(uuid)', '9b62e2046a58e338f2c7ef2b08a6ad3c', '0010', '0000'),
        ('public.list_schedule_share_dates(uuid)', '4957b5c1b9d00c253b8bbb672770315d', '0010', '0010|0000')
), cur as (
  select f.*, md5(p.prosrc) as cur_md5, pg_get_userbyid(p.proowner) as owner,
         p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false) as definer,
         case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
         || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
         || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
         || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end as acl
    from fn f left join pg_proc p on p.oid = to_regprocedure(f.sig)
), defs as (
  select case
           when exists (select 1 from cur where cur_md5 is distinct from md5 or owner is distinct from 'postgres' or not coalesce(definer, false))
             then 'mismatch:' || (select string_agg(split_part(sig, '(', 1), ',' order by sig) from cur where cur_md5 is distinct from md5 or owner is distinct from 'postgres' or not coalesce(definer, false))
           when (select bool_and(acl = acl_running) from cur) then 'running'
           when (select bool_and(acl ~ ('^(' || acl_stopped || ')$')) from cur) then 'stopped'
           else 'acl_mismatch:' || (select string_agg(split_part(sig, '(', 1) || '=' || acl, ',' order by sig) from cur where not (acl = acl_running or acl ~ ('^(' || acl_stopped || ')$')))
         end as fn_defs
)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'selected_dates')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'availability_dates') as cols,
  to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null as func,
  position('p_share.selected_dates' in pg_get_functiondef('app_private.schedule_share_events(public.schedule_shares)'::regprocedure)) > 0 as events_047,
  position('availability_dates' in pg_get_functiondef('public.get_shared_schedule(text, uuid)'::regprocedure)) > 0
    and position('availability_dates' in pg_get_functiondef('public.save_shared_availability(text, uuid, jsonb)'::regprocedure)) > 0 as gss_ssa_047,
  (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)'::regprocedure) as definer,
  has_function_privilege('authenticated', 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', 'execute') as auth_create,
  has_function_privilege('anon', 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', 'execute') as anon_create,
  exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where p.oid = 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)'::regprocedure and a.grantee = 0) as public_create,
  has_function_privilege('service_role', 'public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', 'execute') as service_create,
  has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute') as share_read_anon,
  has_function_privilege('anon', 'public.save_shared_availability(text, uuid, jsonb)', 'execute') as share_save_anon,
  (select count(*) from public.schedule_shares where selected_dates is not null) as new_links,
  (select fn_defs from defs) as fn_defs;
