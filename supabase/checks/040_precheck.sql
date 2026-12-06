-- 040_practice_sessions.sql 実行前の確認(読み取りのみ。何も変更しない)
-- この結果と、040_integrity_snapshot.sql の結果を保存しておく(実行後の確認で比べる)。
-- SQL Editorは最後の文の結果だけを表示するため、1つのSELECTで1行にまとめて返す
--
-- 期待値:
--   has_039 = true、already_040 = false
--   expected_sessions: 040 で作られる練習の数(同じチーム・同じ開催日のスクリメージ・シューティングのまとまりの数)
--   practice_games: 練習にまとめるスクリメージ・シューティングの数 / official_games: 公式戦の数(練習には入れない)
--   multi_location_days: 同じ日の練習で場所が複数ある日の数(練習の場所は空にし、各スクリメージ・シューティングの場所を残す)
--   long_locations: 場所が200文字を超える練習の数(練習の場所にはしない。元の値は残る)
--   attendance_by_team: これまでのスクリメージ・シューティング単位の出欠の、チームごとの件数(新しい出欠へは移さない)
--   test_team_ok: 指定したチームIDが Tokyo Comets かつ開発・テスト専用チーム(team_attributes.is_test_team)か(true であること)
--   attendance_outside_test_team: 指定したチーム以外の出欠の件数(0 であること。0 でなければ削除せずに報告する)
--   attendance_inconsistent: 出欠のチームと、試合・選手のチームが合わない行・公式戦を参照する行の件数(0 であること)
--   attendance_blocking_040: 開発・テスト専用でないチームの出欠の件数と、出欠があるチームの数(0/0 または 0/1 であること。
--                            そうでなければ 040 の適用は自動で止まる)
--   ※ 'TEST_TEAM_UUID' を Tokyo Comets のチームIDに書き換えてから実行する(チームIDはリポジトリに保存しない)。
--     書き換えない場合、test_team_ok・attendance_outside_test_team は null になる
--   share_links_v1: 040 の前に発行した共有リンクの数(出欠・練習予定を含むリンクは、040 の後は予定が表示されない。再発行する)
--   share_links_stopped: 共有リンクを緊急停止中か(040 の適用で変わらないこと)
--   long_transactions = 0
with param as (
  select case when v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v::uuid end as team
    from (select 'TEST_TEAM_UUID'::text as v) x            -- ← Tokyo Comets のチームIDに書き換える
)
select
  to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)') is not null  as has_039,
  to_regclass('public.practice_sessions') is not null                                          as already_040,
  (select count(*) from (select distinct team_id, game_date from public.games where game_type in ('practice', 'shooting')) x) as expected_sessions,
  (select count(*) from public.games where game_type in ('practice', 'shooting'))             as practice_games,
  (select count(*) from public.games where game_type = 'official')                            as official_games,
  (select count(*) from (
     select team_id, game_date from public.games where game_type in ('practice', 'shooting')
      group by team_id, game_date having count(distinct nullif(btrim(location), '')) > 1) x)   as multi_location_days,
  (select count(*) from public.games where game_type in ('practice', 'shooting') and char_length(btrim(location)) > 200) as long_locations,
  (select coalesce(string_agg(t.name || ': ' || c, ', ' order by t.name), 'なし')
     from (select team_id, count(*) as c from public.practice_attendance group by team_id) x join public.teams t on t.id = x.team_id) as attendance_by_team,
  (select exists (select 1 from public.teams t join public.team_attributes ta on ta.team_id = t.id
                   where t.id = param.team and t.name = 'Tokyo Comets' and ta.is_test_team) from param where param.team is not null) as test_team_ok,
  (select count(*) from public.practice_attendance a, param where param.team is not null and a.team_id <> param.team) +
    (select case when team is null then null else 0 end from param)                            as attendance_outside_test_team,
  (select count(*) from public.practice_attendance a
    where not exists (select 1 from public.games g where g.id = a.game_id and g.team_id = a.team_id and g.game_type in ('practice', 'shooting'))
       or not exists (select 1 from public.players p where p.id = a.player_id and p.team_id = a.team_id)) as attendance_inconsistent,
  (select count(*) from public.practice_attendance a
    where not exists (select 1 from public.team_attributes ta where ta.team_id = a.team_id and ta.is_test_team))::text
    || '/' || (select count(distinct team_id) from public.practice_attendance)                as attendance_blocking_040,
  (select count(*) from public.schedule_shares)                                                as share_links_v1,
  (select count(*) from public.schedule_shares where (kinds && array['events', 'attendance']) and revoked_at is null and expires_at > now()) as active_share_links_with_events,
  not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')      as share_links_stopped,
  (select count(*) from pg_stat_activity
    where datname = current_database() and xact_start is not null and now() - xact_start > interval '10 seconds' and pid <> pg_backend_pid()) as long_transactions;
