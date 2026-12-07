-- 保存期間(開催日から1年・日本時間)の確認(読み取りのみ。何も変更しない。削除処理は実行しない)。043 の適用後に実行する
-- メモは event_attendance の列のため、出欠の行と一緒に既存の削除処理(041 の purge_expired_schedule_data)の対象になる(043 で削除処理は変えない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
-- 期待値:
--   purge_deletes_event_attendance_rows = true(出欠の行ごと削除する = メモも削除される。列だけ残すことはない)
--   purge_unchanged_by_043 = true(削除処理に note の条件を加えていない。回答のないメモだけの行も、開催日で削除の対象になる)
--   expired_notes: 次に削除処理を実行した場合に削除されるメモの件数(今は実行しない)
--   retention_job_count = 0 または null(自動削除のジョブは開始しない)
select
  (select cutoff_date from app_private.count_expired_schedule_data())                          as cutoff_date,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) ~* 'delete\s+from\s+public\.event_attendance\s+ea', false) as purge_deletes_event_attendance_rows,
  coalesce(pg_get_functiondef(to_regprocedure('app_private.purge_expired_schedule_data(date, text)')) not like '%note%', false) as purge_unchanged_by_043,
  (select count(*) from public.event_attendance ea
     left join public.practice_sessions s on s.id = ea.session_id
     left join public.tournaments t on t.id = ea.tournament_id
    where ea.note is not null
      and coalesce(s.session_date, t.game_date) < (select cutoff_date from app_private.count_expired_schedule_data())) as expired_notes,
  (select attendance_rows from app_private.count_expired_schedule_data())                      as expired_attendance_total,
  case when to_regclass('cron.job') is not null then
    (xpath('/row/c/text()', query_to_xml('select count(*) as c from cron.job where jobname = ''purge-expired-schedule-data''', false, true, '')))[1]::text::int
  end                                                                                          as retention_job_count;
