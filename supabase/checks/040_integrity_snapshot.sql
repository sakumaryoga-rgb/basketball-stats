-- Migration 040 の前後で、既存の記録が変わっていないことを確かめるための値(読み取りのみ。何も変更しない)
-- 040 を適用する「前」と「後」に1回ずつ実行し、2つの結果の各列がすべて同じであることを確かめる。
-- (040 は games に practice_session_id の列を足して値を設定するだけで、ほかの列・ほかの記録は変更しない。
--  そのため games の値は practice_session_id を除いて比べる。040 の前は practice_session_id の列が無いため、列名を明示している)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
select
  (select count(*) from public.games)                                                         as games,
  (select count(*) from public.games where game_type = 'official')                            as official_games,
  (select count(*) from public.games where game_type = 'practice')                            as scrimmages,
  (select count(*) from public.games where game_type = 'shooting')                            as shootings,
  (select md5(coalesce(string_agg(concat_ws('|', id, team_id, tournament_id, opponent_name, game_date, location, status,
                                            opponent_score, quarter, home_timeouts_remaining, away_timeouts_remaining,
                                            home_fouls, away_fouls, game_type, start_time, end_time, created_at), ',' order by id), '')) from public.games) as games_md5,
  (select count(*) from public.stat_events)                                                   as stat_events,
  (select md5(coalesce(string_agg(s::text, ',' order by s.id), '')) from public.stat_events s) as stat_events_md5,
  (select count(*) from public.shooting_entries)                                              as shooting_entries,
  (select md5(coalesce(string_agg(e::text, ',' order by e.id), '')) from public.shooting_entries e) as shooting_entries_md5,
  (select count(*) from public.game_lineups)                                                  as game_lineups,
  (select md5(coalesce(string_agg(l::text, ',' order by l::text), '')) from public.game_lineups l) as game_lineups_md5,
  (select count(*) from public.opponent_score_events)                                         as opponent_score_events,
  (select md5(coalesce(string_agg(o::text, ',' order by o.id), '')) from public.opponent_score_events o) as opponent_score_events_md5,
  (select count(*) from public.players)                                                       as players,
  (select count(*) from public.players where guest_game_id is not null)                       as guest_players,
  (select md5(coalesce(string_agg(p::text, ',' order by p.id), '')) from public.players p)    as players_md5,
  (select count(*) from public.practice_attendance)                                           as attendance_rows,
  (select md5(coalesce(string_agg(a::text, ',' order by a.game_id, a.player_id), '')) from public.practice_attendance a) as attendance_md5,
  (select count(*) from public.player_availability)                                           as availability_rows,
  (select count(*) from public.schedule_shares)                                               as share_links,
  (select count(*) from public.teams)                                                         as teams,
  (select count(*) from public.team_members)                                                  as team_members,
  (select count(*) from auth.users)                                                           as auth_users;
