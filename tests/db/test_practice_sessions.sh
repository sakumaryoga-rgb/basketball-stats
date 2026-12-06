#!/bin/bash
# migration 040(練習(親)の下にスクリメージ・シューティングをまとめる構造・練習単位の出欠)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   確認: 既存データの移行(同じチーム・同じ開催日だけをまとめる、公式戦は含めない、ID・記録・集計が変わらない、場所・時刻の扱い、
#         出欠の移行(すべて同じ回答だけ・分かれた回答は元のまま・再確認待ちを保つ))、再実行で重複しない、以後の整合性(トリガー)、
#         RLS、スケジュール共有リンク(練習単位・発行済みリンクの互換性)、保存期間、実行権限、ロールバック(データを残す)・完全な削除
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=practice_sessions_test
export PGTZ=Asia/Tokyo
cd "$REPO"
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA"
bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in 036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
schema() { pg_dump -h 127.0.0.1 -p $PGPORT -U postgres -d $DB --schema-only --no-owner | grep -v '^--' | grep -v '^$' | grep -v '^\\\(un\)\?restrict'; }
schema > /tmp/ps_schema_before.sql
fail=0
total=0
check() { total=$((total+1)); if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=$((fail+1)); fi; }
as_user() { $T -c "set role authenticated; set request.jwt.claims = '{\"sub\":\"$1\"}'; $2" 2>&1; }
as_anon() { $T -c "set role anon; set request.jwt.claims = ''; $1" 2>&1; }
err() { grep -o "$1" | head -1; }
st() { python3 -c 'import json,sys; t=sys.stdin.read().strip(); print(json.loads(t).get("status") if t.startswith("{") else t)'; }

A=aaaaaaaa-0000-0000-0000-000000000000; B=bbbbbbbb-0000-0000-0000-000000000000; C=cccccccc-0000-0000-0000-000000000000
UA=00000000-0000-0000-0000-0000000000a1; UB=00000000-0000-0000-0000-0000000000b1; UC=00000000-0000-0000-0000-0000000000c1
P1=aaaaaaaa-0000-0000-0000-0000000000a1; P2=aaaaaaaa-0000-0000-0000-0000000000a2; P3=aaaaaaaa-0000-0000-0000-0000000000a3; P4=aaaaaaaa-0000-0000-0000-0000000000a4
PB=bbbbbbbb-0000-0000-0000-0000000000b1; PC=cccccccc-0000-0000-0000-0000000000c1
G1=00000000-0000-0000-0000-0000000000a1; G2=00000000-0000-0000-0000-0000000000a2; G3=00000000-0000-0000-0000-0000000000a3
G4=00000000-0000-0000-0000-0000000000a4; G5=00000000-0000-0000-0000-0000000000a5; G6=00000000-0000-0000-0000-0000000000a6
GO=00000000-0000-0000-0000-0000000000af; GB=00000000-0000-0000-0000-0000000000b1; GC=00000000-0000-0000-0000-0000000000c1
TOUR=aaaaaaaa-1111-0000-0000-000000000000

# ----- 040適用前のデータ(既存のアプリで作られた状態) -----
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B'), ('$C', 'TEAM C');
insert into auth.users(id) values ('$UA'), ('$UB'), ('$UC');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UB'), ('$C', '$UC');
insert into tournaments(id, team_id, name) values ('$TOUR', '$A', '大会');
insert into players(id, team_id, name, number) values ('$P1', '$A', 'P1', 1), ('$P2', '$A', 'P2', 2), ('$P3', '$A', 'P3', 3), ('$P4', '$A', 'P4', 4), ('$PB', '$B', 'PB', 1), ('$PC', '$C', 'PC', 1);
-- チームA: 1日目(D1)にスクリメージ2つ・シューティング1つ(場所は同じ、前後の空白違い)、2日目(D2)にスクリメージ・シューティング(場所が違う)、
--          3日目(D3)にシューティングだけ(場所・時刻なし)、D1に公式戦。チームB: D1にスクリメージ。チームC(機能利用権限なし): D1にスクリメージ
insert into games(id, team_id, game_type, tournament_id, opponent_name, game_date, location, start_time, end_time, status, opponent_score) values
 ('$G1', '$A', 'practice', null, '紅白戦A', current_date + 1, '体育館X', '10:00', '12:00', 'final', 5),
 ('$G2', '$A', 'practice', null, '紅白戦B', current_date + 1, '体育館X', '13:00', '15:00', 'scheduled', 0),
 ('$G3', '$A', 'shooting', null, null,     current_date + 1, ' 体育館X ', null, null, 'final', 0),
 ('$G4', '$A', 'practice', null, null,     current_date + 2, 'Y体育館', '18:00', '20:00', 'scheduled', 0),
 ('$G5', '$A', 'shooting', null, null,     current_date + 2, 'Z体育館', '19:00', '21:00', 'scheduled', 0),
 ('$G6', '$A', 'shooting', null, null,     current_date + 3, null, null, null, 'scheduled', 0),
 ('$GO', '$A', 'official', '$TOUR', '相手', current_date + 1, '市民体育館', null, null, 'final', 70),
 ('$GB', '$B', 'practice', null, null,     current_date + 1, '体育館X', '10:00', '12:00', 'final', 3),
 ('$GC', '$C', 'practice', null, null,     current_date + 1, null, null, null, 'scheduled', 0);
insert into stat_events(game_id, player_id, stat_key, quarter) values
 ('$G1', '$P1', 'fg2_make', 1), ('$G1', '$P1', 'fg3_make', 2), ('$G1', '$P2', 'dreb', 1), ('$GO', '$P1', 'fg2_make', 1), ('$GB', '$PB', 'fg2_make', 1);
insert into shooting_entries(game_id, player_id, zone, attempts, makes) values ('$G3', '$P1', 'paint', 10, 6), ('$G3', '$P2', 'left_corner_3', 5, 2);
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
-- 出欠: P1 = D1の3つとも参加(一致) / P2 = D1で参加と不参加(分かれている) / P3 = D2で未定(予定変更前の回答=再確認待ち) /
--       P4 = D2で参加(今の内容)と参加(再確認待ち) / チームBのPB = 参加
insert into practice_attendance(team_id, game_id, player_id, response, schedule_key) values
 ('$A', '$G1', '$P1', 'yes', (current_date + 1)::text || '|10:00|12:00|体育館X'),
 ('$A', '$G2', '$P1', 'yes', (current_date + 1)::text || '|13:00|15:00|体育館X'),
 ('$A', '$G3', '$P1', 'yes', (current_date + 1)::text || '|||体育館X'),
 ('$A', '$G1', '$P2', 'yes', (current_date + 1)::text || '|10:00|12:00|体育館X'),
 ('$A', '$G2', '$P2', 'no',  (current_date + 1)::text || '|13:00|15:00|体育館X'),
 ('$A', '$G4', '$P3', 'maybe', 'old-key'),
 ('$A', '$G4', '$P4', 'yes', (current_date + 2)::text || '|18:00|20:00|Y体育館'),
 ('$A', '$G5', '$P4', 'yes', 'old-key'),
 ('$B', '$GB', '$PB', 'yes', (current_date + 1)::text || '|10:00|12:00|体育館X');
SQL
# 発行済みの共有リンク(039で発行。予定の指定はスクリメージのID)
TOK_OLD=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$G1']::uuid[])")
games_md5() { $T -c "select md5(string_agg(concat_ws('|', id, team_id, tournament_id, opponent_name, game_date, location, status, opponent_score, quarter, game_type, start_time, end_time, created_at), ',' order by id)) from games"; }
records_md5() { $T -c "select (select md5(string_agg(s::text, ',' order by s.id)) from stat_events s) || (select md5(string_agg(e::text, ',' order by e.id)) from shooting_entries e) || (select md5(string_agg(p::text, ',' order by p.id)) from players p) || (select md5(string_agg(a::text, ',' order by a.game_id, a.player_id)) from practice_attendance a)"; }
before_games=$(games_md5); before_records=$(records_md5)
before_counts=$($T -c "select (select count(*) from games) || '/' || (select count(*) from stat_events) || '/' || (select count(*) from shooting_entries) || '/' || (select count(*) from practice_attendance)")
before_users=$($T -c "select (select count(*) from auth.users) || '/' || (select count(*) from team_members)")

# ----- 運営者用の確認SQL(040の前) -----
X="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA -F | -v ON_ERROR_STOP=1"
check "確認SQL(040_applied_status): 040の適用前は未適用と表示する" "$($X -f supabase/checks/040_applied_status.sql | cut -d'|' -f1-3)" "f|f|f"
pre=$($X -f supabase/checks/040_precheck.sql)
check "確認SQL(040_precheck): 適用前の値(039あり・040なし・練習5つ・まとめる試合8件・練習単位になる出欠4件(チームBを含む)・分かれた出欠1件・場所が複数の日1日)" "$(echo "$pre" | cut -d'|' -f1-7)" "t|f|5|8|4|1|1"
snap_before=$($X -f supabase/checks/040_integrity_snapshot.sql)

# ----- 040の適用(既存データの移行を含む) -----
$P -f supabase/migrations/040_practice_sessions.sql 2>&1 | grep -v NOTICE
post=$($X -f supabase/checks/040_postcheck.sql)
check "確認SQL(040_postcheck): 練習5つ・未設定0・公式戦0・チーム違い0・日付違い0・練習単位の出欠4件(precheckの数と同じ)・RLS・権限・削除処理" "$post" "5|0|0|0|0|4|t|t|5|t|t|t|f"
check "確認SQL(040_integrity_snapshot): 040の前後で既存の記録(試合・スタッツ・シュート・ラインナップ・相手の得点・選手・出欠など)の値がすべて同じ" "$($X -f supabase/checks/040_integrity_snapshot.sql)" "$snap_before"
check "確認SQL(040_applied_status): 040の適用後は適用済みと表示する" "$($X -f supabase/checks/040_applied_status.sql | cut -d'|' -f1-6)" "t|t|t|t|t|t"
sid() { $T -c "select practice_session_id from games where id = '$1'"; }
S1=$(sid $G1); S2=$(sid $G4); S3=$(sid $G6); SB=$(sid $GB)

check "移行: チームAの練習はD1・D2・D3の3つ、チームBは1つ、チームCは1つ" "$($T -c "select string_agg(t || ':' || n, ' ' order by t) from (select team_id::text as t, count(*) as n from practice_sessions group by team_id) x")" "$A:3 $B:1 $C:1"
check "移行: D1のスクリメージ2つとシューティング1つが同じ練習にまとまる" "$([ "$(sid $G1)" = "$(sid $G2)" ] && [ "$(sid $G2)" = "$(sid $G3)" ] && echo same)" "same"
check "移行: D2のスクリメージとシューティングが同じ練習にまとまり、D1・D3とは別" "$([ "$(sid $G4)" = "$(sid $G5)" ] && [ "$S1" != "$S2" ] && [ "$S2" != "$S3" ] && echo ok)" "ok"
check "移行: 公式戦は練習に含めない" "$($T -c "select coalesce(practice_session_id::text, 'null') from games where id = '$GO'")" "null"
check "移行: 別チームの同じ日の練習はまとめない" "$([ "$SB" != "$S1" ] && $T -c "select team_id from practice_sessions where id = '$SB'")" "$B"
check "移行: 練習の開催日はスクリメージ・シューティングと同じ" "$($T -c "select bool_and(s.session_date = g.game_date) from games g join practice_sessions s on s.id = g.practice_session_id")" "t"
check "移行: 場所が1種類なら練習の場所にする(前後の空白は除く)、開始は最も早く、終了は最も遅く" "$($T -c "select location || ' ' || start_time || ' ' || end_time from practice_sessions where id = '$S1'")" "体育館X 10:00:00 15:00:00"
check "移行: 場所が複数ある日は練習の場所を空にする(元の場所は各行に残る)" "$($T -c "select coalesce(location, 'null') || ' ' || start_time || ' ' || end_time from practice_sessions where id = '$S2'")/$($T -c "select string_agg(location, ',' order by id) from games where id in ('$G4', '$G5')")" "null 18:00:00 21:00:00/Y体育館,Z体育館"
check "移行: 場所・時刻のない日の練習は、場所・時刻なし" "$($T -c "select coalesce(location, 'null') || coalesce(start_time::text, 'null') || coalesce(end_time::text, 'null') from practice_sessions where id = '$S3'")" "nullnullnull"
check "移行: 既存の games の行(ID・開催日・場所・時刻・状態・得点など)は変わらない" "$(games_md5)" "$before_games"
check "移行: スタッツ・シュート記録・選手・元の出欠は変わらない(件数・内容)" "$(records_md5)/$($T -c "select (select count(*) from games) || '/' || (select count(*) from stat_events) || '/' || (select count(*) from shooting_entries) || '/' || (select count(*) from practice_attendance)")" "$before_records/$before_counts"
check "移行: 練習ごとの集計(スクリメージの得点)は変わらない" "$($T -c "select string_agg(id || ':' || opponent_score, ',' order by id) from games where game_type = 'practice' and team_id = '$A'")" "$G1:5,$G2:0,$G4:0"
# 出欠
att() { $T -c "select coalesce(response, '-') || ' ' || (schedule_key = app_private.practice_session_key(s)) from practice_session_attendance a join practice_sessions s on s.id = a.session_id where a.player_id = '$1'"; }
check "出欠の移行: すべて同じ回答(参加)の選手は、練習単位の参加になる(今の練習の内容への回答)" "$(att $P1)" "yes true"
check "出欠の移行: 回答が分かれている選手は練習単位の回答を作らない(どちらも採用しない)" "$($T -c "select count(*) from practice_session_attendance where player_id = '$P2'")" "0"
check "出欠の移行: 回答が分かれている選手の元の回答は残る" "$($T -c "select string_agg(response, ',' order by game_id) from practice_attendance where player_id = '$P2'")" "yes,no"
check "出欠の移行: 再確認待ちだった回答は、再確認待ちのまま移す" "$(att $P3)" "maybe false"
check "出欠の移行: 今の内容への回答と再確認待ちの回答が同じなら、今の練習への回答として移す" "$(att $P4)" "yes true"
check "出欠の移行: 別チームの回答はそのチームの練習へ" "$($T -c "select team_id || ' ' || (session_id = '$SB') from practice_session_attendance where player_id = '$PB'")" "$B true"
check "移行: auth.users・team_members は変わらない" "$($T -c "select (select count(*) from auth.users) || '/' || (select count(*) from team_members)")" "$before_users"

# ----- 再実行で重複しない -----
check "再実行: 移行の処理をもう一度実行しても、追加・変更はない" "$($T -c "select app_private.backfill_practice_sessions() || '/' || app_private.backfill_practice_session_attendance()")" "0/0"
$P -f supabase/migrations/040_practice_sessions.sql 2>&1 | grep -v NOTICE
check "再実行: 040をもう一度適用しても練習・出欠は増えない" "$($T -c "select (select count(*) from practice_sessions) || '/' || (select count(*) from practice_session_attendance)")" "5/4"
check "再実行: 既存の games・記録は変わらない" "$(games_md5)/$(records_md5)" "$before_games/$before_records"

# ----- 以後の整合性(トリガー) -----
check "作成: 練習を指定せずに作ったスクリメージは、同じ日の練習に入る(古いバージョンのアプリ)" "$(as_user $UA "insert into games(team_id, game_type, game_date) values ('$A', 'practice', current_date + 1) returning practice_session_id = '$S1'")" "t"
NEWG=$(as_user $UA "insert into games(team_id, game_type, game_date, location) values ('$A', 'shooting', current_date + 9, '新体育館') returning id")
check "作成: 練習のない日に作ると、その日の練習ができる" "$($T -c "select s.session_date || ' ' || s.location from games g join practice_sessions s on s.id = g.practice_session_id where g.id = '$NEWG'")" "$($T -c "select (current_date + 9)::text") 新体育館"
check "作成: 練習を指定して作ると、開催日は練習に合わせる(日付の再入力は不要)" "$(as_user $UA "insert into games(team_id, game_type, practice_session_id) values ('$A', 'practice', '$S2') returning game_date = (select session_date from practice_sessions where id = '$S2')")" "t"
check "作成: 別チームの練習は指定できない" "$(as_user $UA "insert into games(team_id, game_type, game_date, practice_session_id) values ('$A', 'practice', current_date, '$SB')" | err 'この練習には追加できません')" "この練習には追加できません"
check "作成: 公式戦は練習を指定しても練習に含めない" "$(as_user $UA "insert into games(team_id, game_type, tournament_id, game_date, practice_session_id) values ('$A', 'official', '$TOUR', current_date, '$S1') returning coalesce(practice_session_id::text, 'null')")" "null"
check "練習だけを作成できる(日付だけ。スクリメージ・シューティング・出欠がなくてもよい)" "$(as_user $UA "insert into practice_sessions(team_id, session_date) values ('$A', current_date + 20) returning (select count(*) from games where practice_session_id = practice_sessions.id)")" "0"
S20=$($T -c "select id from practice_sessions where team_id = '$A' and session_date = current_date + 20")
as_user $UA "insert into games(team_id, game_type, practice_session_id, opponent_name) values ('$A', 'practice', '$S20', 'スクリメージ1'), ('$A', 'practice', '$S20', 'スクリメージ2'), ('$A', 'shooting', '$S20', null), ('$A', 'shooting', '$S20', null)" >/dev/null
check "1つの練習に複数のスクリメージ・シューティングを作成できる" "$($T -c "select string_agg(game_type || ':' || n, ' ' order by game_type) from (select game_type, count(*) n from games where practice_session_id = '$S20' group by game_type) x")" "practice:2 shooting:2"
u0=$($T -c "select updated_at from practice_sessions where id = '$S20'")
as_user $UA "delete from games where practice_session_id = '$S20' and game_type = 'shooting'" >/dev/null
check "スクリメージ・シューティングを削除しても、練習(親)は残り、内容も変わらない" "$($T -c "select count(*) from practice_sessions where id = '$S20'")/$($T -c "select updated_at from practice_sessions where id = '$S20'")" "1/$u0"
as_user $UA "update practice_sessions set session_date = current_date + 21, location = '変更後' where id = '$S20'" >/dev/null
check "練習の開催日を変えると、スクリメージ・シューティングの開催日も変わる(場所は各行の値を残す)" "$($T -c "select bool_and(game_date = current_date + 21) || ' ' || count(*) from games where practice_session_id = '$S20'")" "true 2"
GX=$($T -c "select id from games where practice_session_id = '$S20' limit 1")
as_user $UA "update games set game_date = current_date + 22 where id = '$GX'" >/dev/null
check "スクリメージの開催日だけを直接変えると、その日の練習へ移る(元の練習は残る)" "$($T -c "select (practice_session_id <> '$S20') || ' ' || (select session_date = current_date + 22 from practice_sessions where id = practice_session_id) from games where id = '$GX'")/$($T -c "select count(*) from practice_sessions where id = '$S20'")" "true true/1"
as_user $UA "insert into stat_events(game_id, player_id, stat_key, quarter) select id, '$P1', 'fg2_make', 1 from games where practice_session_id = '$S20'" >/dev/null
as_user $UA "delete from practice_sessions where id = '$S20'" >/dev/null
check "練習を削除すると、その練習のスクリメージ・シューティングとその記録も削除される(ほかの練習・公式戦は残る)" "$($T -c "select count(*) from games where practice_session_id = '$S20'")/$($T -c "select count(*) from games where id in ('$G1', '$GO', '$GX')")" "0/3"
check "練習のチームは変更できない(メンバーはRLSで、運営者の直接の変更もトリガーで拒否)" "$(as_user $UA "update practice_sessions set team_id = '$B' where id = '$S1'" | err 'row-level security')/$($T -c "update practice_sessions set team_id = '$B' where id = '$S1'" 2>&1 | err '練習のチームは変更できません')" "row-level security/練習のチームは変更できません"

# ----- RLS -----
check "RLS: 他チームのメンバーは練習を読めない" "$(as_user $UB "select count(*) from practice_sessions where team_id = '$A'")" "0"
check "RLS: 他チームの練習は作成・変更できない" "$(as_user $UB "insert into practice_sessions(team_id, session_date) values ('$A', current_date)" | err 'row-level security')/$(as_user $UB "update practice_sessions set location = 'x' where id = '$S1' returning id" | wc -l | tr -d ' ')" "row-level security/0"
check "RLS: anonは練習を読めない" "$(as_anon "select count(*) from practice_sessions" | err 'permission denied')" "permission denied"
check "RLS: 練習単位の出欠は、機能利用権限のあるチームのメンバーが通常選手の分を保存できる" "$(as_user $UA "insert into practice_session_attendance(team_id, session_id, player_id, response, schedule_key) values ('$A', '$S1', '$P2', 'maybe', 'k') returning response")" "maybe"
check "RLS: 機能利用権限のないチームは練習単位の出欠を保存できない" "$(as_user $UC "insert into practice_session_attendance(team_id, session_id, player_id, response) values ('$C', (select practice_session_id from games where id = '$GC'), '$PC', 'yes')" | err 'row-level security')" "row-level security"
check "RLS: 他チームの選手・他チームの練習の出欠は保存できない" "$(as_user $UA "insert into practice_session_attendance(team_id, session_id, player_id, response) values ('$A', '$S1', '$PB', 'yes')" | err 'row-level security')/$(as_user $UA "insert into practice_session_attendance(team_id, session_id, player_id, response) values ('$A', '$SB', '$P1', 'yes')" | err 'row-level security')" "row-level security/row-level security"
check "RLS: 他チームのメンバーは練習単位の出欠を読めない" "$(as_user $UB "select count(*) from practice_session_attendance where team_id = '$A'")" "0"
as_user $UA "delete from practice_session_attendance where player_id = '$P2'" >/dev/null

# ----- 実行権限 -----
check "実行権限: 新しい内部の関数は anon・authenticated・service_role から実行できない" "$($T -c "select bool_or(has_function_privilege(r, f, 'execute')) from unnest(array['anon','authenticated','service_role']) r, unnest(array['app_private.practice_session_for(uuid, date, text, time, time)'::regprocedure, 'app_private.games_practice_session()'::regprocedure, 'app_private.practice_session_date_sync()'::regprocedure, 'app_private.backfill_practice_sessions()'::regprocedure, 'app_private.backfill_practice_session_attendance()'::regprocedure, 'app_private.schedule_share_sessions(public.schedule_shares)'::regprocedure, 'app_private.practice_session_key(public.practice_sessions)'::regprocedure]) f")" "f"
check "実行権限: 共有リンクの関数は039と同じ(PUBLIC/anon/authenticated/service_role)" "$($T -c "select string_agg(p.proname || ':' || (exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'))::int || has_function_privilege('anon', p.oid, 'execute')::int || has_function_privilege('authenticated', p.oid, 'execute')::int || has_function_privilege('service_role', p.oid, 'execute')::int || p.prosecdef::int, ' ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('create_schedule_share','list_schedule_shares','manage_schedule_share','get_shared_schedule','save_shared_availability','save_shared_attendance')")" "create_schedule_share:00101 get_shared_schedule:01101 list_schedule_shares:00101 manage_schedule_share:00101 save_shared_attendance:01101 save_shared_availability:01101"
check "実行権限: 削除処理・件数確認は PUBLIC・anon・authenticated・service_role から実行できない" "$($T -c "select bool_or(has_function_privilege(r, f, 'execute')) from unnest(array['public','anon','authenticated','service_role']) r, unnest(array['app_private.purge_expired_schedule_data(date, text)'::regprocedure, 'app_private.count_expired_schedule_data(date)'::regprocedure]) f")" "f"

# ----- スケジュール共有リンク(練習単位) -----
key() { $T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$1'"; }
TOK=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6)")
j=$(as_anon "select get_shared_schedule('$TOK', '$P1')")
check "共有: 予定は練習(親)単位で、これまでと同じ形で返る(D1・D2・D3の3件)" "$(echo "$j" | python3 -c 'import json,sys; d=json.load(sys.stdin); e=d["events"]; print(len(e), sorted(e[0].keys()), e[0]["game_type"])')" "3 ['end_time', 'game_date', 'game_type', 'id', 'location', 'opponent_name', 'start_time'] practice"
check "共有: 本人の出欠は練習単位の回答を返す" "$(echo "$j" | python3 -c 'import json,sys; a=json.load(sys.stdin)["member"]["attendance"]; print(len(a), a[0]["game_id"][-4:] if a else "", a[0]["response"] if a else "")')" "1 ${S1: -4} yes"
check "共有: 練習の現在の内容で回答でき、練習単位で保存される" "$(as_anon "select save_shared_attendance('$TOK', '$S2', '$P2', 'no', \$k\$$(key $S2)\$k\$)" | st)/$($T -c "select response from practice_session_attendance where session_id = '$S2' and player_id = '$P2'")" "ok/no"
check "共有: 古い内容を見た回答は stale で拒否" "$(as_anon "select save_shared_attendance('$TOK', '$S2', '$P2', 'yes', 'old')" | st)/$($T -c "select response from practice_session_attendance where session_id = '$S2' and player_id = '$P2'")" "stale/no"
check "共有: スクリメージのIDを指定しても回答できない(練習のIDだけ)" "$(as_anon "select save_shared_attendance('$TOK', '$G1', '$P2', 'yes', 'x')" | st)" "out_of_scope"
check "共有: 他チームの練習には回答できない" "$(as_anon "select save_shared_attendance('$TOK', '$SB', '$P1', 'yes', \$k\$$(key $SB)\$k\$)" | st)" "out_of_scope"
$P -c "update practice_sessions set session_date = current_date + 30 where id = '$S3'"
check "共有: 共有期間外へ移された練習は表示も回答もできない" "$(as_anon "select get_shared_schedule('$TOK')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')/$(as_anon "select save_shared_attendance('$TOK', '$S3', '$P1', 'yes', \$k\$$(key $S3)\$k\$)" | st)" "2/out_of_scope"
$P -c "update practice_sessions set session_date = current_date + 3 where id = '$S3'"
check "共有(発行済みのリンクの互換性): 予定の指定がスクリメージのIDでも、その練習が対象になる" "$(as_anon "select get_shared_schedule('$TOK_OLD')" | python3 -c 'import json,sys; print([e["id"] for e in json.load(sys.stdin)["events"]])')" "['$S1']"
check "共有(発行済みのリンクの互換性): その練習に回答できる" "$(as_anon "select save_shared_attendance('$TOK_OLD', '$S1', '$P3', 'maybe', \$k\$$(key $S1)\$k\$)" | st)" "ok"
check "共有(発行済みのリンクの互換性): 指定していない練習には回答できない" "$(as_anon "select save_shared_attendance('$TOK_OLD', '$S2', '$P3', 'maybe', \$k\$$(key $S2)\$k\$)" | st)" "out_of_scope"
check "共有: 新しく発行するリンクは練習のIDで予定を選ぶ(共有期間外の練習は選べない)" "$(as_user $UA "select count(*) from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$S2']::uuid[])")/$(as_user $UA "select create_schedule_share('$A', array['attendance'], current_date, current_date + 1, array['$S2']::uuid[])" | err '共有する期間内にありません')" "1/共有する期間内にありません"
TOK_RO=$($T -c "select 1" >/dev/null; as_user $UA "select token from create_schedule_share('$A', array['events'], current_date, current_date + 6)")
check "共有: 閲覧専用リンク(練習予定のみ)は、練習を表示するが回答はできない" "$(as_anon "select get_shared_schedule('$TOK_RO', '$P1')" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d["events"]), len(d["roster"]), "member" in d)')/$(as_anon "select save_shared_attendance('$TOK_RO', '$S1', '$P1', 'yes', \$k\$$(key $S1)\$k\$)" | st)" "3 0 False/forbidden"
check "共有: リンクを開いても auth.users・team_members は増えない" "$($T -c "select (select count(*) from auth.users) || '/' || (select count(*) from team_members)")" "$before_users"
$P -f supabase/ops/039_disable_share_links.sql > /dev/null
check "緊急停止(039の運用SQL): 040の関数も止まる" "$(as_anon "select get_shared_schedule('$TOK')" | err 'permission denied')/$(as_anon "select save_shared_attendance('$TOK', '$S1', '$P1', 'yes', 'x')" | err 'permission denied')" "permission denied/permission denied"
$P -f supabase/ops/039_enable_share_links.sql > /dev/null
check "再開(039の運用SQL): 040の関数が使えるようになる" "$(as_anon "select get_shared_schedule('$TOK')" | st)" "ok"

# ----- 保存期間 -----
$P <<SQL
insert into practice_sessions(id, team_id, session_date) values ('99999999-0000-0000-0000-000000000001', '$A', current_date - 400), ('99999999-0000-0000-0000-000000000002', '$A', current_date - 364);
insert into practice_session_attendance(team_id, session_id, player_id, response) values ('$A', '99999999-0000-0000-0000-000000000001', '$P1', 'yes'), ('$A', '99999999-0000-0000-0000-000000000002', '$P1', 'no');
SQL
check "保存期間: 件数確認に、1年を過ぎた練習単位の出欠も含める" "$($T -c "select attendance_rows from app_private.count_expired_schedule_data(current_date)")" "1"
r=$($T -c "select app_private.purge_expired_schedule_data(current_date, 'test')")
check "保存期間: 練習の開催日から1年を過ぎた練習単位の出欠だけを削除し、練習(親)は残す" "$(echo "$r" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], d["session_attendance_deleted"], d["attendance_deleted"])')/$($T -c "select count(*) from practice_session_attendance where session_id::text like '99999999%'")/$($T -c "select count(*) from practice_sessions where id::text like '99999999%'")" "ok 1 1/1/2"
check "保存期間: 実行記録に削除件数が残る(出欠は練習単位と元の出欠の合計)" "$($T -c "select attendance_deleted from schedule_retention_runs order by ran_at desc limit 1")" "1"
check "保存期間: 040は自動削除のジョブを登録しない" "$(grep -ciE 'cron\.(schedule|unschedule)|create extension' supabase/migrations/040_practice_sessions.sql)" "0"

# ----- ロールバック(データは残す) -----
sessions_before=$($T -c "select count(*) from practice_sessions")
$P -f supabase/rollbacks/040_practice_sessions_rollback.sql 2>&1 | grep -v NOTICE
check "ロールバック: 練習・練習単位の出欠・スクリメージとの対応は残る(データを失わない)" "$($T -c "select count(*) from practice_sessions")/$($T -c "select count(*) > 0 from practice_session_attendance")/$($T -c "select count(*) > 0 from games where practice_session_id is not null")" "$sessions_before/t/t"
check "ロールバック: 既存の games・記録は変わらない(移行前と同じ)" "$($T -c "select (select count(*) from stat_events where game_id in ('$G1','$G2','$G3','$GO','$GB')) || '/' || (select count(*) from shooting_entries)")/$($T -c "select md5(string_agg(a::text, ',' order by a.game_id, a.player_id)) from practice_attendance a")" "5/2/$($T -c "select md5(string_agg(a::text, ',' order by a.game_id, a.player_id)) from practice_attendance a")"
check "ロールバック: 共有リンクの関数・削除処理は039の定義に戻る" "$($T -c "select (pg_get_functiondef('public.get_shared_schedule(text, uuid)'::regprocedure) like '%schedule_share_games%') || ' ' || (pg_get_functiondef('app_private.purge_expired_schedule_data(date, text)'::regprocedure) not like '%practice_session_attendance%')")" "true true"
check "ロールバック: 039の共有リンクがそのまま使える(スクリメージ単位)" "$(as_anon "select get_shared_schedule('$TOK_OLD')" | python3 -c 'import json,sys; print([e["id"] for e in json.load(sys.stdin)["events"]])')" "['$G1']"
check "ロールバック: 練習の自動の割り当てが止まる(039以前のアプリと同じ動き)" "$(as_user $UA "insert into games(team_id, game_type, game_date) values ('$A', 'practice', current_date + 40) returning coalesce(practice_session_id::text, 'null')")" "null"
# 再適用: 残っているデータを使って再開でき、ロールバック中に作られたスクリメージも練習に入る
$P -f supabase/migrations/040_practice_sessions.sql 2>&1 | grep -v NOTICE
check "ロールバック後の再適用: 練習は重複せず、ロールバック中に作られたスクリメージも練習に入る" "$($T -c "select count(*) from practice_sessions")/$($T -c "select count(*) from games where game_type in ('practice','shooting') and practice_session_id is null")" "$((sessions_before + 1))/0"

# ----- 完全な削除(元に戻せない操作。ロールバックの後にだけ実行できる) -----
check "完全な削除: ロールバックの前には実行できない" "$($P -f supabase/rollbacks/040_practice_sessions_drop_objects.sql 2>&1 | err '先に 040_practice_sessions_rollback.sql')" "先に 040_practice_sessions_rollback.sql"
$P -f supabase/rollbacks/040_practice_sessions_rollback.sql 2>&1 | grep -v NOTICE
$P -f supabase/rollbacks/040_practice_sessions_drop_objects.sql 2>&1 | grep -v NOTICE
schema > /tmp/ps_schema_after.sql
check "完全な削除: スキーマが040適用前と一致する" "$(diff /tmp/ps_schema_before.sql /tmp/ps_schema_after.sql > /dev/null && echo same || (diff /tmp/ps_schema_before.sql /tmp/ps_schema_after.sql | head -5))" "same"
check "完全な削除: 既存のスクリメージ・シューティング・公式戦とその記録は残る" "$($T -c "select (select count(*) from games where id in ('$G1','$G2','$G3','$G4','$G5','$G6','$GO','$GB','$GC')) || '/' || (select count(*) from stat_events where game_id in ('$G1','$GO','$GB')) || '/' || (select count(*) from shooting_entries)")" "9/5/2"

echo "TOTAL $total / FAIL $fail"
[ $fail = 0 ] && echo "PRACTICE_SESSIONS: すべてPASS" || echo "PRACTICE_SESSIONS: FAILあり"
