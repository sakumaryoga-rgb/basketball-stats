-- 既存データの値の確認(読み取りのみ。何も変更しない)。040 を適用する「前」と「後」に1回ずつ実行し、全列が同じことを確かめる。
-- ・各テーブルの全列を JSON にしてから比べる(NULL・文字列の区切りによる誤判定がない)。040 で追加する列(games.practice_session_id、
--   schedule_shares.event_scope・official_game_ids)だけは比べない
-- ・選手別・試合別の集計(ビュー)の結果、チームの所属(team_members)の内容も比べる
-- ・アプリの通常の操作(記録・回答)でも値は変わる。040 自体が既存データを変えていないことは、040 の適用の中で同じ時点の内容を比べて
--   確かめている(違えば適用が失敗する)。この確認SQLで差が出た場合は、適用の前後に記録・回答の操作がなかったかを確かめる
--   (できるだけ利用の少ない時間に、確認 → 適用 → 確認を続けて行う)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
select
  (select count(*) || ':' || md5(coalesce(string_agg((to_jsonb(g) - 'practice_session_id')::text, E'\n' order by g.id), '')) from public.games g) as games,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.teams x) as teams,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.players x) as players,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.tournaments x) as tournaments,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.stat_events x) as stat_events,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.shooting_entries x) as shooting_entries,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.game_lineups x) as game_lineups,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from public.opponent_score_events x) as opponent_score_events,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.player_game_stats x) as player_game_stats,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.player_practice_game_stats x) as player_practice_game_stats,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.player_id, x.date), '')) from public.player_availability x) as player_availability,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.game_id, x.player_id), '')) from public.practice_attendance x) as practice_attendance,
  (select count(*) || ':' || md5(coalesce(string_agg((to_jsonb(x) - 'event_scope' - 'official_game_ids')::text, E'\n' order by x.id), '')) from public.schedule_shares x) as schedule_shares,
  (select count(*) || ':' || md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by to_jsonb(x)::text), '')) from public.team_members x) as team_members,
  (select count(*) from auth.users)                                                            as auth_users;
