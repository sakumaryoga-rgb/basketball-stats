-- 047 のデータ整合性確認(読み取りのみ)。適用の前と後で実行し、結果が同じであることを確かめる(047 は既存の行を変更しない)。
-- 件数・ハッシュだけを返す(トークンのハッシュ・チーム・個人の情報は出力しない)
select
  (select count(*) from public.schedule_shares) as shares,
  (select count(*) from public.schedule_shares where revoked_at is null and expires_at > now()) as active_shares,
  (select string_agg(event_scope || ':' || n, ',' order by event_scope) from (select event_scope, count(*) n from public.schedule_shares group by 1) x) as by_scope,
  (select md5(coalesce(string_agg(id::text || kinds::text || start_date || end_date || coalesce(event_ids::text, '') || coalesce(official_game_ids::text, '')
                         || coalesce(tournament_ids::text, '') || event_scope || notes_allowed || coalesce(revoked_at::text, '') || expires_at, '|' order by id), ''))
     from public.schedule_shares) as shares_md5,
  (select md5(coalesce(string_agg(s.id::text || ':' || e.kind || ':' || e.id, ',' order by s.id, e.kind, e.id), ''))
     from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e) as share_events_md5,
  (select count(*) from public.player_availability) as availability_rows,
  (select count(*) from public.event_attendance) as attendance_rows;
