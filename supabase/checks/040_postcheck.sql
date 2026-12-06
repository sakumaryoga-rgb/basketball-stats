-- 040_practice_sessions.sql 実行後の確認(読み取りのみ。何も変更しない)
-- 040_precheck.sql の結果と比べる。あわせて 040_integrity_snapshot.sql をもう一度実行し、実行前の結果と全列が同じことを確かめる。
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   sessions = precheck の expected_sessions(040 の後に作られた練習があれば、その分だけ多い)
--   unassigned_practice_games = 0(すべてのスクリメージ・シューティングが練習に入っている)
--   official_in_sessions = 0、cross_team = 0、date_mismatch = 0
--   session_attendance = precheck の attendance_unanimous
--   rls_sessions = true、rls_session_attendance = true、policies_session_attendance = 5
--   share_functions_ok = true(実行権限は039と同じ)、internal_functions_closed = true
--   purge_counts_sessions = true、cron_installed は適用前と同じ(040 では変えない)
select
  (select count(*) from public.practice_sessions)                                              as sessions,
  (select count(*) from public.games where game_type in ('practice', 'shooting') and practice_session_id is null) as unassigned_practice_games,
  (select count(*) from public.games where game_type = 'official' and practice_session_id is not null) as official_in_sessions,
  (select count(*) from public.games g join public.practice_sessions s on s.id = g.practice_session_id where s.team_id <> g.team_id) as cross_team,
  (select count(*) from public.games g join public.practice_sessions s on s.id = g.practice_session_id where s.session_date <> g.game_date) as date_mismatch,
  (select count(*) from public.practice_session_attendance)                                    as session_attendance,
  (select relrowsecurity from pg_class where oid = 'public.practice_sessions'::regclass)       as rls_sessions,
  (select relrowsecurity from pg_class where oid = 'public.practice_session_attendance'::regclass) as rls_session_attendance,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'practice_session_attendance') as policies_session_attendance,
  (select bool_and(case when p.proname in ('get_shared_schedule', 'save_shared_availability', 'save_shared_attendance')
                        then has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')
                        else not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute') end
                   and not has_function_privilege('service_role', p.oid, 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                                  'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance')) as share_functions_ok,
  (select not bool_or(has_function_privilege(r, f, 'execute'))
     from unnest(array['anon', 'authenticated', 'service_role']) r,
          unnest(array['app_private.practice_session_for(uuid, date, text, time, time)'::regprocedure,
                       'app_private.backfill_practice_sessions()'::regprocedure,
                       'app_private.backfill_practice_session_attendance()'::regprocedure,
                       'app_private.schedule_share_sessions(public.schedule_shares)'::regprocedure,
                       'app_private.purge_expired_schedule_data(date, text)'::regprocedure]) f) as internal_functions_closed,
  pg_get_functiondef('app_private.purge_expired_schedule_data(date, text)'::regprocedure) like '%practice_session_attendance%' as purge_counts_sessions,
  exists (select 1 from pg_extension where extname = 'pg_cron')                                as cron_installed;
