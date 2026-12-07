-- 041・042 の RLS・関数の実行権限の確認(読み取りのみ。何も変更しない)。041・042 の適用後に実行する
-- 関数の実行権限は、実際の ACL(pg_proc.proacl。未設定なら既定の ACL)と has_function_privilege から求める(固定値は使わない)。
--   表記: <関数>:<PUBLIC><anon><authenticated><service_role>(1 = 実行できる)/ grantees = ACL に載っているロール(所有者を除く)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値:
--   event_attendance_rls = true、event_attendance_policies = 5、schedule_feature_policy = true(プロ版 = schedule の利用権限。040 と同じ)
--   event_attendance_anon_closed = true、tournaments_policy_unchanged = true(027 の「manage own team tournaments」のまま)
--   share_acl(稼働中): create_schedule_share:0010 get_shared_schedule:0110 save_shared_attendance:0110
--             (緊急停止中: 3つとも 0000)。041 の前と同じであること
--   internal_fns_acl: app_private の内部関数 5つとも 0000
--   pro_requests_rls = true、pro_requests_table_acl = 'anon:0000 authenticated:0000'(select/insert/update/delete。直接読み書きできない)
--   pro_fns_acl = 'get_pro_unlock_request:0010 request_pro_unlock:0010'(authenticated だけ。開放リクエストの受付を停止中は request_pro_unlock:0000)
--   pro_fns_grantees = 'get_pro_unlock_request=authenticated request_pro_unlock=authenticated'(停止中は request_pro_unlock= の後が空)
--   pro_fns_definer = true(SECURITY DEFINER・search_path = '' に固定)
with fn(label, sig) as (
  values ('create_schedule_share', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)'),
         ('get_shared_schedule', 'public.get_shared_schedule(text, uuid)'),
         ('save_shared_attendance', 'public.save_shared_attendance(text, uuid, uuid, text, text)'),
         ('tournament_key', 'app_private.tournament_key(public.tournaments)'),
         ('event_belongs_to_team', 'app_private.event_belongs_to_team(uuid, text, uuid)'),
         ('schedule_share_events', 'app_private.schedule_share_events(public.schedule_shares)'),
         ('purge_expired_schedule_data', 'app_private.purge_expired_schedule_data(date, text)'),
         ('count_expired_schedule_data', 'app_private.count_expired_schedule_data(date)'),
         ('request_pro_unlock', 'public.request_pro_unlock(uuid)'),
         ('get_pro_unlock_request', 'public.get_pro_unlock_request(uuid)')
),
acl as (
  select f.label, p.oid, p.proowner, coalesce(p.proacl, acldefault('f', p.proowner)) as a, p.prosecdef, p.proconfig
    from fn f join pg_proc p on p.oid = to_regprocedure(f.sig)
),
bits as (
  select label,
         label || ':' ||
         (case when exists (select 1 from aclexplode(a) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end) ||
         (case when has_function_privilege('anon', oid, 'execute') then '1' else '0' end) ||
         (case when has_function_privilege('authenticated', oid, 'execute') then '1' else '0' end) ||
         (case when has_function_privilege('service_role', oid, 'execute') then '1' else '0' end) as acl_bits,
         label || '=' || coalesce((select string_agg(case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end, ',' order by case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end)
                                     from aclexplode(a) e where e.privilege_type = 'EXECUTE' and e.grantee <> proowner), '') as grantees,
         prosecdef and proconfig @> array['search_path=""'] as definer_fixed
    from acl
),
tbl as (
  select r, (case when has_table_privilege(r, 'public.pro_unlock_requests', 'select') then '1' else '0' end) ||
            (case when has_table_privilege(r, 'public.pro_unlock_requests', 'insert') then '1' else '0' end) ||
            (case when has_table_privilege(r, 'public.pro_unlock_requests', 'update') then '1' else '0' end) ||
            (case when has_table_privilege(r, 'public.pro_unlock_requests', 'delete') then '1' else '0' end) as b
    from unnest(array['anon', 'authenticated']) r
   where to_regclass('public.pro_unlock_requests') is not null
)
select
  (select relrowsecurity from pg_class where oid = 'public.event_attendance'::regclass)          as event_attendance_rls,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'event_attendance') as event_attendance_policies,
  exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'event_attendance'
           and policyname = 'schedule feature required' and permissive = 'RESTRICTIVE')         as schedule_feature_policy,
  not has_table_privilege('anon', 'public.event_attendance', 'select')                           as event_attendance_anon_closed,
  (select count(*) = 1 from pg_policies where schemaname = 'public' and tablename = 'tournaments'
     and policyname = 'manage own team tournaments')                                              as tournaments_policy_unchanged,
  (select string_agg(acl_bits, ' ' order by label) from bits where label in ('create_schedule_share', 'get_shared_schedule', 'save_shared_attendance')) as share_acl,
  (select string_agg(acl_bits, ' ' order by label) from bits where label in ('tournament_key', 'event_belongs_to_team', 'schedule_share_events', 'purge_expired_schedule_data', 'count_expired_schedule_data')) as internal_fns_acl,
  (select relrowsecurity from pg_class where oid = to_regclass('public.pro_unlock_requests'))    as pro_requests_rls,
  (select string_agg(r || ':' || b, ' ' order by r) from tbl)                                     as pro_requests_table_acl,
  (select string_agg(acl_bits, ' ' order by label) from bits where label in ('request_pro_unlock', 'get_pro_unlock_request')) as pro_fns_acl,
  (select string_agg(grantees, ' ' order by label) from bits where label in ('request_pro_unlock', 'get_pro_unlock_request')) as pro_fns_grantees,
  (select bool_and(definer_fixed) from bits where label in ('request_pro_unlock', 'get_pro_unlock_request')) as pro_fns_definer;
