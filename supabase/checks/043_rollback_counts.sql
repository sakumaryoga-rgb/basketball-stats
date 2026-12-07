-- 043 の完全な切り戻し(043_attendance_notes_rollback.sql)で失われるデータの件数(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--   notes: 削除されるメモの件数(0 でなければ、切り戻しSQLは承認の値なしでは中断する)
--   note_only_rows: 行ごと削除される「回答がなく、メモだけ」の行の件数
--   notes_by_kind: 種類ごとのメモの件数、teams_with_notes: メモのあるチームの数(チームIDは表示しない)
select
  (select count(*) from public.event_attendance where note is not null)                           as notes,
  (select count(*) from public.event_attendance where note is not null and response is null)      as note_only_rows,
  (select coalesce(string_agg(event_kind || ':' || c, ' ' order by event_kind), '') from (
     select event_kind, count(*) c from public.event_attendance where note is not null group by event_kind) x) as notes_by_kind,
  (select count(distinct team_id) from public.event_attendance where note is not null)            as teams_with_notes;
