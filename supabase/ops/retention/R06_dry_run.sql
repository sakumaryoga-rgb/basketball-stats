-- [R06] dry_run(読み取りのみ。データを削除しない・実行記録も残さない)
-- app_private.purge_expired_schedule_data(041 の定義。R04 の purge_src_md5 で同じ定義であることを確認してから使う)の
-- 4つの DELETE 文と同じ条件で、削除される行をテーブルごとに数える。関数そのものは呼ばない(呼ぶと実際に削除されるため)。
-- 期待値:
--   *_rows は R05 の件数と一致する(availability = expired_availability、legacy + event = expired_attendance、shares = expired_shares)
--   protected_* は「削除対象の行が参照している予定・試合・選手の行」の件数で、これらは削除されない(出欠・参加できる日時の行だけが消える)
--   purge_targets_only_schedule_tables = true(関数の DELETE 先が4つのテーブルだけ)
-- 停止条件: R05 と件数が一致しない / purge_targets_only_schedule_tables = false
with p as (
  select (now() at time zone 'Asia/Tokyo')::date as today
), v as (
  select app_private.schedule_retention_cutoff(p.today) as cutoff,
         ((p.today - 30)::timestamp at time zone 'Asia/Tokyo') as share_before
    from p
)
select
  v.cutoff,
  (select count(*) from public.practice_attendance pa join public.games g on g.id = pa.game_id where g.game_date < v.cutoff) as legacy_attendance_rows,
  (select count(*) from public.event_attendance ea
    where (ea.session_id is not null and exists (select 1 from public.practice_sessions s where s.id = ea.session_id and s.session_date < v.cutoff))
       or (ea.game_id is not null and exists (select 1 from public.games g where g.id = ea.game_id and g.game_date < v.cutoff))
       or (ea.tournament_id is not null and exists (select 1 from public.tournaments t where t.id = ea.tournament_id and t.game_date < v.cutoff))) as event_attendance_rows,
  (select count(*) from public.event_attendance ea
    where ea.note is not null
      and ((ea.session_id is not null and exists (select 1 from public.practice_sessions s where s.id = ea.session_id and s.session_date < v.cutoff))
        or (ea.tournament_id is not null and exists (select 1 from public.tournaments t where t.id = ea.tournament_id and t.game_date < v.cutoff)))) as notes_in_targets,
  (select count(*) from public.player_availability a where a.date < v.cutoff)                                               as availability_rows,
  (select count(*) from public.schedule_shares s where s.expires_at < v.share_before or s.revoked_at < v.share_before)      as shares_rows,
  (select count(distinct ea.session_id) from public.event_attendance ea join public.practice_sessions s on s.id = ea.session_id where s.session_date < v.cutoff) as protected_practice_sessions,
  (select count(distinct g.id) from public.games g where g.game_date < v.cutoff
      and (exists (select 1 from public.practice_attendance pa where pa.game_id = g.id) or exists (select 1 from public.event_attendance ea where ea.game_id = g.id))) as protected_games,
  (select count(distinct t.id) from public.tournaments t join public.event_attendance ea on ea.tournament_id = t.id where t.game_date < v.cutoff) as protected_tournaments,
  (select array_agg(distinct m[1] order by m[1])
     from regexp_matches(pg_get_functiondef('app_private.purge_expired_schedule_data(date, text)'::regprocedure), 'delete\s+from\s+public\.(\w+)', 'gi') m)
    = array['event_attendance', 'player_availability', 'practice_attendance', 'schedule_shares']                               as purge_targets_only_schedule_tables
from v;
