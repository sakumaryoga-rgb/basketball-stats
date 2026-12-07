-- 043_attendance_notes.sql 実行後の確認(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値(適用直後):
--   applied_043 = true、notes = 0(適用直後はメモがない)、note_only_rows = 0
--   attendance_*・attendance_md5・shares_by_scope: 043_precheck.sql の結果と同じ(出欠の回答・共有リンクは変わらない)
--   share_links_stopped: 043_precheck.sql と同じ(緊急停止の状態を変えない)
--   share_note_acl: 共有リンクが稼働中なら 'anon=1 authenticated=1'、緊急停止中なら 'anon=0 authenticated=0'
--   notes_stopped = false(メモの保存の停止・再開の設定。適用直後は保存できる状態)
--   invalid_notes = 0
--   shares_notes_allowed = 0(既存の共有リンクはすべてメモに対応しない。043 の後に発行したリンクだけが対応する)(300文字を超える・空白だけ・公式戦のメモがない。制約で保存できない)
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') as applied_043,
  (select count(*) from public.event_attendance where note is not null)                           as notes,
  (select count(*) from public.event_attendance where note is not null and response is null)      as note_only_rows,
  (select count(*) from public.event_attendance where event_kind = 'practice')                     as attendance_practice,
  (select count(*) from public.event_attendance where event_kind = 'official')                     as attendance_official,
  (select count(*) from public.event_attendance where event_kind = 'tournament')                   as attendance_tournament,
  (select count(*) from public.event_attendance where response is null)                            as attendance_without_response,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), ''))
     from (select team_id, event_kind, event_id, player_id, response, schedule_key, updated_at from public.event_attendance) x) as attendance_md5,
  (select string_agg(event_scope || ':' || c, ' ' order by event_scope) from (select event_scope, count(*) c from public.schedule_shares group by event_scope) x) as shares_by_scope,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  'anon=' || (case when has_function_privilege('anon', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute') then '1' else '0' end)
    || ' authenticated=' || (case when has_function_privilege('authenticated', 'public.save_shared_attendance_note(text, uuid, uuid, text)', 'execute') then '1' else '0' end) as share_note_acl,
  coalesce((select not saving_enabled from app_private.attendance_note_switch where id), true) as notes_stopped,
  (select count(*) from public.event_attendance
    where note is not null and (char_length(note) > 300 or btrim(note) = '' or event_kind = 'official'))   as invalid_notes,
  (select count(*) from public.schedule_shares where notes_allowed)                                as shares_notes_allowed;
