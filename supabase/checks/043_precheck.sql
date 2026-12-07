-- 043_attendance_notes.sql 実行前の確認(読み取りのみ。何も変更しない)
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   has_041 = true、already_043 = false、note_switch_exists = false
--   attendance_*: 出欠の件数(種類ごと。043 で変わらないこと)、attendance_md5: 出欠の全列のハッシュ(043 の直後も同じであること)
--   shares_by_scope: 共有リンクの数(範囲ごと。043 で変わらないこと)
--   share_links_stopped: 緊急停止中か(043 で変えない。停止中なら 043 の新しい関数にも実行権限を付けない)
--   long_transactions = 0
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'tournament_id') as has_041,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_attendance' and column_name = 'note') as already_043,
  to_regclass('app_private.attendance_note_switch') is not null
    or to_regprocedure('public.get_attendance_note_status()') is not null                        as note_switch_exists,
  (select count(*) from public.event_attendance where event_kind = 'practice')                     as attendance_practice,
  (select count(*) from public.event_attendance where event_kind = 'official')                     as attendance_official,
  (select count(*) from public.event_attendance where event_kind = 'tournament')                   as attendance_tournament,
  (select count(*) from public.event_attendance where response is null)                            as attendance_without_response,
  (select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), ''))
     from (select team_id, event_kind, event_id, player_id, response, schedule_key, updated_at from public.event_attendance) x) as attendance_md5,
  (select string_agg(event_scope || ':' || c, ' ' order by event_scope) from (select event_scope, count(*) c from public.schedule_shares group by event_scope) x) as shares_by_scope,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  (select count(*) from pg_stat_activity where state <> 'idle' and xact_start < now() - interval '1 minute' and pid <> pg_backend_pid()) as long_transactions;
