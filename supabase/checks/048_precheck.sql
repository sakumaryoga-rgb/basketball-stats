-- 048 の適用前確認(読み取りのみ。何も変更しない)
-- 期待値(1行): t|f|f|f|f|running(047 の発行の停止中・043 の緊急停止中に適用する場合は stopped)
--   applied_047      … 047 適用済み(availability_dates の列・047 の発行の関数あり)
--   undecided_col    … player_availability.undecided がない(048 未適用)
--   display_type_col … schedule_shares.display_type がない(048 未適用)
--   typed            … create_schedule_share_typed がない(048 未適用)
--   trigger          … 未定のトリガーがない(048 未適用)
--   fn_defs          … 置き換える関数(get_shared_schedule・save_shared_availability)と、048 が実行権限を参照する 047 の発行の関数の
--                      本体の MD5(pg_proc.prosrc)・所有者(postgres)・SECURITY DEFINER と search_path・実行権限が 047 の定義と一致するか
--                      running = 一致(稼働中) / stopped = 一致(緊急停止中を含む) / mismatch:<関数> / acl_mismatch:<関数=権限>
--                      running・stopped 以外のときは適用しない(048 も同じ確認をして、何も変更せずに中断する)
--                      想定の MD5: get_shared_schedule 2e5a7508b0d4affe5836ce37764720f7 / save_shared_availability e460af0a6ae57c03476c3e0515029362 /
--                                  create_schedule_share_dates 37a892c33b285097b868d3ad478dfadf
--                      実行権限(PUBLIC・anon・authenticated・service_role): 稼働中 0110・0110・0010 / 停止中 0000(停止している関数)
with fn(sig, md5, acl_running) as (values
        ('public.get_shared_schedule(text, uuid)', '2e5a7508b0d4affe5836ce37764720f7', '0110'),
        ('public.save_shared_availability(text, uuid, jsonb)', 'e460af0a6ae57c03476c3e0515029362', '0110'),
        ('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)', '37a892c33b285097b868d3ad478dfadf', '0010')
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
           when (select bool_and(acl in (acl_running, '0000')) from cur) then 'stopped'
           else 'acl_mismatch:' || (select string_agg(split_part(sig, '(', 1) || '=' || acl, ',' order by sig) from cur where acl not in (acl_running, '0000'))
         end as fn_defs
)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'availability_dates')
    and to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null as applied_047,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'player_availability' and column_name = 'undecided') as undecided_col,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'display_type') as display_type_col,
  to_regprocedure('public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)') is not null as typed,
  exists (select 1 from pg_trigger where tgname = 'trg_player_availability_clear_undecided') as trigger,
  (select fn_defs from defs) as fn_defs;
