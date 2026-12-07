-- 043 の RLS・テーブルと関数の権限の確認(読み取りのみ。何も変更しない)。043 の適用後に実行する
-- 表記: <関数>:<PUBLIC><anon><authenticated><service_role>(1 = 実行できる)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値:
--   event_attendance_rls = true、event_attendance_policies = 5、schedule_feature_policy = true(040・041 と同じ。メモも同じ RLS)
--   event_attendance_anon_closed = true(anon はメモを含む出欠を直接読めない)
--   note_column_acl = 'select=1 insert=1 update=1'(authenticated。メモの保存の停止中は insert=0 update=0)
--   share_acl(稼働中): get_shared_schedule:0110 save_shared_attendance:0110 save_shared_attendance_note:0110
--             (緊急停止中: 3つとも 0000)
--   internal_fns_acl: attendance_note_saving_enabled:0000 event_attendance_validate:0000
--   note_status_acl: get_attendance_note_status:0010(authenticated だけ。anon・PUBLIC は実行できない)
--   note_status_definer = true(get_attendance_note_status が SECURITY DEFINER・search_path = '' に固定)
--   delete_guard = 'trigger=1 enabled=1 before_delete=1'(メモの保存の停止中の直接の削除の防止)
--   delete_guard_acl: event_attendance_note_delete_guard:0000、delete_guard_definer = true
--   attendance_delete_acl = 'authenticated=1 anon=0'(出欠の削除の権限は 040 のまま。メモのない行の削除は制限しない)
--   note_switch_closed = true(メモの保存の停止・再開の設定は anon・authenticated から読み書きできない)
--   share_note_definer = true(SECURITY DEFINER・search_path = '' に固定)
--   share_fn_overloads = 'get_shared_schedule=1 save_shared_attendance=1 save_shared_attendance_note=1'(重複定義がない)
with fn(label, sig) as (
  values ('get_shared_schedule', 'public.get_shared_schedule(text, uuid)'),
         ('save_shared_attendance', 'public.save_shared_attendance(text, uuid, uuid, text, text)'),
         ('save_shared_attendance_note', 'public.save_shared_attendance_note(text, uuid, uuid, text)'),
         ('event_attendance_validate', 'app_private.event_attendance_validate()'),
         ('attendance_note_saving_enabled', 'app_private.attendance_note_saving_enabled()'),
         ('get_attendance_note_status', 'public.get_attendance_note_status()'),
         ('event_attendance_note_delete_guard', 'app_private.event_attendance_note_delete_guard()')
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
         prosecdef and proconfig @> array['search_path=""'] as definer_fixed
    from acl
)
select
  (select relrowsecurity from pg_class where oid = 'public.event_attendance'::regclass)          as event_attendance_rls,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'event_attendance') as event_attendance_policies,
  exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'event_attendance'
           and policyname = 'schedule feature required' and permissive = 'RESTRICTIVE')         as schedule_feature_policy,
  not has_table_privilege('anon', 'public.event_attendance', 'select')                           as event_attendance_anon_closed,
  'select=' || (case when has_column_privilege('authenticated', 'public.event_attendance', 'note', 'select') then '1' else '0' end)
    || ' insert=' || (case when has_column_privilege('authenticated', 'public.event_attendance', 'note', 'insert') then '1' else '0' end)
    || ' update=' || (case when has_column_privilege('authenticated', 'public.event_attendance', 'note', 'update') then '1' else '0' end) as note_column_acl,
  (select string_agg(acl_bits, ' ' order by label) from bits where label like '%shared%')       as share_acl,
  (select string_agg(acl_bits, ' ' order by label) from bits where label in ('event_attendance_validate', 'attendance_note_saving_enabled')) as internal_fns_acl,
  not has_table_privilege('anon', 'app_private.attendance_note_switch', 'select, insert, update, delete')
    and not has_table_privilege('authenticated', 'app_private.attendance_note_switch', 'select, insert, update, delete') as note_switch_closed,
  (select acl_bits from bits where label = 'get_attendance_note_status')                       as note_status_acl,
  (select definer_fixed from bits where label = 'save_shared_attendance_note')                  as share_note_definer,
  (select string_agg(proname || '=' || c, ' ' order by proname) from (
     select p.proname, count(*) c from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('get_shared_schedule', 'save_shared_attendance', 'save_shared_attendance_note')
      group by p.proname) x)                                                                      as share_fn_overloads,
  (select definer_fixed from bits where label = 'get_attendance_note_status')                   as note_status_definer,
  (select 'trigger=1 enabled=' || (case when t.tgenabled <> 'D' then '1' else '0' end)
          || ' before_delete=' || (case when (t.tgtype & 2) = 2 and (t.tgtype & 8) = 8 then '1' else '0' end)
     from pg_trigger t where t.tgrelid = 'public.event_attendance'::regclass and t.tgname = 'trg_event_attendance_note_delete_guard') as delete_guard,
  (select acl_bits from bits where label = 'event_attendance_note_delete_guard')               as delete_guard_acl,
  (select definer_fixed from bits where label = 'event_attendance_note_delete_guard')           as delete_guard_definer,
  'authenticated=' || (case when has_table_privilege('authenticated', 'public.event_attendance', 'delete') then '1' else '0' end)
    || ' anon=' || (case when has_table_privilege('anon', 'public.event_attendance', 'delete') then '1' else '0' end) as attendance_delete_acl;
