-- これまでのスクリメージ・シューティング単位の出欠(practice_attendance)のうち、Tokyo Comets(開発・テスト専用チーム)のダミーを削除する
-- (040のレビュー・承認後に、SQL Editorで実行する。040は練習・公式戦の新しい出欠を使い、これまでの出欠は移行しない)
--
-- 使い方(チームIDはリポジトリに保存しないため、実行時に書き換える):
--   1) 下の 'TEST_TEAM_UUID' を、Tokyo Comets のチームIDに書き換える
--   2) 'dry_run' のまま実行し、結果の target_rows(削除対象の件数)を確認する(何も削除しない)
--   3) 問題がなければ 'dry_run' を 'delete' に書き換えて実行し、deleted_rows = target_rows、remaining_rows = 0 を確認する
--
-- 次の場合は何も削除せずに止まる(エラーになり、トランザクション全体が取り消される):
--   ・チームIDが指定されていない、または Tokyo Comets かつ開発・テスト専用チーム(team_attributes.is_test_team)ではない
--   ・040が正常に適用された状態ではない(未適用・ロールバック中)
--   ・ほかのチームの出欠がある(削除せずに運営者に報告する)
--   ・対象のチームの出欠に、別チーム・公式戦の試合や、別チームの選手を参照する行がある
--   ・削除の前後で、参加可能時間・新しい出欠・試合・スタッツ・シュート記録・選手の件数が変わった
-- 確認から削除までの間の書き込みは、practice_attendance をロックして防ぐ(ほかの書き込みが終わるまで5秒待ち、終わらなければ止まる)。
-- 削除しないもの: player_availability、event_attendance、games、スタッツ(stat_events・shooting_entries)、選手

begin;

set local lock_timeout = '5s';

select set_config('m040.test_team_id', 'TEST_TEAM_UUID', true),   -- ← Tokyo Comets のチームIDに書き換える
       set_config('m040.mode', 'dry_run', true);                  -- ← 確認後に 'delete' に書き換える

create temp table _m040_delete_result (
  team_name text, mode text, target_rows bigint, deleted_rows bigint, remaining_rows bigint,
  availability_rows bigint, event_attendance_rows bigint, games_rows bigint, stat_events_rows bigint
) on commit drop;

do $$
declare
  v_raw text := current_setting('m040.test_team_id');
  v_mode text := current_setting('m040.mode');
  v_team uuid;
  v_name text;
  v_test boolean;
  v_target bigint;
  v_others bigint;
  v_bad bigint;
  v_deleted bigint := 0;
  v_before text;
  v_after text;
begin
  if v_raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'チームIDを指定してください(TEST_TEAM_UUID を Tokyo Comets のチームIDに書き換える)';
  end if;
  if v_mode not in ('dry_run', 'delete') then
    raise exception 'mode は dry_run か delete を指定してください';
  end if;
  v_team := v_raw::uuid;

  -- 040が正常に適用された状態か(未適用・ロールバック中は、古いアプリがこれまでの出欠を使うため実行しない)
  if to_regclass('public.practice_sessions') is null or to_regclass('public.event_attendance') is null
     or not exists (select 1 from pg_trigger where tgname = 'trg_games_practice_session' and tgrelid = 'public.games'::regclass)
     or (select count(*) from pg_policies where schemaname = 'public' and tablename = 'practice_attendance'
                                            and policyname like 'per-menu attendance retired%') <> 2
     or coalesce(pg_get_functiondef(to_regprocedure('public.get_shared_schedule(text, uuid)')) not like '%schedule_share_events%', true) then
    raise exception '040が正常に適用された状態でのみ実行できます(未適用・ロールバック中は実行できません)';
  end if;

  select t.name, coalesce(ta.is_test_team, false) into v_name, v_test
    from public.teams t left join public.team_attributes ta on ta.team_id = t.id where t.id = v_team;
  if v_name is null then
    raise exception '指定したチームIDのチームがありません';
  end if;
  if v_name <> 'Tokyo Comets' or not v_test then
    raise exception '指定したチームは Tokyo Comets の開発・テスト専用チームではありません(チーム名: %、テスト専用: %)', v_name, v_test;
  end if;

  -- 確認から削除までの間に、出欠の書き込みが入らないようにする(この処理の終わりまで)
  lock table public.practice_attendance in share row exclusive mode;

  select count(*) into v_others from public.practice_attendance a where a.team_id <> v_team;
  if v_others > 0 then
    raise exception 'ほかのチームの出欠が % 件あります。削除せずに止めました(運営者に報告してください)', v_others;
  end if;
  select count(*) into v_bad from public.practice_attendance a
   where a.team_id = v_team
     and (not exists (select 1 from public.games g where g.id = a.game_id and g.team_id = v_team and g.game_type in ('practice', 'shooting'))
          or not exists (select 1 from public.players p where p.id = a.player_id and p.team_id = v_team));
  if v_bad > 0 then
    raise exception '別チーム・公式戦の試合や別チームの選手を参照する出欠が % 件あります。削除せずに止めました', v_bad;
  end if;
  select count(*) into v_target from public.practice_attendance a where a.team_id = v_team;

  v_before := (select count(*) from public.player_availability)::text || '/' || (select count(*) from public.event_attendance)
           || '/' || (select count(*) from public.games) || '/' || (select count(*) from public.stat_events)
           || '/' || (select count(*) from public.shooting_entries) || '/' || (select count(*) from public.players);
  if v_mode = 'delete' then
    delete from public.practice_attendance a where a.team_id = v_team;
    get diagnostics v_deleted = row_count;
    if v_deleted <> v_target then
      raise exception '削除件数(%)が対象件数(%)と一致しません。取り消しました', v_deleted, v_target;
    end if;
  end if;
  v_after := (select count(*) from public.player_availability)::text || '/' || (select count(*) from public.event_attendance)
          || '/' || (select count(*) from public.games) || '/' || (select count(*) from public.stat_events)
          || '/' || (select count(*) from public.shooting_entries) || '/' || (select count(*) from public.players);
  if v_after <> v_before then
    raise exception 'ほかのデータの件数が変わったため取り消しました(前: %、後: %)', v_before, v_after;
  end if;

  insert into _m040_delete_result
  select v_name, v_mode, v_target, v_deleted, (select count(*) from public.practice_attendance a where a.team_id = v_team),
         (select count(*) from public.player_availability), (select count(*) from public.event_attendance),
         (select count(*) from public.games), (select count(*) from public.stat_events);
end;
$$;

-- 結果(dry_run: deleted_rows = 0。delete: deleted_rows = target_rows、remaining_rows = 0)
select * from _m040_delete_result;

commit;
