-- 047 の適用前確認(読み取りのみ。何も変更しない)
-- 期待値(1行): t|t|t|t|f|f|t|running(043 の緊急停止中に適用する場合は t|t|t|t|f|f|t|stopped)
--   repaired      … 041 の修復済み(tournament_ids あり・event_scope の CHECK が (1, 2, 3)・既定値 3)
--   notes         … 043 適用済み(notes_allowed・メモの保存の関数あり)
--   share_events  … schedule_share_events が 041 の修復の定義(大会を含む。selected_dates を含まない)
--   create_exists … 既存の発行の関数あり
--   cols_047      … 047 の列がない(未適用)
--   func_047      … 047 の発行の関数がない(未適用)
--   scope_ok      … 既存のリンクの event_scope は 1・2・3 のどれか
--   fn_defs       … 置き換える3関数(schedule_share_events・get_shared_schedule・save_shared_availability)と、047 が実行権限を参照する既存の発行・一覧の関数の
--                   本体の MD5(pg_proc.prosrc)・所有者(postgres)・SECURITY DEFINER と search_path・実行権限が、041 の修復後・043 の定義と一致するか
--                   running = 一致(共有リンク稼働中) / stopped = 一致(043 の緊急停止中) / mismatch:<関数> / acl_mismatch:<関数=権限>
--                   running・stopped 以外のときは適用しない(047 も同じ確認をして、何も変更せずに中断する)
--                   想定の MD5: schedule_share_events af13e382776dabb0ef1f76a2f4f23820 / get_shared_schedule c956c6ed3a569192d6749dca9b0d13f2 /
--                               save_shared_availability c4c8f2abb24ddfd090ecd7ea1a9dd1b1 / create_schedule_share 0805d438c18c0784663e897f99533838 /
--                               list_schedule_shares 9b62e2046a58e338f2c7ef2b08a6ad3c
--                   実行権限(PUBLIC・anon・authenticated・service_role): 稼働中 0000・0110・0110・0010・0010 / 緊急停止中 すべて 0000
with fn(sig, md5, acl_running, acl_stopped) as (values
        ('app_private.schedule_share_events(public.schedule_shares)', 'af13e382776dabb0ef1f76a2f4f23820', '0000', '0000'),
        ('public.get_shared_schedule(text, uuid)', 'c956c6ed3a569192d6749dca9b0d13f2', '0110', '0000'),
        ('public.save_shared_availability(text, uuid, jsonb)', 'c4c8f2abb24ddfd090ecd7ea1a9dd1b1', '0110', '0000'),
        ('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', '0805d438c18c0784663e897f99533838', '0010', '0000'),
        ('public.list_schedule_shares(uuid)', '9b62e2046a58e338f2c7ef2b08a6ad3c', '0010', '0000')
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
           when (select bool_and(acl = acl_stopped) from cur) then 'stopped'
           else 'acl_mismatch:' || (select string_agg(split_part(sig, '(', 1) || '=' || acl, ',' order by sig) from cur where acl not in (acl_running, acl_stopped))
         end as fn_defs
)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids')
    and exists (select 1 from pg_constraint where conrelid = 'public.schedule_shares'::regclass and pg_get_constraintdef(oid) like '%event_scope = ANY (ARRAY[1, 2, 3])%')
    and (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'event_scope') = '3'
    as repaired,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed')
    and to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null as notes,
  position('public.tournaments' in pg_get_functiondef('app_private.schedule_share_events(public.schedule_shares)'::regprocedure)) > 0
    and position('selected_dates' in pg_get_functiondef('app_private.schedule_share_events(public.schedule_shares)'::regprocedure)) = 0 as share_events,
  to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)') is not null as create_exists,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name in ('selected_dates', 'availability_dates')) as cols_047,
  to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null
    or to_regprocedure('public.list_schedule_share_dates(uuid)') is not null as func_047,
  not exists (select 1 from public.schedule_shares where event_scope not in (1, 2, 3)) as scope_ok,
  (select fn_defs from defs) as fn_defs;
