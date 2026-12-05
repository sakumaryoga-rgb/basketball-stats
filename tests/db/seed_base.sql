-- 036適用前から本番にある既存データの見本(036・037の適用とロールバックで変更・削除されないことの確認用。postgresで投入)
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000b2');
insert into teams(id, name) values ('aaaaaaaa-0000-0000-0000-000000000000', 'TEAM A'), ('bbbbbbbb-0000-0000-0000-000000000000', 'TEAM B');
insert into team_members(team_id, user_id) values
 ('aaaaaaaa-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000a1'),
 ('bbbbbbbb-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000b2');
insert into tournaments(id, team_id, name, game_date, location) values ('aaaaaaaa-1111-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000', '大会A', '2026-11-01', '総合体育館');
insert into games(id, team_id, game_type, tournament_id, opponent_name, status, game_date, location) values
 ('aaaaaaaa-0000-0000-0000-00000000000f', 'aaaaaaaa-0000-0000-0000-000000000000', 'official', 'aaaaaaaa-1111-0000-0000-000000000000', '公式戦', 'final', '2026-11-01', '総合体育館'),
 ('aaaaaaaa-0000-0000-0000-00000000000e', 'aaaaaaaa-0000-0000-0000-000000000000', 'practice', null, '記録ありの練習', 'final', '2026-11-05', null),
 ('aaaaaaaa-0000-0000-0000-00000000000d', 'aaaaaaaa-0000-0000-0000-000000000000', 'shooting', null, '記録ありのシューティング', 'scheduled', '2026-11-06', null),
 ('aaaaaaaa-0000-0000-0000-00000000000c', 'aaaaaaaa-0000-0000-0000-000000000000', 'practice', null, '予定だけの練習', 'scheduled', '2026-12-20', null),
 ('bbbbbbbb-0000-0000-0000-00000000000e', 'bbbbbbbb-0000-0000-0000-000000000000', 'shooting', null, '予定だけのシューティング', 'scheduled', '2026-12-21', null);
insert into players(id, team_id, name, number, position) values
 ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000000', 'A選手', 4, 'PG'),
 ('aaaaaaaa-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000000', 'A選手2', 5, 'C'),
 ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000000', 'B選手', 7, 'SF');
insert into stat_events(game_id, player_id, stat_key, quarter) values
 ('aaaaaaaa-0000-0000-0000-00000000000f', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'fg2_make', 1),
 ('aaaaaaaa-0000-0000-0000-00000000000f', 'aaaaaaaa-0000-0000-0000-0000000000a2', 'dreb', 2),
 ('aaaaaaaa-0000-0000-0000-00000000000e', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'fg3_miss', 1);
insert into shooting_entries(game_id, player_id, zone, attempts, makes) values
 ('aaaaaaaa-0000-0000-0000-00000000000d', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'paint', 10, 6);
insert into opponent_score_events(game_id, stat_key, quarter) values ('aaaaaaaa-0000-0000-0000-00000000000f', 'fg3_make', 1);
insert into page_views(user_id, team_id, path) values ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000000', '/games');
