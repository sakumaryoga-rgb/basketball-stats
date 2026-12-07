-- 既存データの整合性確認(読み取りのみ。何も変更しない)。041・042 の適用前と適用後に同じSQLを実行し、全列が同じことを確かめる
-- (041・042 は既存の行の値を変えない。041 で追加する列(tournaments.start_time/end_time・event_attendance.tournament_id・
--  schedule_shares.tournament_ids)は比較の対象から外し、既存の列だけを比べる)
-- 適用直後に比べること(適用後にアプリで大会の時刻・出欠・共有リンク・開放リクエストが作られると、その分だけ件数が変わる)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
select
  (select count(*) from public.teams) as teams,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, name, icon_url, created_at from public.teams) x) as teams_md5,
  (select count(*) from public.tournaments) as tournaments,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, name, created_at, game_date, location, period_system from public.tournaments) x) as tournaments_md5,
  (select count(*) from public.games) as games,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.games x) as games_md5,
  (select count(*) from public.practice_sessions) as practice_sessions,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.practice_sessions x) as practice_sessions_md5,
  (select count(*) from public.players) as players,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.players x) as players_md5,
  (select count(*) from public.stat_events) as stat_events,
  (select md5(coalesce(string_agg(x.id::text, ',' order by x.id), '')) from public.stat_events x) as stat_events_ids_md5,
  (select count(*) from public.event_attendance) as event_attendance,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), ''))
     from (select team_id, event_kind, event_id, player_id, response, schedule_key, updated_at from public.event_attendance) x) as event_attendance_md5,
  (select count(*) from public.player_availability) as player_availability,
  (select count(*) from public.schedule_shares) as schedule_shares,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), ''))
     from (select id, team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at, revoked_at from public.schedule_shares) x) as schedule_shares_md5,
  (select count(*) from public.team_members) as team_members,
  (select count(*) from public.team_feature_grants where revoked_at is null) as grants_active,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.team_feature_grants x) as grants_md5,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.team_subscriptions x) as subscriptions_md5,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.team_id), '')) from public.team_attributes x) as team_attributes_md5,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.key), '')) from (select key, is_public, accepting_new, service_enabled, price_jpy from public.paid_features) x) as paid_features_md5;
