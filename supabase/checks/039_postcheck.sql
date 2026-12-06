-- 039_schedule_share.sql 実行後の確認(読み取りのみ。何も変更しない)

-- 1. テーブルと関数ができていること(期待: share_table = true、share_functions = 6、purge_replaced = true、shares_deleted_column = true)
select to_regclass('public.schedule_shares') is not null as share_table,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                                       'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance')) as share_functions,
       pg_get_functiondef('app_private.purge_expired_schedule_data(date, text)'::regprocedure) like '%schedule_shares%' as purge_replaced,
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'schedule_retention_runs' and column_name = 'shares_deleted') as shares_deleted_column;

-- 2. 実行権限(期待:
--      create / list / manage: anon = false、authenticated = true
--      get_shared_schedule / save_shared_*: anon = true、authenticated = true)
select p.proname,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                               'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance')
 order by p.proname;

-- 3. 一般ユーザーは共有のテーブルと内部の関数を直接使えないこと(期待: すべて false、rls_enabled = true、policies = 0)
select has_table_privilege('anon', 'public.schedule_shares', 'select')          as anon_select,
       has_table_privilege('authenticated', 'public.schedule_shares', 'select') as authenticated_select,
       has_function_privilege('anon', 'app_private.schedule_share_open(text)', 'execute')          as anon_open,
       has_function_privilege('authenticated', 'app_private.schedule_share_open(text)', 'execute') as authenticated_open,
       (select relrowsecurity from pg_class where oid = 'public.schedule_shares'::regclass)        as rls_enabled,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'schedule_shares') as policies;

-- 4. 既存のRLSポリシーの数が実行前と同じこと(039_precheck.sql の 3 と比べる)
select tablename, count(*) as policies from pg_policies
 where schemaname = 'public' and tablename in ('player_availability', 'practice_attendance', 'games', 'players', 'team_members')
 group by tablename order by tablename;

-- 5. 不明なトークンでは何も返さないこと(期待: {"status": "invalid"})
select public.get_shared_schedule('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');

-- 6. 共有リンクの件数(適用直後は0件)
select count(*) as shares from public.schedule_shares;
