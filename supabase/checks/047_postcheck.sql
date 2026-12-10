-- 047 の適用後確認(読み取りのみ)
-- 期待値(1行): t|t|t|t|t|t|f|f|f|t|t|0(cols|func|events_047|gss_ssa_047|definer|auth_create|anon_create|public_create|service_create|share_read_anon|share_save_anon|new_links)
--   cols, func                      … 列・発行の関数がある
--   events_047, gss_047, ssa_047    … 3つの関数に 047 の条件が入っている
--   definer                         … 発行の関数が SECURITY DEFINER・search_path = ''
--   anon_create, public_create, service_create … anon・PUBLIC・service_role は発行できない
--   auth_create                     … authenticated は発行できる(共有リンクの緊急停止中は f が正しい)
--   share_read_anon                 … 共有リンクの閲覧の実行権限(緊急停止中でなければ t)
--   new_links                       … 適用直後の 047 のリンクの数(0)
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
  (select count(*) from public.schedule_shares where selected_dates is not null) as new_links;
