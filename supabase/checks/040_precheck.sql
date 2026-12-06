-- 040_practice_sessions.sql 実行前の確認(読み取りのみ。何も変更しない)
-- この結果と、040_integrity_snapshot.sql の結果を保存しておく(実行後の確認で比べる)。
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   has_039 = true、already_040 = false
--   expected_sessions: 040 で作られる練習の数(同じチーム・同じ開催日のスクリメージ・シューティングのまとまりの数)
--   practice_games: 練習にまとめられるスクリメージ・シューティングの数(公式戦は含めない)
--   attendance_unanimous: 練習単位の出欠になる数(同じ練習で、選手の回答がすべて同じもの)
--   attendance_conflicts: 回答が分かれているため練習単位にしない数(元の回答は残す)
--   multi_location_days: 同じ日の練習で場所が複数入力されている日の数(練習の場所は空にし、各スクリメージ・シューティングの場所を残す)
--   long_transactions = 0
select
  to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)') is not null  as has_039,
  to_regclass('public.practice_sessions') is not null                                          as already_040,
  (select count(*) from (select distinct team_id, game_date from public.games where game_type in ('practice', 'shooting')) x) as expected_sessions,
  (select count(*) from public.games where game_type in ('practice', 'shooting'))             as practice_games,
  (select count(*) from (
     select g.team_id, g.game_date, a.player_id from public.practice_attendance a join public.games g on g.id = a.game_id
      where a.response is not null group by g.team_id, g.game_date, a.player_id having count(distinct a.response) = 1) x) as attendance_unanimous,
  (select count(*) from (
     select g.team_id, g.game_date, a.player_id from public.practice_attendance a join public.games g on g.id = a.game_id
      where a.response is not null group by g.team_id, g.game_date, a.player_id having count(distinct a.response) > 1) x) as attendance_conflicts,
  (select count(*) from (
     select team_id, game_date from public.games where game_type in ('practice', 'shooting')
      group by team_id, game_date having count(distinct nullif(btrim(location), '')) > 1) x)   as multi_location_days,
  (select count(*) from pg_stat_activity
    where datname = current_database() and xact_start is not null and now() - xact_start > interval '10 seconds' and pid <> pg_backend_pid()) as long_transactions;
