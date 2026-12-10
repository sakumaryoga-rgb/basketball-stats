-- 047 のデータ整合性確認(読み取りのみ。何も変更しない)。適用の直前と直後(切り戻しの前後も同じ)に実行し、結果が同じであることを確かめる。
-- 047 は既存の行を変更しない。件数と比較用のハッシュ(MD5)だけを返す。トークンのハッシュ・チーム・選手・回答の生データは出力しない。
--
--   shares / active_shares / by_scope … 共有リンクの件数・有効なリンクの件数・event_scope ごとの件数
--   shares_md5        … 既存の共有リンクの比較用ハッシュ。047 の適用前からある列だけを使う:
--                       id・team_id・token_hash・kinds・start_date・end_date・event_ids・official_game_ids・tournament_ids・title・deadline・
--                       expires_at・revoked_at・created_at・event_scope・notes_allowed(メモの公開設定)
--                       (利用のたびに変わる last_used_at・calls_on・calls_today は含めない)
--   share_events_md5  … 各リンクから見える予定(リンク・種類・予定の ID)のハッシュ。047 の適用前のリンクの範囲が変わらないこと
--   availability_rows / availability_md5 … 参加可能時間の件数・全列のハッシュ(team_id・player_id・date・hour_mask・updated_at)
--   attendance_rows / attendance_md5     … 出欠回答の件数・全列のハッシュ(team_id・event_kind・event_id・session_id・game_id・player_id・response・
--                                          schedule_key・tournament_id・note・updated_at)
--
-- 注意: 本番では利用者が回答・閲覧を続けるため、直前と直後の間に回答があると availability / attendance・active_shares の値は変わる。
--       違いがあった場合は、*_changed_after(適用の開始時刻以降に更新された行の件数)で、利用者の操作によるものかを確かめる。
--       その場合は、適用の開始時刻を下の started_at に入れて、直前・直後の両方で実行する(既定は 1時間前)。
with params as (select now() - interval '1 hour' as started_at)
select
  (select count(*) from public.schedule_shares) as shares,
  (select count(*) from public.schedule_shares where revoked_at is null and expires_at > now()) as active_shares,
  (select string_agg(event_scope || ':' || n, ',' order by event_scope) from (select event_scope, count(*) n from public.schedule_shares group by 1) x) as by_scope,
  (select md5(coalesce(string_agg(concat_ws('#', id, team_id, token_hash, kinds, start_date, end_date, coalesce(event_ids::text, '-'), coalesce(official_game_ids::text, '-'),
                                            coalesce(tournament_ids::text, '-'), coalesce(title, '-'), coalesce(deadline::text, '-'), expires_at, coalesce(revoked_at::text, '-'),
                                            created_at, event_scope, notes_allowed), '|' order by id), ''))
     from public.schedule_shares) as shares_md5,
  (select md5(coalesce(string_agg(s.id::text || ':' || e.kind || ':' || e.id, ',' order by s.id, e.kind, e.id), ''))
     from public.schedule_shares s cross join lateral app_private.schedule_share_events(s) e) as share_events_md5,
  (select count(*) from public.player_availability) as availability_rows,
  (select md5(coalesce(string_agg(concat_ws('#', team_id, player_id, date, hour_mask, updated_at), '|' order by team_id, player_id, date), ''))
     from public.player_availability) as availability_md5,
  (select count(*) from public.event_attendance) as attendance_rows,
  (select md5(coalesce(string_agg(concat_ws('#', team_id, event_kind, event_id, coalesce(session_id::text, '-'), coalesce(game_id::text, '-'), player_id, response,
                                            coalesce(schedule_key, '-'), coalesce(tournament_id::text, '-'), coalesce(note, '-'), updated_at), '|'
                                  order by team_id, event_kind, event_id, player_id), ''))
     from public.event_attendance) as attendance_md5,
  (select count(*) from public.player_availability, params where updated_at >= params.started_at) as availability_changed_after,
  (select count(*) from public.event_attendance, params where updated_at >= params.started_at) as attendance_changed_after;
