-- 040_practice_sessions.sql 実行後の確認(読み取りのみ。何も変更しない)
-- 040_precheck.sql の結果と比べる。あわせて 040_integrity_snapshot.sql をもう一度実行し、実行前の結果と全列が同じことを確かめる
-- (040 は既存データを変えていないことを、適用の中でも同じ時点の内容で比べて確かめている。違えば適用自体が失敗する)。
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   sessions = precheck の expected_sessions(040 の後に作られた練習があれば、その分だけ多い)
--   unassigned_practice_games = 0、official_in_sessions = 0、cross_team = 0、date_mismatch = 0
--   event_attendance = 0(適用直後。これまでの出欠は移さない)
--   rls_* = true、event_attendance_policies = 5、per_menu_attendance_retired = true
--   share_links_stopped = precheck と同じ(040 で変えない)、share_functions_acl_ok = true(停止中でなければ039と同じ実行権限)
--   internal_functions_closed = true、purge_counts_events = true、share_links_v1 = precheck の share_links_v1
select
  (select count(*) from public.practice_sessions)                                              as sessions,
  (select count(*) from public.games where game_type in ('practice', 'shooting') and practice_session_id is null) as unassigned_practice_games,
  (select count(*) from public.games where game_type <> 'practice' and game_type <> 'shooting' and practice_session_id is not null) as official_in_sessions,
  (select count(*) from public.games g join public.practice_sessions s on s.id = g.practice_session_id where s.team_id <> g.team_id) as cross_team,
  (select count(*) from public.games g join public.practice_sessions s on s.id = g.practice_session_id where s.session_date <> g.game_date) as date_mismatch,
  (select count(*) from public.event_attendance)                                               as event_attendance,
  (select relrowsecurity from pg_class where oid = 'public.practice_sessions'::regclass)       as rls_sessions,
  (select relrowsecurity from pg_class where oid = 'public.event_attendance'::regclass)        as rls_event_attendance,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'event_attendance') as event_attendance_policies,
  (select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'practice_attendance' and policyname like 'per-menu attendance retired%') as per_menu_attendance_retired,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  -- 停止中でなければ: リンク用の3つは anon・authenticated、メンバー用の3つは authenticated だけ。どれも service_role は不可
  (select bool_and((not has_function_privilege('service_role', p.oid, 'execute')
                    and has_function_privilege('anon', p.oid, 'execute') = (p.proname in ('get_shared_schedule', 'save_shared_availability', 'save_shared_attendance'))
                    and has_function_privilege('authenticated', p.oid, 'execute'))
                   or not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('create_schedule_share', 'list_schedule_shares', 'manage_schedule_share',
                                                  'get_shared_schedule', 'save_shared_availability', 'save_shared_attendance')) as share_functions_acl_ok,
  (select not bool_or(has_function_privilege(r, f, 'execute'))
     from unnest(array['anon', 'authenticated', 'service_role']) r,
          unnest(array['app_private.practice_session_for(uuid, date, text, time, time)'::regprocedure,
                       'app_private.backfill_practice_sessions()'::regprocedure,
                       'app_private.event_attendance_validate()'::regprocedure,
                       'app_private.event_belongs_to_team(uuid, text, uuid)'::regprocedure,
                       'app_private.schedule_share_events(public.schedule_shares)'::regprocedure,
                       'app_private.purge_expired_schedule_data(date, text)'::regprocedure]) f) as internal_functions_closed,
  pg_get_functiondef('app_private.purge_expired_schedule_data(date, text)'::regprocedure) like '%event_attendance%' as purge_counts_events,
  (select count(*) from public.schedule_shares where event_scope = 1)                          as share_links_v1,
  exists (select 1 from pg_extension where extname = 'pg_cron')                                as cron_installed;
