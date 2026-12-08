-- 既存データの整合性確認(読み取りのみ。何も変更しない)。041・042 の適用前と適用直後、切り戻しの前後に同じSQLを実行し、全列が同じことを確かめる
-- ・各テーブルの「件数:全列のハッシュ値」を返す。行は全列を JSON(to_jsonb)にしてから比べる(NULL・区切り文字による誤判定がない)。
--   行の並びは JSON の文字列順(主キーの有無によらず同じ順になる)
-- ・041 で追加する列だけを、to_jsonb から外して比べる: tournaments.start_time / end_time、event_attendance.tournament_id、
--   schedule_shares.tournament_ids(適用前は存在しないため、外しても結果は同じ)。そのほかの列はすべて比べる
-- ・選手別・試合別の集計(ビュー player_game_stats・player_practice_game_stats)の結果、所属(team_members)、auth.users の件数も比べる
-- ・アプリの通常の操作(記録・回答・共有リンクの利用)でも値は変わる。確認 → 適用 → 確認を続けて行い、差が出た場合は
--   その間に操作がなかったかを確かめる。適用直後に新しいデータがないことは 041_postcheck.sql・042_postcheck.sql で確認する
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
select
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.teams x) y) as teams,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.players x) y) as players,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) - array['start_time', 'end_time']::text[] as j from public.tournaments x) y) as tournaments,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.games x) y) as games,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.practice_sessions x) y) as practice_sessions,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.stat_events x) y) as stat_events,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.shooting_entries x) y) as shooting_entries,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.game_lineups x) y) as game_lineups,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.opponent_score_events x) y) as opponent_score_events,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.player_game_stats x) y) as player_game_stats,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.player_practice_game_stats x) y) as player_practice_game_stats,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.player_availability x) y) as player_availability,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.practice_attendance x) y) as practice_attendance,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) - array['tournament_id']::text[] as j from public.event_attendance x) y) as event_attendance,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) - array['tournament_ids']::text[] as j from public.schedule_shares x) y) as schedule_shares,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_members x) y) as team_members,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_feature_grants x) y) as team_feature_grants,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_subscriptions x) y) as team_subscriptions,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_attributes x) y) as team_attributes,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.paid_features x) y) as paid_features,
  (select count(*) from auth.users) as auth_users;
