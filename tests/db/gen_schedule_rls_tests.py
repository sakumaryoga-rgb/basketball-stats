# RLSテストSQLを生成する(各テストを指定ユーザーの権限で実行し、OK(行数)またはSQLSTATEを出す)
A='aaaaaaaa-0000-0000-0000-000000000000'; B='bbbbbbbb-0000-0000-0000-000000000000'
PA1='aaaaaaaa-0000-0000-0000-0000000000a1'; PA2='aaaaaaaa-0000-0000-0000-0000000000a2'; PAG='aaaaaaaa-0000-0000-0000-0000000000a9'; PB1='bbbbbbbb-0000-0000-0000-0000000000b1'
GAP='aaaaaaaa-0000-0000-0000-00000000000e'; GAS='aaaaaaaa-0000-0000-0000-00000000000d'; GAO='aaaaaaaa-0000-0000-0000-00000000000f'; GBP='bbbbbbbb-0000-0000-0000-00000000000e'
U={'U1':'00000000-0000-0000-0000-0000000000a1','U2':'00000000-0000-0000-0000-0000000000b2','U3':'00000000-0000-0000-0000-0000000000c3'}
def av(team, player, date, mask): return f"insert into player_availability(team_id, player_id, date, hour_mask) values ('{team}', '{player}', '{date}', {mask})"
def at(team, game, player, resp): return f"insert into practice_attendance(team_id, game_id, player_id, response, schedule_key) values ('{team}', '{game}', '{player}', {resp}, 'k')"
tests = [
 ('anon', [
  ('try', '未認証: 参加可能日時の参照', 'select * from player_availability', '42501'),
  ('try', '未認証: 参加可能日時の登録', av(A, PA1, '2026-12-01', 1), '42501'),
  ('try', '未認証: 出欠の参照', 'select * from practice_attendance', '42501'),
  ('val', '未認証: app_private関数の直接呼び出し', f"select app_private.is_team_regular_player('{B}', '{PB1}')::text", '42501'),
 ]),
 ('U3', [
  ('val', '未所属: 参加可能日時の件数(他チーム分が見えない)', 'select count(*)::text from player_availability', '0'),
  ('val', '未所属: 出欠の件数', 'select count(*)::text from practice_attendance', '0'),
  ('try', '未所属: チームBへの登録', av(B, PB1, '2026-12-02', 1), '42501'),
  ('try', '未所属: チームBの行の更新', f"update player_availability set hour_mask = 0 where team_id = '{B}'", 'OK(0)'),
  ('try', '未所属: チームBの行の削除', f"delete from player_availability where team_id = '{B}'", 'OK(0)'),
  ('val', '未所属: is_team_regular_player(B, B選手)', f"select app_private.is_team_regular_player('{B}', '{PB1}')::text", 'false'),
  ('val', '未所属: is_team_practice_game(B, 練習B)', f"select app_private.is_team_practice_game('{B}', '{GBP}')::text", 'false'),
 ]),
 ('U1', [
  ('try', '所属: 自チーム選手の登録', av(A, PA1, '2026-12-03', 16777215), 'OK(1)'),
  ('val', '所属: 自チームの行の参照(Bは見えない)', 'select count(*)::text from player_availability', '1'),
  ('try', '所属: 同一選手・同一日付の重複登録', av(A, PA1, '2026-12-03', 1), '23505'),
  ('try', '所属: 同一選手・同一日付のupsert', av(A, PA1, '2026-12-03', 3) + ' on conflict (player_id, date) do update set hour_mask = excluded.hour_mask', 'OK(1)'),
  ('try', '所属: 未入力(null)への更新', f"update player_availability set hour_mask = null where player_id = '{PA1}' and date = '2026-12-03'", 'OK(1)'),
  ('try', '所属: hour_mask=16777216(範囲外)', av(A, PA2, '2026-12-03', 16777216), '23514'),
  ('try', '所属: hour_mask=-1(範囲外)', av(A, PA2, '2026-12-03', -1), '23514'),
  ('try', '所属: team=A + 別チームの選手', av(A, PB1, '2026-12-03', 1), '42501'),
  ('try', '所属: team=B + Bの選手', av(B, PB1, '2026-12-04', 1), '42501'),
  ('try', '所属: ゲスト選手の登録', av(A, PAG, '2026-12-03', 1), '42501'),
  ('try', '所属: UPDATEでteam_idをBへ書き換え', f"update player_availability set team_id = '{B}' where player_id = '{PA1}'", '42501'),
  ('try', '所属: UPDATEでplayer_idをゲストへ書き換え', f"update player_availability set player_id = '{PAG}' where player_id = '{PA1}'", '42501'),
  ('try', '所属: UPDATEでplayer_idを別チーム選手へ書き換え', f"update player_availability set player_id = '{PB1}' where player_id = '{PA1}'", '42501'),
  ('val', '所属: チームBの行の参照', f"select count(*)::text from player_availability where team_id = '{B}'", '0'),
  ('try', '所属: チームBの行の更新', f"update player_availability set hour_mask = 0 where team_id = '{B}'", 'OK(0)'),
  ('try', '所属: チームBの行の削除', f"delete from player_availability where team_id = '{B}'", 'OK(0)'),
  ('try', '所属: 出欠(スクリメージ) ○', at(A, GAP, PA1, "'yes'"), 'OK(1)'),
  ('try', '所属: 出欠(シューティング) △', at(A, GAS, PA1, "'maybe'"), 'OK(1)'),
  ('try', '所属: 出欠の重複登録', at(A, GAP, PA1, "'no'"), '23505'),
  ('try', '所属: 出欠を×に変更', f"update practice_attendance set response = 'no' where game_id = '{GAP}' and player_id = '{PA1}'", 'OK(1)'),
  ('try', '所属: 出欠の取り消し(null)', f"update practice_attendance set response = null where game_id = '{GAS}' and player_id = '{PA1}'", 'OK(1)'),
  ('try', '所属: 不正なresponse', at(A, GAP, PA2, "'xx'"), '23514'),
  ('try', '所属: 公式試合への出欠', at(A, GAO, PA1, "'yes'"), '42501'),
  ('try', '所属: 別チームの練習への出欠', at(A, GBP, PA1, "'yes'"), '42501'),
  ('try', '所属: team=Bとして別チームの練習へ出欠', at(B, GBP, PB1, "'yes'"), '42501'),
  ('try', '所属: ゲスト選手の出欠', at(A, GAP, PAG, "'yes'"), '42501'),
  ('try', '所属: UPDATEで出欠を公式試合へ付け替え', f"update practice_attendance set game_id = '{GAO}' where game_id = '{GAP}' and player_id = '{PA1}'", '42501'),
  ('try', '所属: UPDATEで出欠のteam_idをBへ書き換え', f"update practice_attendance set team_id = '{B}' where player_id = '{PA1}'", '42501'),
  ('val', '所属: チームBの出欠の参照', f"select count(*)::text from practice_attendance where team_id = '{B}'", '0'),
  ('val', '所属: is_team_regular_player(A, A選手)', f"select app_private.is_team_regular_player('{A}', '{PA1}')::text", 'true'),
  ('val', '所属: is_team_regular_player(A, Aゲスト)', f"select app_private.is_team_regular_player('{A}', '{PAG}')::text", 'false'),
  ('val', '所属: is_team_regular_player(B, B選手)(他チーム)', f"select app_private.is_team_regular_player('{B}', '{PB1}')::text", 'false'),
  ('val', '所属: is_team_practice_game(B, 練習B)(他チーム)', f"select app_private.is_team_practice_game('{B}', '{GBP}')::text", 'false'),
  ('val', '所属: is_team_practice_game(A, 公式戦)', f"select app_private.is_team_practice_game('{A}', '{GAO}')::text", 'false'),
  ('try', '所属: 練習の終了<開始', f"update games set start_time = '19:00', end_time = '18:00' where id = '{GAP}'", '23514'),
  ('try', '所属: 練習の開始・終了を設定', f"update games set start_time = '19:00', end_time = '21:00' where id = '{GAP}'", 'OK(1)'),
 ]),
 ('U2', [
  ('val', 'チームB: 自チームの行だけ見える', 'select coalesce(string_agg(distinct team_id::text, \',\'), \'none\') from player_availability', B),
 ]),
]
out = ["\\pset format unaligned", "\\pset tuples_only on", "create temp table if not exists results(label text, expected text, actual text);", "grant insert on results to anon, authenticated;"]
for who, items in tests:
    if who == 'anon':
        out.append("set role anon;")
    else:
        out.append("set role authenticated;")
        out.append(f"set request.jwt.claims = '{{\"sub\":\"{U[who]}\",\"role\":\"authenticated\"}}';")
    for kind, label, sql, exp in items:
        fn = 'rls_test.try' if kind == 'try' else 'rls_test.val'
        out.append(f"insert into results values ($l${label}$l$, $e${exp}$e$, {fn}($q${sql}$q$));")
    out.append("reset role; reset request.jwt.claims;")
out.append("select case when actual like expected || '%' then 'PASS' else 'FAIL' end || ' | ' || label || ' | 期待: ' || expected || ' | 結果: ' || actual from results;")
out.append("select 'TOTAL ' || count(*) || ' / FAIL ' || count(*) filter (where actual not like expected || '%') from results;")
print('\n'.join(out))
