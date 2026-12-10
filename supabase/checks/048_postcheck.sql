-- 048 の適用後確認(読み取りのみ。何も変更しない)
-- 期待値(1行): t|t|t|t|t|t|t|t|running(停止中に適用した場合は stopped)
--   undecided_col   … player_availability.undecided(boolean・NOT NULL・既定値 false)
--   undecided_check … CHECK(未定は hour_mask = null のときだけ)が検証済み
--   trigger         … 時間帯を保存すると未定を外すトリガー(BEFORE INSERT OR UPDATE・有効)
--   display_type    … schedule_shares.display_type(null・block・calendar のみ)
--   no_undecided    … 適用直後は未定の行がない(既存の値から未定を推測していない)
--   no_display_type … 適用直後は表示形式を持つリンクがない(既存のリンクは null = 従来どおり)
--   policies        … player_availability の RLS(有効・ポリシー5件)が変わっていない
--   definer         … 置き換え・追加した関数がすべて所有者 postgres・SECURITY DEFINER・search_path=''
--   acl             … running = 稼働中の実行権限(get_shared_schedule・save_shared_availability = anon・authenticated / create_schedule_share_typed = authenticated のみ)
--                     stopped = 047 の発行の停止中(create_schedule_share_typed に実行権限がない) / それ以外は mismatch:<権限>
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'player_availability' and column_name = 'undecided'
            and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false') as undecided_col,
  exists (select 1 from pg_constraint where conrelid = 'public.player_availability'::regclass and conname = 'player_availability_undecided_check' and convalidated) as undecided_check,
  exists (select 1 from pg_trigger where tgrelid = 'public.player_availability'::regclass and tgname = 'trg_player_availability_clear_undecided' and tgenabled = 'O') as trigger,
  exists (select 1 from pg_constraint where conrelid = 'public.schedule_shares'::regclass and conname = 'schedule_shares_display_type_check') as display_type,
  not exists (select 1 from public.player_availability where undecided) as no_undecided,
  not exists (select 1 from public.schedule_shares where display_type is not null) as no_display_type,
  (select relrowsecurity from pg_class where oid = 'public.player_availability'::regclass)
    and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'player_availability') = 5 as policies,
  (select bool_and(pg_get_userbyid(p.proowner) = 'postgres' and p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false))
     from pg_proc p where p.oid in ('public.get_shared_schedule(text, uuid)'::regprocedure, 'public.save_shared_availability(text, uuid, jsonb)'::regprocedure,
                                    'public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)'::regprocedure)) as definer,
  (select case
            when acl = '0110|0110|0010' then 'running'
            when acl like '%|0000' then 'stopped'
            else 'mismatch:' || acl
          end
     from (select string_agg(
                    case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
                    || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
                    || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
                    || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end, '|' order by o.n) as acl
             from (values (1, 'public.get_shared_schedule(text, uuid)'), (2, 'public.save_shared_availability(text, uuid, jsonb)'),
                          (3, 'public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)')) o(n, sig)
             join pg_proc p on p.oid = to_regprocedure(o.sig)) x) as acl;
