-- 039_schedule_share.sql 実行前の確認(読み取りのみ。何も変更しない)

-- 1. 前提(036・037・038)がそろっていて、039のオブジェクトがまだ無いこと
--    期待: has_036・has_037・has_038 = true、share_table = false、share_functions = 0
select to_regclass('public.player_availability') is not null                                as has_036,
       to_regprocedure('app_private.team_feature_active(uuid, text)') is not null           as has_037,
       to_regprocedure('app_private.purge_expired_schedule_data(date, text)') is not null    as has_038,
       to_regclass('public.schedule_shares') is not null                                     as share_table,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                                       'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance')) as share_functions;

-- 2. トークンの作成・ハッシュに使う関数があること(期待: どちらも true。既存のチーム共有URLと同じもの)
select to_regprocedure('extensions.gen_random_bytes(integer)') is not null as has_gen_random_bytes,
       to_regprocedure('extensions.digest(text, text)') is not null        as has_digest;

-- 3. 既存のRLSポリシーの数(039は変更しない。実行後の確認で同じ値になること)
select tablename, count(*) as policies from pg_policies
 where schemaname = 'public' and tablename in ('player_availability', 'practice_attendance', 'games', 'players', 'team_members')
 group by tablename order by tablename;

-- 4. 実行中の長いトランザクションがないこと(期待: 0行)
select pid, state, now() - xact_start as running_for, left(query, 80) as query
  from pg_stat_activity
 where datname = current_database() and xact_start is not null and now() - xact_start > interval '10 seconds' and pid <> pg_backend_pid();
