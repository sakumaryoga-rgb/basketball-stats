-- 生成: tests/db/repair_041/gen_repair_041.py(手で編集しない。Migration 036〜046 の原本は変更しない)
-- 本番DBへの接続・実行は、ChatGPT のレビューと運営者の承認の後に、運営者が Supabase の SQL Editor で行う(Claude Code は実行しない)。
-- 06 関数のハッシュ・権限の確認(読み取りのみ。何も変更しない)。修復の前後に実行する
-- 1行目〜11行目: 関数ごとの MD5(pg_proc.prosrc)・ラベル・所有者・SECURITY DEFINER・search_path・実行権限(PUBLIC・anon・authenticated・service_role)
--   label_before = 修復の前に期待するラベル、label_after = 修復の後に期待するラベル
--   ラベルと MD5(Migration の原本から算出):
--     tk    repaired=96af4d42e78f9d8e1cbcfd2c02547ce4 / 041=80ae68472a698a5f0cb9c57dbc1931d6 / unicode_stripped=7bf5590487fecab5cde0dcea02aa4146
--     val   repaired=1eff237071576e0f757d5ceeae8d01a6 / 043=221bc44147f083fbbdbc2c5c49e973ef / unicode_stripped=a312df8ce58a21e99a97e7b97b7ae8fa / 041=f7659473cb4f688ddead7fb6c3a38864 / 040=5302cbf4c5cab0c97bb85991b42d4271
--     sse   041=af13e382776dabb0ef1f76a2f4f23820 / 040=efffedb48b8d54cdbd0abd07137536f7
--     css   041=0805d438c18c0784663e897f99533838 / 040=82d745b7429c5d99eb4a0ec6dbc3407f
--     ssa   041=cf59b3a5ac23d6c641f988827a628a2f / 040=dd1ecb1c423b85b760d2905f7d36631d
--     gss   043=c956c6ed3a569192d6749dca9b0d13f2 / 041=1fea09de2c27ce9f2ea81cc4da7f239f / 040=bf9a86385434c2a2b931efc2e30ae87d
--     ssan  043=4413d0aed5824f234a19af79b8559bf2
--     cnt   041=4592af2d13dbb07633692ddd716acde9 / 040=8c9254e799563baab0fc6a9d992fe60d
--     purge 041=c41ff7b1db1168b982ab1d99f031000b / 040=08511b198829076dc709ec3c2c44c57d
--     ebt   041=636dac86ab427ff9ad8312419c0bf6a2 / 040=58cf2c7fbc4efbb2a40338f9f5c6cbeb
--     psk   040=a28e3075c1c98329b90d0770798f2da1 / unicode_stripped=2a259ed27dc2f2939a1d679bf4db0963
--   acl の期待値(稼働中): tk・val・sse・cnt・purge・ebt・psk = 0000、css = 0010、ssa・gss・ssan = 0110(緊急停止中は css・ssa・gss・ssan も 0000)
-- 最後の行(fingerprints): 関数の所有者・権限・属性 / テーブルの権限・RLS / 列の権限 / RLS のポリシー / トリガーのハッシュ。
--   修復の前後で同じであること(関数本体と、修復で追加する列 tournament_ids を除く)
with fn(o, k, sig, label_before, label_after) as (values
  (1, 'tk', 'app_private.tournament_key(public.tournaments)', 'unicode_stripped', 'repaired'),
  (2, 'val', 'app_private.event_attendance_validate()', 'unicode_stripped', 'repaired'),
  (3, 'sse', 'app_private.schedule_share_events(public.schedule_shares)', '040', '041'),
  (4, 'css', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', '040', '041'),
  (5, 'ssa', 'public.save_shared_attendance(text, uuid, uuid, text, text)', '040', '041'),
  (6, 'gss', 'public.get_shared_schedule(text, uuid)', '043', '043'),
  (7, 'ssan', 'public.save_shared_attendance_note(text, uuid, uuid, text)', '043', '043'),
  (8, 'cnt', 'app_private.count_expired_schedule_data(date)', '041', '041'),
  (9, 'purge', 'app_private.purge_expired_schedule_data(date, text)', '041', '041'),
  (10, 'ebt', 'app_private.event_belongs_to_team(uuid, text, uuid)', '041', '041'),
  (11, 'psk', 'app_private.practice_session_key(public.practice_sessions)', '040 か unicode_stripped', '040')
)
select f.o, f.k, f.sig, md5(p.prosrc) as md5,
       case f.k when 'tk' then (case md5(p.prosrc) when '96af4d42e78f9d8e1cbcfd2c02547ce4' then 'repaired' when '80ae68472a698a5f0cb9c57dbc1931d6' then '041' when '7bf5590487fecab5cde0dcea02aa4146' then 'unicode_stripped' else 'unknown' end) when 'val' then (case md5(p.prosrc) when '1eff237071576e0f757d5ceeae8d01a6' then 'repaired' when '221bc44147f083fbbdbc2c5c49e973ef' then '043' when 'a312df8ce58a21e99a97e7b97b7ae8fa' then 'unicode_stripped' when 'f7659473cb4f688ddead7fb6c3a38864' then '041' when '5302cbf4c5cab0c97bb85991b42d4271' then '040' else 'unknown' end) when 'sse' then (case md5(p.prosrc) when 'af13e382776dabb0ef1f76a2f4f23820' then '041' when 'efffedb48b8d54cdbd0abd07137536f7' then '040' else 'unknown' end) when 'css' then (case md5(p.prosrc) when '0805d438c18c0784663e897f99533838' then '041' when '82d745b7429c5d99eb4a0ec6dbc3407f' then '040' else 'unknown' end) when 'ssa' then (case md5(p.prosrc) when 'cf59b3a5ac23d6c641f988827a628a2f' then '041' when 'dd1ecb1c423b85b760d2905f7d36631d' then '040' else 'unknown' end) when 'gss' then (case md5(p.prosrc) when 'c956c6ed3a569192d6749dca9b0d13f2' then '043' when '1fea09de2c27ce9f2ea81cc4da7f239f' then '041' when 'bf9a86385434c2a2b931efc2e30ae87d' then '040' else 'unknown' end) when 'ssan' then (case md5(p.prosrc) when '4413d0aed5824f234a19af79b8559bf2' then '043' else 'unknown' end) when 'cnt' then (case md5(p.prosrc) when '4592af2d13dbb07633692ddd716acde9' then '041' when '8c9254e799563baab0fc6a9d992fe60d' then '040' else 'unknown' end) when 'purge' then (case md5(p.prosrc) when 'c41ff7b1db1168b982ab1d99f031000b' then '041' when '08511b198829076dc709ec3c2c44c57d' then '040' else 'unknown' end) when 'ebt' then (case md5(p.prosrc) when '636dac86ab427ff9ad8312419c0bf6a2' then '041' when '58cf2c7fbc4efbb2a40338f9f5c6cbeb' then '040' else 'unknown' end) when 'psk' then (case md5(p.prosrc) when 'a28e3075c1c98329b90d0770798f2da1' then '040' when '2a259ed27dc2f2939a1d679bf4db0963' then 'unicode_stripped' else 'unknown' end) end as label,
       f.label_before, f.label_after,
       pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer,
       coalesce(p.proconfig @> array['search_path=""'], false) as search_path_fixed,
       case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e where e.grantee = 0 and e.privilege_type = 'EXECUTE') then '1' else '0' end
       || case when has_function_privilege('anon', p.oid, 'execute') then '1' else '0' end
       || case when has_function_privilege('authenticated', p.oid, 'execute') then '1' else '0' end
       || case when has_function_privilege('service_role', p.oid, 'execute') then '1' else '0' end as acl
  from fn f left join pg_proc p on p.oid = to_regprocedure(f.sig)
union all
select 99, 'fingerprints', 'fn_props / rel / col_acl / policies / triggers',
       (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s|%s', p.oid::regprocedure, pg_get_userbyid(p.proowner),
            coalesce(p.proacl::text, '(default)'), p.prosecdef, coalesce(p.proconfig::text, ''), p.provolatile, p.prorettype::regtype, p.prokind),
            E'\n' order by p.oid::regprocedure::text), ''))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private')) || ' / ' || (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner),
            coalesce(c.relacl::text, '(default)'), c.relrowsecurity, c.relforcerowsecurity), E'\n' order by c.oid::regclass::text), ''))
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'v', 'm', 'p', 'S')) || ' / ' || (select md5(coalesce(string_agg(format('%s|%s|%s', a.attrelid::regclass, a.attname, a.attacl::text), E'\n'
            order by a.attrelid::regclass::text, a.attname), ''))
     from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and a.attnum > 0 and not a.attisdropped and a.attacl is not null
      and not (a.attrelid = 'public.schedule_shares'::regclass and a.attname = 'tournament_ids')) || ' / ' || (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s|%s|%s', schemaname, tablename, policyname, permissive, roles::text, cmd,
            coalesce(qual, '') || '|' || coalesce(with_check, '')), E'\n' order by schemaname, tablename, policyname), ''))
     from pg_policies where schemaname in ('public', 'app_private')) || ' / ' || (select md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', t.tgrelid::regclass, t.tgname, t.tgfoid::regprocedure, t.tgenabled, t.tgtype),
            E'\n' order by t.tgrelid::regclass::text, t.tgname), ''))
     from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'app_private') and not t.tgisinternal),
       null, null, null, null, null, null, null
 order by 1;
