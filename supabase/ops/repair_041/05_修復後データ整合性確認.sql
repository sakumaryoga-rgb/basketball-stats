-- 生成: tests/db/repair_041/gen_repair_041.py(手で編集しない。Migration 036〜046 の原本は変更しない)
-- 本番DBへの接続・実行は、ChatGPT のレビューと運営者の承認の後に、運営者が Supabase の SQL Editor で行う(Claude Code は実行しない)。
-- 05 修復後のデータの整合性(読み取りのみ。何も変更しない)
-- 比べ方: 修復の直前に 02 を実行して結果を控え、修復の直後に 05 を実行する。05 の最初の22列(teams 〜 auth_users)と shares_rows・attendance_by_kind が
--   02 と同じであること(schedule_shares は修復で追加する列 tournament_ids を除いて比べる。修復の前は列がないため、除いても結果は同じ)。
-- ・共有リンクは通常の利用(発行・閲覧・回答)でも変わる。02 と 05 の間に共有リンクの発行・利用があった場合は、shares_rows で修復前からある行が
--   1行ずつ同じであることを確かめる(行ごとの「IDの先頭8文字:event_scope:notes_allowed:全列のハッシュ(閲覧の回数・最終利用日時の列を除く)」。トークンは表示しない)
-- ・修復SQLは、この比較を修復のトランザクションの中でも行い、1つでも違えば中断する(何も変更されない)
-- 修復後だけの追加の列(期待値): shares_tids_scope_lt3 = 0(event_scope 1・2 のリンクに大会が付いていない)、shares_tids_total = 修復後に大会を選んで発行したリンクの数
select
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.teams x) y) as teams,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.players x) y) as players,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.tournaments x) y) as tournaments,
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
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.event_attendance x) y) as event_attendance,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) - 'tournament_ids' as j from public.schedule_shares x) y) as schedule_shares,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_members x) y) as team_members,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_feature_grants x) y) as team_feature_grants,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_subscriptions x) y) as team_subscriptions,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.team_attributes x) y) as team_attributes,
  (select count(*) || ':' || md5(coalesce(string_agg(j::text, E'\n' order by j::text), '')) from (select to_jsonb(x) as j from public.paid_features x) y) as paid_features,
  (select count(*) from auth.users) as auth_users,
  (select coalesce(string_agg(left(s.id::text, 8) || ':' || s.event_scope || ':' || s.notes_allowed || ':' || left(md5((to_jsonb(s) - 'tournament_ids' - 'calls_today' - 'calls_on' - 'last_used_at')::text), 12), ' ' order by s.created_at, s.id), '')
     from public.schedule_shares s) as shares_rows,
  (select coalesce(string_agg(event_kind || '=' || n || '/' || nn, ' ' order by event_kind), '') from (select event_kind, count(*) n, count(note) nn from public.event_attendance group by 1) x) as attendance_by_kind,
  (select count(*) from public.schedule_shares where event_scope < 3 and tournament_ids is not null) as shares_tids_scope_lt3,
  (select count(*) from public.schedule_shares where tournament_ids is not null) as shares_tids_total;
