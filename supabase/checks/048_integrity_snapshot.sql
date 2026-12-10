-- 048 のデータ整合性確認(読み取りのみ。何も変更しない)。適用の直前と直後(切り戻しの前後も同じ)に実行し、結果が同じであることを確かめる。
-- 048 は既存の行を変更しない(列を加えるだけ)。件数と比較用のハッシュ(MD5)だけを返す。チーム・選手・回答の生データは出力しない。
-- 048 の適用前でも実行できるように、048 で加える列は使わない(未定の件数は 048 の適用後だけ別に確かめる: 下の2つ目の SELECT)。
--
--   availability_rows        … 参加可能時間の行数
--   availability_by_state    … 状態ごとの件数(available = 1〜 / unavailable = 0 / null = 未回答(048 の適用後は未定を含む))
--   availability_md5         … 048 の適用前からある全列(team_id・player_id・date・hour_mask・updated_at)のハッシュ
--   shares / shares_md5      … 共有リンクの件数と、048 の適用前からある範囲の列(id・kinds・start_date・end_date・event_ids・official_game_ids・
--                              tournament_ids・selected_dates・availability_dates・event_scope・expires_at・revoked_at)のハッシュ(共有範囲が変わらないこと)
--
-- 注意: 本番では利用者が回答を続けるため、直前と直後の間に回答があると値が変わる。違いがあった場合は availability_changed_after
--       (適用の開始時刻以降に更新された行の件数)で、利用者の操作によるものかを確かめる(started_at に適用の開始時刻を入れる。既定は 1時間前)。
with params as (select now() - interval '1 hour' as started_at)
select
  (select count(*) from public.player_availability) as availability_rows,
  (select concat_ws(',', 'available:' || count(*) filter (where hour_mask > 0), 'unavailable:' || count(*) filter (where hour_mask = 0),
                    'null:' || count(*) filter (where hour_mask is null))
     from public.player_availability) as availability_by_state,
  (select md5(coalesce(string_agg(concat_ws('#', team_id, player_id, date, coalesce(hour_mask::text, '-'), updated_at), '|' order by team_id, player_id, date), ''))
     from public.player_availability) as availability_md5,
  (select count(*) from public.schedule_shares) as shares,
  (select md5(coalesce(string_agg(concat_ws('#', id, kinds, start_date, end_date, coalesce(event_ids::text, '-'), coalesce(official_game_ids::text, '-'),
                                            coalesce(tournament_ids::text, '-'), coalesce(selected_dates::text, '-'), coalesce(availability_dates::text, '-'),
                                            event_scope, expires_at, coalesce(revoked_at::text, '-')), '|' order by id), ''))
     from public.schedule_shares) as shares_md5,
  (select count(*) from public.player_availability, params where updated_at >= params.started_at) as availability_changed_after;

-- 048 の適用後だけ実行する(適用前は列がないためエラーになる。その場合は無視してよい)。
--   undecided_rows    … 未定の行数(適用直後は 0)
--   undecided_invalid … 未定なのに hour_mask が null でない行(CHECK により常に 0)
--   display_types     … 表示形式ごとのリンクの件数(適用直後は null のみ)
-- select (select count(*) from public.player_availability where undecided) as undecided_rows,
--        (select count(*) from public.player_availability where undecided and hour_mask is not null) as undecided_invalid,
--        (select string_agg(coalesce(display_type, 'null') || ':' || n, ',' order by display_type nulls first)
--           from (select display_type, count(*) n from public.schedule_shares group by 1) x) as display_types;
