-- これまでのスクリメージ・シューティング単位の出欠(practice_attendance)のうち、動作確認用のチームの分を削除する
-- (040のレビュー・承認後に、SQL Editorで実行する。040は練習・公式戦の新しい出欠を使い、これまでの出欠は移行しない)
--
-- ・削除するのは、下の team_name で指定した1チームの practice_attendance だけ。参加可能時間(player_availability)・新しい出欠は削除しない
-- ・同じ名前のチームが1つでない場合、ほかのチームの出欠がある場合は、何も削除せずに止まる(ほかのチームの出欠は削除せずに報告する)
-- ・実行前に 040_precheck.sql の attendance_by_team で、出欠がそのチームだけにあることを確かめる

begin;

do $$
declare
  v_name constant text := 'Tokyo Comets';   -- 動作確認用のチームの名前(チームIDはリポジトリに書かないため、名前で指定する)
  v_team uuid;
  v_teams integer;
  v_others bigint;
  v_deleted integer;
begin
  select count(*) into v_teams from public.teams t where t.name = v_name;
  if v_teams <> 1 then
    raise exception '「%」という名前のチームが % 件あります(1件のときだけ実行できます)', v_name, v_teams;
  end if;
  select t.id into v_team from public.teams t where t.name = v_name;
  select count(*) into v_others from public.practice_attendance a where a.team_id <> v_team;
  if v_others > 0 then
    raise exception 'ほかのチームの出欠が % 件あります。削除せずに止めました(運営者に報告してください)', v_others;
  end if;
  delete from public.practice_attendance a where a.team_id = v_team;
  get diagnostics v_deleted = row_count;
  raise notice '「%」のスクリメージ・シューティング単位の出欠を % 件削除しました', v_name, v_deleted;
end;
$$;

-- 確認(期待: 0)
select count(*) as practice_attendance_rows from public.practice_attendance;

commit;
