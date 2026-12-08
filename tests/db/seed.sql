-- テスト用データ(postgresで投入): チームA(U1所属)・チームB(U2所属)・どこにも所属しないU3
insert into auth.users(id) values
 ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000b2'), ('00000000-0000-0000-0000-0000000000c3');
insert into teams(id, name) values ('aaaaaaaa-0000-0000-0000-000000000000', 'TEAM A'), ('bbbbbbbb-0000-0000-0000-000000000000', 'TEAM B');
insert into team_members(team_id, user_id) values
 ('aaaaaaaa-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000a1'),
 ('bbbbbbbb-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000b2');
insert into tournaments(id, team_id, name) values ('aaaaaaaa-1111-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000', '大会A');
insert into games(id, team_id, game_type, tournament_id, opponent_name) values
 ('aaaaaaaa-0000-0000-0000-00000000000f', 'aaaaaaaa-0000-0000-0000-000000000000', 'official', 'aaaaaaaa-1111-0000-0000-000000000000', '公式戦'),
 ('aaaaaaaa-0000-0000-0000-00000000000e', 'aaaaaaaa-0000-0000-0000-000000000000', 'practice', null, '練習A'),
 ('aaaaaaaa-0000-0000-0000-00000000000d', 'aaaaaaaa-0000-0000-0000-000000000000', 'shooting', null, 'シューティングA'),
 ('bbbbbbbb-0000-0000-0000-00000000000e', 'bbbbbbbb-0000-0000-0000-000000000000', 'practice', null, '練習B');
insert into players(id, team_id, name, guest_game_id) values
 ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000000', 'A選手', null),
 ('aaaaaaaa-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000000', 'A選手2', null),
 ('aaaaaaaa-0000-0000-0000-0000000000a9', 'aaaaaaaa-0000-0000-0000-000000000000', 'Aゲスト', 'aaaaaaaa-0000-0000-0000-00000000000f'),
 ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000000', 'B選手', null);
-- 別チームのデータ(B)をあらかじめ入れておく
insert into player_availability(team_id, player_id, date, hour_mask) values ('bbbbbbbb-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-0000000000b1', '2026-12-10', 255);
insert into practice_attendance(team_id, game_id, player_id, response) values ('bbbbbbbb-0000-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-00000000000e', 'bbbbbbbb-0000-0000-0000-0000000000b1', 'yes');

-- テスト補助: SQLを実行して「OK(行数)」または SQLSTATE を返す(呼び出したロールの権限で実行される)
create schema rls_test;
grant usage on schema rls_test to anon, authenticated;
create or replace function rls_test.try(q text) returns text language plpgsql as $$
declare n bigint;
begin
  execute q;
  get diagnostics n = row_count;
  return 'OK(' || n || ')';
exception when others then
  return sqlstate || ' ' || left(sqlerrm, 60);
end;
$$;
create or replace function rls_test.val(q text) returns text language plpgsql as $$
declare r text;
begin
  execute q into r;
  return coalesce(r, 'null');
exception when others then
  return sqlstate || ' ' || left(sqlerrm, 60);
end;
$$;
grant execute on all functions in schema rls_test to anon, authenticated;
