-- [R07] データ整合性のスナップショット(読み取りのみ)。dry_run(R06)の前と後に実行し、結果を控えて比べる
-- 期待値: dry_run の前後で、すべての列が完全に一致する(dry_run は何も変更しない)。
--         自動削除の実行後(R09・R11)に比べる場合は、*_md5 / *_rows の「削除対象外」の列(teams〜shooting_entries)が一致し、
--         削除対象の4テーブルの件数だけが、実行記録の削除件数の分だけ減っていること
-- 削除対象外: チーム・メンバー・選手・試合・大会・練習予定・スタッツ・シュート記録・出場記録・失点記録・有料機能の設定
select
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t.id), '')) from public.teams t)               as teams,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t::text), '')) from public.team_members t)      as team_members,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t.id), '')) from public.players t)             as players,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t.id), '')) from public.games t)               as games,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t.id), '')) from public.tournaments t)         as tournaments,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t.id), '')) from public.practice_sessions t)   as practice_sessions,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t::text), '')) from public.stat_events t)      as stat_events,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t::text), '')) from public.shooting_entries t) as shooting_entries,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t::text), '')) from public.game_lineups t)     as game_lineups,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t::text), '')) from public.opponent_score_events t) as opponent_score_events,
  (select count(*) || ':' || md5(coalesce(string_agg(t::text, '' order by t::text), '')) from public.team_feature_grants t)   as team_feature_grants,
  (select count(*) from public.player_availability)  as availability_rows,
  (select count(*) from public.event_attendance)     as event_attendance_rows,
  (select count(*) from public.practice_attendance)  as practice_attendance_rows,
  (select count(*) from public.schedule_shares)      as schedule_shares_rows,
  (select count(*) from public.schedule_retention_runs) as retention_runs;
