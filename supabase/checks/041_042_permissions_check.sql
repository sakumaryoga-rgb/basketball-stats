-- 041・042 の RLS・関数の実行権限の確認(読み取りのみ。何も変更しない)。適用後に実行する
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値:
--   event_attendance_rls = true、event_attendance_policies = 5、schedule_feature_policy = true(プロ版 = schedule の利用権限が必要。040 と同じ)
--   event_attendance_anon_closed = true
--   tournaments_policy_unchanged = true(027 の「manage own team tournaments」のまま)
--   share_acl: 共有リンクの関数の実行権限(稼働中: create_schedule_share:0100 get_shared_schedule:1100 save_shared_attendance:1100、
--              緊急停止中は 0000)。041 の前と同じであること。並びは anon/authenticated/public/service_role
--   internal_fns_closed = true(app_private の内部関数は一般ユーザーから実行できない)
--   pro_requests_rls = true、pro_requests_direct_closed = true(anon・authenticated はテーブルを直接読み書きできない)
--   pro_fns_acl = 'request:0100 status:0100'(authenticated だけが実行できる)
select
  (select relrowsecurity from pg_class where oid = 'public.event_attendance'::regclass)          as event_attendance_rls,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'event_attendance') as event_attendance_policies,
  exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'event_attendance'
           and policyname = 'schedule feature required' and permissive = 'RESTRICTIVE')         as schedule_feature_policy,
  not has_table_privilege('anon', 'public.event_attendance', 'select')                           as event_attendance_anon_closed,
  (select count(*) = 1 from pg_policies where schemaname = 'public' and tablename = 'tournaments'
     and policyname = 'manage own team tournaments')                                              as tournaments_policy_unchanged,
  (select string_agg(f || ':' ||
            (case when has_function_privilege('anon', p, 'execute') then '1' else '0' end) ||
            (case when has_function_privilege('authenticated', p, 'execute') then '1' else '0' end) ||
            (case when exists (select 1 from aclexplode(coalesce((select proacl from pg_proc where oid = p::regprocedure), acldefault('f', (select proowner from pg_proc where oid = p::regprocedure)))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') then '1' else '0' end) ||
            (case when has_function_privilege('service_role', p, 'execute') then '1' else '0' end), ' ' order by f)
     from (values ('create_schedule_share', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)'),
                  ('get_shared_schedule', 'public.get_shared_schedule(text, uuid)'),
                  ('save_shared_attendance', 'public.save_shared_attendance(text, uuid, uuid, text, text)')) v(f, p)) as share_acl,
  not has_function_privilege('authenticated', 'app_private.tournament_key(public.tournaments)', 'execute')
    and not has_function_privilege('authenticated', 'app_private.event_belongs_to_team(uuid, text, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'app_private.schedule_share_events(public.schedule_shares)', 'execute')
    and not has_function_privilege('authenticated', 'app_private.purge_expired_schedule_data(date, text)', 'execute')
    and not has_function_privilege('authenticated', 'app_private.count_expired_schedule_data(date)', 'execute') as internal_fns_closed,
  (select relrowsecurity from pg_class where oid = to_regclass('public.pro_unlock_requests'))    as pro_requests_rls,
  not has_table_privilege('anon', 'public.pro_unlock_requests', 'select')
    and not has_table_privilege('authenticated', 'public.pro_unlock_requests', 'select')
    and not has_table_privilege('authenticated', 'public.pro_unlock_requests', 'insert')
    and not has_table_privilege('authenticated', 'public.pro_unlock_requests', 'update')
    and not has_table_privilege('authenticated', 'public.pro_unlock_requests', 'delete')        as pro_requests_direct_closed,
  'request:' || (case when has_function_privilege('anon', 'public.request_pro_unlock(uuid)', 'execute') then '1' else '0' end)
             || (case when has_function_privilege('authenticated', 'public.request_pro_unlock(uuid)', 'execute') then '1' else '0' end)
             || '00 status:'
             || (case when has_function_privilege('anon', 'public.get_pro_unlock_request(uuid)', 'execute') then '1' else '0' end)
             || (case when has_function_privilege('authenticated', 'public.get_pro_unlock_request(uuid)', 'execute') then '1' else '0' end)
             || '00'                                                                               as pro_fns_acl;
