-- 047 の適用前確認(読み取りのみ。何も変更しない)
-- 期待値(1行): t|t|t|t|f|f|t
--   repaired      … 041 の修復済み(tournament_ids あり・event_scope の CHECK が (1, 2, 3)・既定値 3)
--   notes         … 043 適用済み(notes_allowed・メモの保存の関数あり)
--   share_events  … schedule_share_events が 041 の修復の定義(大会を含む。selected_dates を含まない)
--   create_exists … 既存の発行の関数あり
--   cols_047      … 047 の列がない(未適用)
--   func_047      … 047 の発行の関数がない(未適用)
--   scope_ok      … 既存のリンクの event_scope は 1・2・3 のどれか
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'tournament_ids')
    and exists (select 1 from pg_constraint where conrelid = 'public.schedule_shares'::regclass and pg_get_constraintdef(oid) like '%event_scope = ANY (ARRAY[1, 2, 3])%')
    and (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'event_scope') = '3'
    as repaired,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name = 'notes_allowed')
    and to_regprocedure('public.save_shared_attendance_note(text, uuid, uuid, text)') is not null as notes,
  position('public.tournaments' in pg_get_functiondef('app_private.schedule_share_events(public.schedule_shares)'::regprocedure)) > 0
    and position('selected_dates' in pg_get_functiondef('app_private.schedule_share_events(public.schedule_shares)'::regprocedure)) = 0 as share_events,
  to_regprocedure('public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)') is not null as create_exists,
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_shares' and column_name in ('selected_dates', 'availability_dates')) as cols_047,
  to_regprocedure('public.create_schedule_share_dates(uuid, date[], date[], uuid[], text, date)') is not null as func_047,
  not exists (select 1 from public.schedule_shares where event_scope not in (1, 2, 3)) as scope_ok;
