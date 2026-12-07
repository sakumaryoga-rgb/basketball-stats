-- 大会に属さない公式戦の件数の確認(読み取りのみ。何も変更しない。SQL Editorで実行する)
-- 試合の画面の「試合の時刻を編集」(大会に属さない公式戦だけ)を残すかどうかの判断に使う。
-- チームID・試合ID・チーム名などは出力しない(件数と制約の状態だけ)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値(migration 027 の制約が有効な場合):
--   standalone_official_games = 0(大会に属さない公式戦の件数)
--   standalone_official_with_time = 0(そのうち開始・終了時刻のどちらかがある件数)
--   constraint_exists = true、constraint_validated = true(027 の制約 games_official_requires_tournament が既存の行も検証済み)
--   official_games_total: 公式戦の総数(参考)
select
  (select count(*) from public.games where game_type = 'official' and tournament_id is null)                              as standalone_official_games,
  (select count(*) from public.games where game_type = 'official' and tournament_id is null
                                       and (start_time is not null or end_time is not null))                                 as standalone_official_with_time,
  exists (select 1 from pg_constraint where conrelid = 'public.games'::regclass and conname = 'games_official_requires_tournament') as constraint_exists,
  coalesce((select convalidated from pg_constraint where conrelid = 'public.games'::regclass and conname = 'games_official_requires_tournament'), false) as constraint_validated,
  (select count(*) from public.games where game_type = 'official')                                                         as official_games_total;
