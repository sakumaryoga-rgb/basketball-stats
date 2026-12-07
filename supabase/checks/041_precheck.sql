-- 041_tournament_schedule_attendance.sql 実行前の確認(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   has_040 = true、already_041 = false
--   tournaments: 大会の数(041 で変わらないこと)
--   attendance_practice / attendance_official: 練習・公式戦の出欠の件数(041 で変わらないこと)
--   attendance_other_kinds = 0
--   shares_by_scope: 共有リンクの数(範囲ごと。041 で変わらないこと)、share_links_stopped: 緊急停止中か(041 で変えない)
--   long_transactions = 0
select
  to_regclass('public.event_attendance') is not null                                              as has_040,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'start_time') as already_041,
  (select count(*) from public.tournaments)                                                        as tournaments,
  (select count(*) from public.event_attendance where event_kind = 'practice')                     as attendance_practice,
  (select count(*) from public.event_attendance where event_kind = 'official')                     as attendance_official,
  (select count(*) from public.event_attendance where event_kind not in ('practice', 'official'))  as attendance_other_kinds,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, name, created_at, game_date, location, period_system from public.tournaments) x) as tournaments_md5,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), ''))
     from (select team_id, event_kind, event_id, player_id, response, schedule_key, updated_at from public.event_attendance) x) as attendance_md5,
  (select string_agg(event_scope || ':' || c, ' ' order by event_scope) from (select event_scope, count(*) c from public.schedule_shares group by event_scope) x) as shares_by_scope,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  (select count(*) from pg_stat_activity where state <> 'idle' and xact_start < now() - interval '1 minute' and pid <> pg_backend_pid()) as long_transactions;
