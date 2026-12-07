-- 保存期間(開催日から1年・日本時間)の確認(読み取りのみ。何も変更しない。削除処理は実行しない)。041 の適用後に実行する
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値:
--   count_includes_tournament = true、purge_includes_tournament = true(大会の出欠も、大会の日程から1年で削除の対象)
--   purge_deletes_only_schedule_data = true(削除するのは出欠・参加可能時間・期限切れの共有リンクだけ。大会・試合・練習・スタッツは削除しない)
--   expired_*: 次に削除処理を実行した場合に削除される件数(今は実行しない)
--   retention_job_count = 0 または null(自動削除のジョブは開始しない)
select
  (select cutoff_date from app_private.count_expired_schedule_data())                          as cutoff_date,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.count_expired_schedule_data(date)')) like '%public.tournaments t on t.id = ea.tournament_id%', false) as count_includes_tournament,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) like '%ea.tournament_id is not null%', false) as purge_includes_tournament,
  (select bool_and(not (d ~* ('delete\s+from\s+public\.' || t)))
     from (select pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) as d) f,
          unnest(array['tournaments', 'games', 'practice_sessions', 'stat_events', 'players', 'teams']) t) as purge_deletes_only_schedule_data,
  (select count(*) from public.event_attendance ea join public.tournaments t on t.id = ea.tournament_id
     where t.game_date < (select cutoff_date from app_private.count_expired_schedule_data()))   as expired_tournament_attendance,
  (select count(*) from public.event_attendance ea join public.practice_sessions s on s.id = ea.session_id
     where s.session_date < (select cutoff_date from app_private.count_expired_schedule_data())) as expired_practice_attendance,
  (select count(*) from public.event_attendance ea join public.games g on g.id = ea.game_id
     where g.game_date < (select cutoff_date from app_private.count_expired_schedule_data()))   as expired_official_attendance,
  (select attendance_rows from app_private.count_expired_schedule_data())                      as expired_attendance_total,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text::int
  end                                                                                          as retention_job_count;
