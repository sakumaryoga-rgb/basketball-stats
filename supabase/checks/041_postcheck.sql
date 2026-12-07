-- 041_tournament_schedule_attendance.sql 実行後の確認(読み取りのみ。何も変更しない)
-- 041_precheck.sql の結果と比べる。SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   tournament_time_columns = 2、time_order_constraint = true
--   tournaments・tournaments_md5 = precheck と同じ(既存の大会の値は変わらない。追加した時刻はすべて null)
--   tournaments_with_time = 0(適用直後)
--   attendance_practice・attendance_official・attendance_md5 = precheck と同じ(既存の出欠は変わらない)
--   attendance_tournament = 0(適用直後)
--   kind_constraint_ok = true、tournament_fk_cascade = true
--   event_attendance_policies = 5(040 と同じ。変更しない)
--   tournament_key_closed = true(一般ユーザーは実行できない)
--   shares_by_scope = precheck と同じ(既存の共有リンクの範囲は変わらない。041 以降の発行は 3)、share_scope_default = 3、
--   share_links_stopped = precheck と同じ、share_tournament_column = true
--   適用直後に新しいデータがないこと: tournaments_with_time = 0、attendance_tournament = 0、shares_scope3 = 0、shares_with_tournaments = 0
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name in ('start_time', 'end_time')) as tournament_time_columns,
  exists (select 1 from pg_constraint where conname = 'tournaments_time_order' and conrelid = 'public.tournaments'::regclass) as time_order_constraint,
  (select count(*) from public.tournaments)                                                        as tournaments,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, name, created_at, game_date, location, period_system from public.tournaments) x) as tournaments_md5,
  (select count(*) from public.tournaments where start_time is not null or end_time is not null)   as tournaments_with_time,
  (select count(*) from public.event_attendance where event_kind = 'practice')                     as attendance_practice,
  (select count(*) from public.event_attendance where event_kind = 'official')                     as attendance_official,
  (select count(*) from public.event_attendance where event_kind = 'tournament')                   as attendance_tournament,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), ''))
     from (select team_id, event_kind, event_id, player_id, response, schedule_key, updated_at from public.event_attendance) x) as attendance_md5,
  exists (select 1 from pg_constraint where conname = 'event_attendance_event_kind_check'
           and pg_get_constraintdef(oid) ilike '%tournament%')                                     as kind_constraint_ok,
  exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
           where c.conrelid = 'public.event_attendance'::regclass and c.contype = 'f' and a.attname = 'tournament_id'
             and c.confdeltype = 'c')                                                              as tournament_fk_cascade,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'event_attendance') as event_attendance_policies,
  not has_function_privilege('authenticated', 'app_private.tournament_key(public.tournaments)', 'execute') as tournament_key_closed,
  (select string_agg(event_scope || ':' || c, ' ' order by event_scope) from (select event_scope, count(*) c from public.schedule_shares group by event_scope) x) as shares_by_scope,
  (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'event_scope') as share_scope_default,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids') as share_tournament_column,
  (select count(*) from public.schedule_shares where event_scope = 3)                          as shares_scope3,
  (select count(*) from public.schedule_shares where tournament_ids is not null)               as shares_with_tournaments;
