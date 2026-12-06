#!/bin/bash
# migration 040(練習(親)の下にスクリメージ・シューティングをまとめる構造・練習と公式戦の出欠)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   確認: 既存データ(同じチーム・同じ開催日だけをまとめる・公式戦は含めない・既存の記録が変わらない・場所と時刻)、適用の中の自己確認、
#         確認SQL、トリガー、練習・公式戦の出欠(重複なし・同じ日の練習と公式戦/複数の公式戦・チーム/種類/ゲストの確認・削除の連動)、
#         廃止したメニュー単位の出欠への書き込みの拒否、共有リンク(039以前のリンクは範囲を広げない・練習と公式戦・IDの種類の混同)、
#         緊急停止の状態を適用・ロールバックで変えない、保存期間、ロールバック中の変更と再適用、完全な削除、運用SQL、実行権限、
#         [再レビュー] 040適用時の旧出欠の確認、チームIDで限定したダミー出欠の削除(ロック・不整合・040の状態)、ロールバック中の040以降のリンクの範囲、
#         通常画面からの保存の schedule_key・保存期間・同時変更、確認SQLの実行権限の個別確認
#   M040=<ファイル> R040=<ファイル> D040=<ファイル> で、別の版の040を検証できる(修正前の版との比較用)
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=practice_sessions_test
M040=${M040:-supabase/migrations/040_practice_sessions.sql}
R040=${R040:-supabase/rollbacks/040_practice_sessions_rollback.sql}
D040=${D040:-supabase/rollbacks/040_practice_sessions_drop_objects.sql}
export PGTZ=Asia/Tokyo
cd "$REPO"
TMPD=$(mktemp -d)
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA"
X="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA -F | -v ON_ERROR_STOP=1"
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
rej() { grep -qE 'row-level security|この予定には回答できません|この選手は回答できません' && echo 拒否 || echo 保存された; }
st() { python3 -c 'import json,sys; t=sys.stdin.read().strip(); print(json.loads(t).get("status") if t.startswith("{") else t)'; }
stopped() { $T -c "select not has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')"; }
# チームIDを指定した確認SQL・運用SQL(チームIDはリポジトリに書かないため、実行時に置き換える)
precheck() { sed -e "s/TEST_TEAM_UUID/${1:-TEST_TEAM_UUID}/" supabase/checks/040_precheck.sql > $TMPD/pre.sql; $X -f $TMPD/pre.sql; }
ops06() { sed -e "s/TEST_TEAM_UUID/$1/" -e "s/'dry_run', true/'$2', true/" supabase/ops/040_delete_test_practice_attendance.sql > $TMPD/ops06.sql; $X -f $TMPD/ops06.sql 2>&1; }
nev() { as_anon "select get_shared_schedule('$1'${2:+, '$2'})" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d["events"]) if "events" in d else d.get("status"))'; }
legacy_insert() { $T -c "set session_replication_role = replica; insert into practice_attendance(team_id, game_id, player_id, response) values ('$1', '$2', '$3', 'yes')" >/dev/null; }

A=aaaaaaaa-0000-0000-0000-000000000000; B=bbbbbbbb-0000-0000-0000-000000000000; C=cccccccc-0000-0000-0000-000000000000
UA=00000000-0000-0000-0000-0000000000a1; UB=00000000-0000-0000-0000-0000000000b1; UC=00000000-0000-0000-0000-0000000000c1
P1=aaaaaaaa-0000-0000-0000-0000000000a1; P2=aaaaaaaa-0000-0000-0000-0000000000a2; PG=aaaaaaaa-0000-0000-0000-0000000000a9
PB=bbbbbbbb-0000-0000-0000-0000000000b1; PC=cccccccc-0000-0000-0000-0000000000c1
G1=00000000-0000-0000-0000-0000000000a1; G2=00000000-0000-0000-0000-0000000000a2; G3=00000000-0000-0000-0000-0000000000a3
G4=00000000-0000-0000-0000-0000000000a4; G5=00000000-0000-0000-0000-0000000000a5; G6=00000000-0000-0000-0000-0000000000a6
GO=00000000-0000-0000-0000-0000000000af; GO2=00000000-0000-0000-0000-0000000000ae; GB=00000000-0000-0000-0000-0000000000b1
GBO=00000000-0000-0000-0000-0000000000bf; GC=00000000-0000-0000-0000-0000000000c1
TOUR=aaaaaaaa-1111-0000-0000-000000000000; TOURB=bbbbbbbb-1111-0000-0000-000000000000

# ----- 040適用前のデータ(既存のアプリで作られた状態)。チームA = 動作確認用のチーム「Tokyo Comets」 -----
$P <<SQL
insert into teams(id, name) values ('$A', 'Tokyo Comets'), ('$B', 'TEAM B'), ('$C', 'TEAM C');
insert into auth.users(id) values ('$UA'), ('$UB'), ('$UC');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UB'), ('$C', '$UC');
insert into tournaments(id, team_id, name) values ('$TOUR', '$A', '大会'), ('$TOURB', '$B', '大会B');
insert into players(id, team_id, name, number) values ('$P1', '$A', 'P1', 1), ('$P2', '$A', 'P2', 2), ('$PB', '$B', 'PB', 1), ('$PC', '$C', 'PC', 1);
-- チームA: D1にスクリメージ2つ・シューティング1つ(場所は同じ、前後の空白違い)、D2にスクリメージ・シューティング(場所が違う)、
--          D3にシューティングだけ、D1に公式戦2試合。チームB: D1にスクリメージ・公式戦。チームC(機能利用権限なし): D1にスクリメージ
insert into games(id, team_id, game_type, tournament_id, opponent_name, game_date, location, start_time, end_time, status, opponent_score) values
 ('$G1', '$A', 'practice', null, '紅白戦A', current_date + 1, '体育館X', '10:00', '12:00', 'final', 5),
 ('$G2', '$A', 'practice', null, '紅白戦B', current_date + 1, '体育館X', '13:00', '15:00', 'scheduled', 0),
 ('$G3', '$A', 'shooting', null, null,     current_date + 1, ' 体育館X ', null, null, 'final', 0),
 ('$G4', '$A', 'practice', null, null,     current_date + 2, 'Y体育館', '18:00', '20:00', 'scheduled', 0),
 ('$G5', '$A', 'shooting', null, null,     current_date + 2, 'Z体育館', '19:00', '21:00', 'scheduled', 0),
 ('$G6', '$A', 'shooting', null, null,     current_date + 3, null, null, null, 'scheduled', 0),
 ('$GO', '$A', 'official', '$TOUR', '相手1', current_date + 1, '市民体育館', '18:00', '20:00', 'final', 70),
 ('$GO2', '$A', 'official', '$TOUR', '相手2', current_date + 1, '市民体育館', '20:00', '22:00', 'scheduled', 0),
 ('$GB', '$B', 'practice', null, null,     current_date + 1, '体育館X', '10:00', '12:00', 'final', 3),
 ('$GBO', '$B', 'official', '$TOURB', 'B相手', current_date + 1, null, null, null, 'scheduled', 0),
 ('$GC', '$C', 'practice', null, null,     current_date + 1, null, null, null, 'scheduled', 0);
insert into players(id, team_id, name, guest_game_id) values ('$PG', '$A', 'ゲスト', '$GO');
insert into stat_events(game_id, player_id, stat_key, quarter) values
 ('$G1', '$P1', 'fg2_make', 1), ('$G1', '$P1', 'fg3_make', 2), ('$G1', '$P2', 'dreb', 1), ('$GO', '$P1', 'fg2_make', 1), ('$GO', '$PG', 'fg3_make', 1), ('$GB', '$PB', 'fg2_make', 1);
insert into shooting_entries(game_id, player_id, zone, attempts, makes) values ('$G3', '$P1', 'paint', 10, 6), ('$G3', '$P2', 'left_corner_3', 5, 2);
insert into opponent_score_events(game_id, stat_key, quarter) values ('$GO', 'fg3_make', 1);
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
insert into team_attributes(team_id, is_test_team) values ('$A', true);
-- これまでのスクリメージ・シューティング単位の出欠(動作確認用のチームAだけ。新しい出欠へは移さない)
insert into practice_attendance(team_id, game_id, player_id, response, schedule_key) values
 ('$A', '$G1', '$P1', 'yes', (current_date + 1)::text || '|10:00|12:00|体育館X'),
 ('$A', '$G2', '$P2', 'no', 'k');
insert into player_availability(team_id, player_id, date, hour_mask) values ('$A', '$P1', current_date + 1, 255);
SQL
# 040の前に発行した共有リンク: 予定の指定がスクリメージのID / 期間内のすべての予定 / 参加可能時間だけ
TOK_OLD=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$G1']::uuid[])")
TOK_OLD_ALL=$(as_user $UA "select token from create_schedule_share('$A', array['attendance','availability'], current_date, current_date + 6)")
TOK_OLD_AV=$(as_user $UA "select token from create_schedule_share('$A', array['availability'], current_date, current_date + 6)")
before_users=$($T -c "select (select count(*) from auth.users) || '/' || (select count(*) from team_members)")

# ----- 運営者用の確認SQL(040の前) -----
check "確認SQL(040_applied_status): 040の適用前は未適用と表示する" "$($X -f supabase/checks/040_applied_status.sql | cut -d'|' -f1-3)" "f|f|f"
pre=$(precheck $A)
check "確認SQL(040_precheck): 039あり・040なし・練習5つ・まとめる試合8件・公式戦3試合・場所が複数の日1日・長い場所0" "$(echo "$pre" | cut -d'|' -f1-7)" "t|f|5|8|3|1|0"
check "確認SQL(040_precheck): これまでの出欠はTokyo Cometsだけ(2件)・指定したチームIDはTokyo Cometsのテスト専用チーム・ほかのチーム0件・不整合0件・040を止める出欠0件(1チーム)" "$(echo "$pre" | cut -d'|' -f8-12)" "Tokyo Comets: 2|t|0|0|0/1"
check "確認SQL(040_precheck): チームIDを書き換えない場合・テスト専用でないチームを指定した場合は分かる" "$(precheck | cut -d'|' -f9-10)/$(precheck $B | cut -d'|' -f9)" "|/f"
check "確認SQL(040_precheck): 040の前に発行した共有リンク3件(出欠を含む有効なもの2件)・共有は稼働中" "$(echo "$pre" | cut -d'|' -f13-15)" "3|2|f"
$P -c "insert into practice_attendance(team_id, game_id, player_id, response) values ('$B', '$GB', '$PB', 'yes')"
check "確認SQL(040_precheck): ほかのチームに出欠があれば件数を表示する(削除せずに報告する)" "$(precheck $A | cut -d'|' -f10,12)" "1|1/2"
check "[再レビュー1] 040本体: ほかのチームの旧出欠があれば、何も変更せずに適用を止める" "$($P -f $M040 2>&1 | err 'これまでの出欠が、開発・テスト専用チーム以外')/$($T -c "select to_regclass('public.practice_sessions') is null")/$($T -c "select count(*) from practice_attendance")" "これまでの出欠が、開発・テスト専用チーム以外/t/3"
$P -c "delete from practice_attendance where team_id = '$B'"
legacy_insert $A $GB $P1
check "[再レビュー1] 040本体・確認SQL: 旧出欠が別チームの試合を参照していれば適用を止める" "$(precheck $A | cut -d'|' -f11)/$($P -f $M040 2>&1 | err 'チーム・種類が合わない参照が 1 件')/$($T -c "select to_regclass('public.practice_sessions') is null")" "1/チーム・種類が合わない参照が 1 件/t"
$P -c "delete from practice_attendance where game_id = '$GB'"
snap_before=$($X -f supabase/checks/040_integrity_snapshot.sql)

# ----- 適用の中の自己確認: 既存データが変わる場合は、040全体を取り消す -----
$P -c "create function public._tamper() returns trigger language plpgsql as \$\$ begin new.location := coalesce(new.location, '') || '!'; return new; end \$\$; create trigger _tamper before update on games for each row execute function public._tamper();"
tamper=$($P -f $M040 2>&1 | err '既存データが変わったため')
check "自己確認: 040の処理中に既存のデータ(games の場所など)が変わった場合は失敗し、何も変更されない" "$tamper/$($T -c "select to_regclass('public.practice_sessions') is null")" "既存データが変わったため/t"
$P -c "drop trigger _tamper on games; drop function public._tamper();"

# ----- 緊急停止中に040を適用しても、停止したまま -----
$P -f supabase/ops/039_disable_share_links.sql > /dev/null
$P -f $M040 2>&1 | grep -v NOTICE
snap_after=$($X -f supabase/checks/040_integrity_snapshot.sql)
check "緊急停止: 共有を止めている状態で040を適用しても、共有は止まったまま(実行権限を変えない)" "$(stopped)/$(as_anon "select get_shared_schedule('$TOK_OLD_AV')" | err 'permission denied')" "t/permission denied"
$P -f supabase/ops/039_enable_share_links.sql > /dev/null
check "緊急停止: 明示的に再開すると使える" "$(stopped)/$(as_anon "select get_shared_schedule('$TOK_OLD_AV')" | st)" "f/ok"

sid() { $T -c "select practice_session_id from games where id = '$1'"; }
S1=$(sid $G1); S2=$(sid $G4); S3=$(sid $G6); SB=$(sid $GB)
post=$($X -f supabase/checks/040_postcheck.sql)
check "確認SQL(040_postcheck): 練習5つ・未設定0・公式戦0・チーム違い0・日付違い0・新しい出欠0・RLS・ポリシー5・メニュー単位の出欠の書き込み拒否・稼働中・権限・内部関数・削除処理・旧リンク3" "$(echo "$post" | cut -d'|' -f1-15)" "5|0|0|0|0|0|t|t|5|t|f|t|t|t|3"
check "[再レビュー4] 確認SQL(040_postcheck): 実行権限の内訳(稼働中)・新しい出欠の不整合0" "$(echo "$post" | cut -d'|' -f16-17)" "create_schedule_share:0100 get_shared_schedule:1100 list_schedule_shares:0100 manage_schedule_share:0100 save_shared_attendance:1100 save_shared_availability:1100|0"
$P -f supabase/ops/039_disable_share_links.sql > /dev/null
check "[再レビュー4] 確認SQL(040_postcheck): 停止中は6関数すべてが停止していれば true" "$($X -f supabase/checks/040_postcheck.sql | cut -d'|' -f11,12,16)" "t|t|create_schedule_share:0000 get_shared_schedule:0000 list_schedule_shares:0000 manage_schedule_share:0000 save_shared_attendance:0000 save_shared_availability:0000"
$P -f supabase/ops/039_enable_share_links.sql > /dev/null
$T -c "revoke execute on function public.get_shared_schedule(text, uuid) from anon, authenticated" >/dev/null
check "[再レビュー4] 確認SQL(040_postcheck): 一部の関数だけ停止している状態は false" "$($X -f supabase/checks/040_postcheck.sql | cut -d'|' -f11-12)" "t|f"
$T -c "grant execute on function public.get_shared_schedule(text, uuid) to anon, authenticated" >/dev/null
$T -c "grant execute on function public.list_schedule_shares(uuid) to public" >/dev/null
check "[再レビュー4] 確認SQL(040_postcheck): PUBLIC に実行権限があれば false" "$($X -f supabase/checks/040_postcheck.sql | cut -d'|' -f12)" "f"
$T -c "revoke execute on function public.list_schedule_shares(uuid) from public" >/dev/null
check "[再レビュー4] 確認SQL(040_postcheck): 元の状態に戻すと true" "$($X -f supabase/checks/040_postcheck.sql | cut -d'|' -f11-12)" "f|t"
check "確認SQL(040_integrity_snapshot): 040の前後で既存の記録(試合の全列・スタッツ・シュート・ラインナップ・相手の得点・選手・集計・参加可能時間・これまでの出欠・共有リンク)が同じ" "$snap_after" "$snap_before"
check "確認SQL(040_applied_status): 適用済み" "$($X -f supabase/checks/040_applied_status.sql | cut -d'|' -f1-8)" "t|t|t|t|t|t|t|f"

# ----- 既存データ -----
check "移行: チームAの練習はD1・D2・D3の3つ、チームB・Cは1つずつ" "$($T -c "select string_agg(t || ':' || n, ' ' order by t) from (select team_id::text as t, count(*) as n from practice_sessions group by team_id) x")" "$A:3 $B:1 $C:1"
check "移行: D1のスクリメージ2つとシューティングが同じ練習にまとまる" "$([ "$(sid $G1)" = "$(sid $G2)" ] && [ "$(sid $G2)" = "$(sid $G3)" ] && echo same)" "same"
check "移行: 公式戦は練習に含めない" "$($T -c "select count(*) from games where game_type = 'official' and practice_session_id is not null")" "0"
check "移行: 別チームの同じ日の練習はまとめない" "$([ "$SB" != "$S1" ] && $T -c "select team_id from practice_sessions where id = '$SB'")" "$B"
check "移行: 場所が1種類なら練習の場所、開始は最も早く、終了は最も遅く" "$($T -c "select location || ' ' || start_time || ' ' || end_time from practice_sessions where id = '$S1'")" "体育館X 10:00:00 15:00:00"
check "移行: 場所が複数ある日は練習の場所を空にする(元の場所は各行に残る)" "$($T -c "select coalesce(location, 'null') from practice_sessions where id = '$S2'")/$($T -c "select string_agg(location, ',' order by id) from games where id in ('$G4', '$G5')")" "null/Y体育館,Z体育館"
check "移行: これまでの出欠は新しい出欠へ移さず、そのまま残す(削除は承認後の運用SQLで行う)" "$($T -c "select count(*) from event_attendance")/$($T -c "select count(*) from practice_attendance")" "0/2"
check "移行: auth.users・team_members は変わらない" "$($T -c "select (select count(*) from auth.users) || '/' || (select count(*) from team_members)")" "$before_users"
snap_re=$($X -f supabase/checks/040_integrity_snapshot.sql)
check "再実行: 040をもう一度適用しても練習は増えず、既存の記録も変わらない" "$($P -f $M040 2>&1 | err 'ERROR')$($T -c "select count(*) from practice_sessions")/$($X -f supabase/checks/040_integrity_snapshot.sql)" "5/$snap_re"

# ----- トリガー -----
NEWG=$(as_user $UA "insert into games(team_id, game_type, game_date) values ('$A', 'practice', current_date + 1) returning id")
check "作成: 練習を指定せずに作ったスクリメージは、同じ日の練習に入る(古いバージョンのアプリ)" "$(sid $NEWG)" "$S1"
check "作成: 別チームの練習は指定できない" "$(as_user $UA "insert into games(team_id, game_type, game_date, practice_session_id) values ('$A', 'practice', current_date, '$SB')" | err 'この練習には追加できません')" "この練習には追加できません"
check "作成: 公式戦は練習を指定しても練習に含めない" "$(as_user $UA "insert into games(team_id, game_type, tournament_id, game_date, practice_session_id) values ('$A', 'official', '$TOUR', current_date, '$S1') returning coalesce(practice_session_id::text, 'null')")" "null"
S20=$(as_user $UA "insert into practice_sessions(team_id, session_date) values ('$A', current_date + 20) returning id")
check "練習だけを作成できる(日付だけ。メニュー・出欠がなくてもよい)" "$($T -c "select count(*) from games where practice_session_id = '$S20'")" "0"
as_user $UA "insert into games(team_id, game_type, practice_session_id) values ('$A', 'practice', '$S20'), ('$A', 'practice', '$S20'), ('$A', 'shooting', '$S20')" >/dev/null
check "1つの練習に複数のスクリメージ・シューティングを作成でき、開催日は練習に合わせる" "$($T -c "select count(*) || ' ' || bool_and(game_date = current_date + 20) from games where practice_session_id = '$S20'")" "3 true"
as_user $UA "update practice_sessions set session_date = current_date + 21 where id = '$S20'" >/dev/null
check "練習の開催日を変えると、スクリメージ・シューティングの開催日も変わる" "$($T -c "select bool_and(game_date = current_date + 21) from games where practice_session_id = '$S20'")" "t"
GX=$($T -c "select id from games where practice_session_id = '$S20' and game_type = 'shooting'")
as_user $UA "update games set game_date = current_date + 22 where id = '$GX'" >/dev/null
check "メニューの開催日だけを直接変えると、その日の練習へ移る(元の練習は残る)" "$($T -c "select (practice_session_id <> '$S20') from games where id = '$GX'")/$($T -c "select count(*) from practice_sessions where id = '$S20'")" "t/1"
check "練習のチームは変更できない(メンバーはRLSで、運営者の直接の変更もトリガーで拒否)" "$(as_user $UA "update practice_sessions set team_id = '$B' where id = '$S1'" | err 'row-level security')/$($T -c "update practice_sessions set team_id = '$B' where id = '$S1'" 2>&1 | err '練習のチームは変更できません')" "row-level security/練習のチームは変更できません"

# ----- 出欠(練習・公式戦) -----
key_s() { $T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$1'"; }
key_g() { $T -c "select app_private.schedule_key_of(g) from games g where id = '$1'"; }
key_of() { if [ "$1" = practice ]; then key_s $2; else key_g $2; fi; }
# 通常画面からの保存(画面で見ていた予定の schedule_key を送る。第7引数を指定するとその schedule_key を送る)
ins() { local k="${7-$(key_of $3 $4)}" r=null; [ -n "$6" ] && r="'$6'"; as_user $1 "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$2', '$3', '$4', '$5', $r, \$k\$$k\$k\$) on conflict (event_kind, event_id, player_id) do update set response = excluded.response, schedule_key = excluded.schedule_key returning coalesce(response, 'null') || coalesce('|' || schedule_key, '|null')" | sed 's/|.*//'; }
ins_key() { $T -c "select coalesce(schedule_key, 'null') from event_attendance where event_kind = '$1' and event_id = '$2' and player_id = '$3'"; }
check "出欠: 練習に1回だけ回答できる(スクリメージ・シューティングが複数あっても練習単位)" "$(ins $UA $A practice $S1 $P1 yes)/$($T -c "select count(*) from event_attendance where player_id = '$P1'")" "yes/1"
check "出欠: 同じ選手・同じ練習への2回目は重複せず、1件のまま更新する" "$(ins $UA $A practice $S1 $P1 no)/$($T -c "select count(*) from event_attendance where player_id = '$P1'")" "no/1"
check "出欠: 公式戦ごとに回答できる(同じ日の公式戦2試合と練習は別々)" "$(ins $UA $A official $GO $P1 yes)/$(ins $UA $A official $GO2 $P1 maybe)/$($T -c "select count(*) from event_attendance where player_id = '$P1'")" "yes/maybe/3"
check "出欠: スクリメージ・シューティングへは回答できない(公式戦として指定しても拒否)" "$(ins $UA $A official $G1 $P1 yes | rej)" "拒否"
check "出欠: 公式戦のIDを練習として指定しても拒否(種類の混同を防ぐ)" "$(ins $UA $A practice $GO $P1 yes | rej)" "拒否"
check "出欠: 他チームの練習・公式戦、他チームの選手、ゲスト選手は回答できない" "$(ins $UA $A practice $SB $P1 yes | rej)/$(ins $UA $A official $GBO $P1 yes | rej)/$(ins $UA $A practice $S1 $PB yes | rej)/$(ins $UA $A practice $S1 $PG yes | rej)" "拒否/拒否/拒否/拒否"
check "出欠: 運営者の直接の書き込みでも、チーム違い・種類違い・ゲストは拒否する(トリガー)" "$($T -c "insert into event_attendance(team_id, event_kind, event_id, player_id) values ('$A', 'official', '$G1', '$P1')" 2>&1 | err 'この予定には回答できません')/$($T -c "insert into event_attendance(team_id, event_kind, event_id, player_id) values ('$A', 'practice', '$S1', '$PG')" 2>&1 | err 'この選手は回答できません')" "この予定には回答できません/この選手は回答できません"
check "出欠: 機能利用権限のないチームは回答できない" "$(ins $UC $C practice "$(sid $GC)" $PC yes | rej)" "拒否"
check "出欠: 他チームのメンバーは読めない" "$(as_user $UB "select count(*) from event_attendance where team_id = '$A'")" "0"
check "出欠: メニューを追加しても、練習の出欠(回答と照合のキー)は変わらない" "$(K0=$(key_s $S1); as_user $UA "insert into games(team_id, game_type, practice_session_id) values ('$A', 'shooting', '$S1')" >/dev/null; [ "$(key_s $S1)" = "$K0" ] && echo same)/$($T -c "select response from event_attendance where event_kind = 'practice' and event_id = '$S1' and player_id = '$P1'")" "same/no"
TMPG=$(as_user $UA "insert into games(team_id, game_type, tournament_id, game_date) values ('$A', 'official', '$TOUR', current_date + 5) returning id")
ins $UA $A official $TMPG $P2 yes >/dev/null
as_user $UA "delete from games where id = '$TMPG'" >/dev/null
check "削除: 公式戦を削除すると、その公式戦の出欠も削除される" "$($T -c "select count(*) from event_attendance where event_id = '$TMPG'")" "0"
TMPS=$(as_user $UA "insert into practice_sessions(team_id, session_date) values ('$A', current_date + 6) returning id")
ins $UA $A practice $TMPS $P2 yes >/dev/null
as_user $UA "insert into games(team_id, game_type, practice_session_id) values ('$A', 'practice', '$TMPS')" >/dev/null
as_user $UA "delete from games where practice_session_id = '$TMPS'" >/dev/null
check "削除: メニューを削除しても、練習とその出欠は残る" "$($T -c "select count(*) from practice_sessions where id = '$TMPS'")/$($T -c "select count(*) from event_attendance where event_id = '$TMPS'")" "1/1"
as_user $UA "delete from practice_sessions where id = '$TMPS'" >/dev/null
check "削除: 練習を削除すると、その練習の出欠も削除される" "$($T -c "select count(*) from event_attendance where event_id = '$TMPS'")" "0"

# ----- [再レビュー3] 通常画面からの保存: 最新の予定との照合・同時変更・保存期間・取り消し -----
check "[再レビュー3] 通常画面: 画面で見ていた予定の schedule_key が最新の予定と違えば保存しない(schedule_stale)" "$(ins $UA $A practice $S20 $P1 yes 'wrong' | err 'schedule_stale')/$($T -c "select count(*) from event_attendance where event_id = '$S20'")" "schedule_stale/0"
check "[再レビュー3] 通常画面: 最新の予定の schedule_key なら保存し、DBに同じキーが残る" "$(ins $UA $A practice $S20 $P1 yes)/$([ "$(ins_key practice $S20 $P1)" = "$(key_s $S20)" ] && echo same)" "yes/same"
K20_OLD=$(key_s $S20)
as_user $UA "update practice_sessions set location = '変更後の体育館' where id = '$S20'" >/dev/null
check "[再レビュー3] 予定の変更後も既存の回答のキーは残る(画面では再確認待ちとして表示される)" "$([ "$(ins_key practice $S20 $P1)" = "$K20_OLD" ] && [ "$K20_OLD" != "$(key_s $S20)" ] && echo stale-kept)" "stale-kept"
check "[再レビュー3] 予定の変更後、古い内容を見た回答は保存しない・最新の内容なら保存する" "$(ins $UA $A practice $S20 $P1 no "$K20_OLD" | err 'schedule_stale')/$(ins $UA $A practice $S20 $P1 no)" "schedule_stale/no"
check "[再レビュー3] 未回答への取り消しは、古い内容を見ていてもでき、キーは空になる" "$(ins $UA $A practice $S20 $P1 '' 'garbage')/$(ins_key practice $S20 $P1)" "null/null"
check "[再レビュー3] 不正な schedule_key は運営者の直接の書き込みでも保存しない" "$($T -c "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$A', 'practice', '$S20', '$P2', 'yes', 'x')" 2>&1 | err 'schedule_stale')" "schedule_stale"
K20=$(key_s $S20)
as_user $UA "insert into games(team_id, game_type, practice_session_id) values ('$A', 'practice', '$S20')" >/dev/null
check "[再レビュー3] メニューを追加しても、練習のキーは変わらず同じ内容で回答できる" "$([ "$K20" = "$(key_s $S20)" ] && echo same)/$(ins $UA $A practice $S20 $P2 maybe "$K20")" "same/maybe"
OFX=$(as_user $UA "insert into games(team_id, game_type, tournament_id, game_date, start_time, location) values ('$A', 'official', '$TOUR', current_date + 9, '10:00', '市民体育館') returning id")
KOFX=$(key_g $OFX)
as_user $UA "update games set start_time = '13:00' where id = '$OFX'" >/dev/null
check "[再レビュー3] 公式戦: 開始時刻が変わった後の古い内容の回答は保存しない・最新なら保存する" "$(ins $UA $A official $OFX $P1 yes "$KOFX" | err 'schedule_stale')/$(ins $UA $A official $OFX $P1 yes)" "schedule_stale/yes"
# 同時変更: 予定の変更(確定前)と回答の保存が重なった場合、回答は予定の変更の確定を待ってから最新の内容と照合される
K20B=$(key_s $S20)
( $T -c "begin; update practice_sessions set start_time = '07:00' where id = '$S20'; select pg_sleep(2); commit;" >/dev/null ) &
sleep 0.7
check "[再レビュー3] 同時変更: 予定の変更の途中に古い内容で回答すると、変更の確定後に照合され保存しない" "$(ins $UA $A practice $S20 $P2 yes "$K20B" | err 'schedule_stale')/$(ins_key practice $S20 $P2 | grep -c '07:00')" "schedule_stale/0"
wait
SX=$(as_user $UA "insert into practice_sessions(team_id, session_date) values ('$A', current_date - 400) returning id")
check "[再レビュー3] 保存期間(1年)を過ぎた予定には、最新の内容でも新しく回答できない" "$(ins $UA $A practice $SX $P1 yes | err 'schedule_expired')/$($T -c "select count(*) from event_attendance where event_id = '$SX'")" "schedule_expired/0"
SY=$(as_user $UA "insert into practice_sessions(team_id, session_date) values ('$A', current_date) returning id")
ins $UA $A practice $SY $P1 yes >/dev/null
$T -c "update practice_sessions set session_date = current_date - 400 where id = '$SY'" >/dev/null
check "[再レビュー3] 保存期間を過ぎた予定の回答は、変更できないが未回答への取り消しはできる" "$(ins $UA $A practice $SY $P1 no | err 'schedule_expired')/$(ins $UA $A practice $SY $P1 '')" "schedule_expired/null"
as_user $UA "delete from practice_sessions where id in ('$SX', '$SY')" >/dev/null

# ----- 廃止したスクリメージ・シューティング単位の出欠への書き込み(古いバージョンのアプリ) -----
check "旧版: メニュー単位の出欠(practice_attendance)への新しい回答・変更はDBで拒否する(保存できたように見せない)" "$(as_user $UA "insert into practice_attendance(team_id, game_id, player_id, response) values ('$A', '$G4', '$P1', 'yes')" | err 'row-level security')/$(as_user $UA "update practice_attendance set response = 'maybe' where game_id = '$G1' returning response" | wc -l | tr -d ' ')" "row-level security/0"
check "旧版: メニュー単位の出欠の読み取りはそのまま(旧版の画面が止まらない)" "$(as_user $UA "select count(*) from practice_attendance")" "2"
check "旧版: 練習・試合・スタッツの記録は旧版からもこれまでどおりできる" "$(as_user $UA "insert into stat_events(game_id, player_id, stat_key, quarter) values ('$G2', '$P2', 'fg2_make', 1) returning stat_key")" "fg2_make"

# ----- 共有リンク -----
check "旧リンク: 予定の指定がスクリメージのIDのリンクは、出欠の対象を持たない(練習全体へ広げない)" "$(as_anon "select get_shared_schedule('$TOK_OLD')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')/$(as_anon "select save_shared_attendance('$TOK_OLD', '$S1', '$P2', 'yes', \$k\$$(key_s $S1)\$k\$)" | st)" "0/out_of_scope"
check "旧リンク: 期間内のすべての予定のリンクも、公式戦や練習へ広げない(再発行が必要)" "$(as_anon "select get_shared_schedule('$TOK_OLD_ALL')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')/$(as_anon "select save_shared_attendance('$TOK_OLD_ALL', '$GO', '$P2', 'yes', \$k\$$(key_g $GO)\$k\$)" | st)" "0/out_of_scope"
check "旧リンク: 参加可能時間はそのまま使える" "$(as_anon "select save_shared_availability('$TOK_OLD_AV', '$P2', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 3)))" | st)" "ok"
TOK=$(as_user $UA "select token from create_schedule_share('$A', array['attendance','availability'], current_date, current_date + 6)")
j=$(as_anon "select get_shared_schedule('$TOK', '$P1')")
check "新しいリンク: 期間内の練習と公式戦を共有する(練習3つ・公式戦3試合。トリガーの確認で作った今日の公式戦を含む)" "$(echo "$j" | python3 -c 'import json,sys; e=json.load(sys.stdin)["events"]; print(sum(x["kind"]=="practice" for x in e), sum(x["kind"]=="official" for x in e))')" "3 3"
check "新しいリンク: 本人の練習・公式戦の出欠を返す(ほかのメンバーの回答は返さない)" "$(echo "$j" | python3 -c 'import json,sys; a=json.load(sys.stdin)["member"]["attendance"]; print(sorted(x["kind"] for x in a))')" "['official', 'official', 'practice']"
check "新しいリンク: 練習に回答できる(現在の内容で)" "$(as_anon "select save_shared_attendance('$TOK', '$S2', '$P2', 'yes', \$k\$$(key_s $S2)\$k\$)" | st)/$($T -c "select response from event_attendance where event_kind = 'practice' and event_id = '$S2' and player_id = '$P2'")" "ok/yes"
check "新しいリンク: 公式戦に回答できる(現在の内容で)" "$(as_anon "select save_shared_attendance('$TOK', '$GO2', '$P2', 'no', \$k\$$(key_g $GO2)\$k\$)" | st)/$($T -c "select response from event_attendance where event_kind = 'official' and event_id = '$GO2' and player_id = '$P2'")" "ok/no"
check "新しいリンク: 古い内容を見た回答は stale で拒否(練習・公式戦とも)" "$(as_anon "select save_shared_attendance('$TOK', '$S2', '$P2', 'no', 'old')" | st)/$(as_anon "select save_shared_attendance('$TOK', '$GO2', '$P2', 'yes', 'old')" | st)" "stale/stale"
check "新しいリンク: スクリメージのIDには回答できない" "$(as_anon "select save_shared_attendance('$TOK', '$G1', '$P2', 'yes', \$k\$$(key_g $G1)\$k\$)" | st)" "out_of_scope"
check "新しいリンク: 他チームの公式戦・練習には回答できない" "$(as_anon "select save_shared_attendance('$TOK', '$GBO', '$P2', 'yes', \$k\$$(key_g $GBO)\$k\$)" | st)/$(as_anon "select save_shared_attendance('$TOK', '$SB', '$P2', 'yes', \$k\$$(key_s $SB)\$k\$)" | st)" "out_of_scope/out_of_scope"
$P -c "update games set game_date = current_date + 30 where id = '$GO2'"
check "新しいリンク: 共有期間外へ移された公式戦は表示も回答もできない" "$(as_anon "select get_shared_schedule('$TOK')" | python3 -c 'import json,sys; print(sum(x["kind"]=="official" for x in json.load(sys.stdin)["events"]))')/$(as_anon "select save_shared_attendance('$TOK', '$GO2', '$P2', 'yes', \$k\$$(key_g $GO2)\$k\$)" | st)" "2/out_of_scope"
$P -c "update games set game_date = current_date + 1 where id = '$GO2'"
TOK_SEL=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$GO', '$S2']::uuid[])")
check "予定を選んだリンク: 選んだ公式戦と練習だけ(練習のIDと公式戦のIDは別々に保存)" "$(as_anon "select get_shared_schedule('$TOK_SEL')" | python3 -c 'import json,sys; print(sorted((x["kind"], x["id"][-2:]) for x in json.load(sys.stdin)["events"]))')/$($T -c "select array_length(event_ids, 1) || ' ' || array_length(official_game_ids, 1) || ' ' || event_scope from schedule_shares where token_hash = encode(extensions.digest('$TOK_SEL', 'sha256'), 'hex')")" "[('official', 'af'), ('practice', '${S2: -2}')]/1 1 2"
TOK_OFF=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$GO']::uuid[])")
check "予定を選んだリンク: 公式戦だけを選ぶと、練習は含めない" "$(as_anon "select get_shared_schedule('$TOK_OFF')" | python3 -c 'import json,sys; print([x["kind"] for x in json.load(sys.stdin)["events"]])')/$(as_anon "select save_shared_attendance('$TOK_OFF', '$S1', '$P2', 'yes', \$k\$$(key_s $S1)\$k\$)" | st)" "['official']/out_of_scope"
check "発行: スクリメージ・他チームの公式戦・期間外の予定は選べない" "$(as_user $UA "select create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$G1']::uuid[])" | err '選んだ予定が')/$(as_user $UA "select create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$GBO']::uuid[])" | err '選んだ予定が')" "選んだ予定が/選んだ予定が"
TOK_PR=$(as_user $UA "select token from create_schedule_share('$A', array['attendance','availability'], current_date, current_date + 6, array['$S2']::uuid[])")
check "予定を選んだリンク: 練習だけを選ぶと、公式戦は含めない" "$(as_anon "select get_shared_schedule('$TOK_PR')" | python3 -c 'import json,sys; print([x["kind"] for x in json.load(sys.stdin)["events"]])')" "['practice']"
TOK_RO=$(as_user $UA "select token from create_schedule_share('$A', array['events'], current_date, current_date + 6)")
check "閲覧専用リンク: 予定は表示するが回答はできない" "$(as_anon "select get_shared_schedule('$TOK_RO', '$P1')" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d["events"]), "member" in d)')/$(as_anon "select save_shared_attendance('$TOK_RO', '$GO', '$P1', 'yes', \$k\$$(key_g $GO)\$k\$)" | st)" "6 False/forbidden"
check "共有: リンクを開いても auth.users・team_members は増えない" "$($T -c "select (select count(*) from auth.users) || '/' || (select count(*) from team_members)")" "$before_users"
check "実行権限: 共有リンクの関数は039と同じ(PUBLIC/anon/authenticated/service_role)" "$($T -c "select string_agg(p.proname || ':' || (exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'))::int || has_function_privilege('anon', p.oid, 'execute')::int || has_function_privilege('authenticated', p.oid, 'execute')::int || has_function_privilege('service_role', p.oid, 'execute')::int || p.prosecdef::int, ' ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('create_schedule_share','list_schedule_shares','manage_schedule_share','get_shared_schedule','save_shared_availability','save_shared_attendance')")" "create_schedule_share:00101 get_shared_schedule:01101 list_schedule_shares:00101 manage_schedule_share:00101 save_shared_attendance:01101 save_shared_availability:01101"
check "実行権限: 新しい内部の関数は anon・authenticated・service_role から実行できない" "$($T -c "select bool_or(has_function_privilege(r, f, 'execute')) from unnest(array['anon','authenticated','service_role']) r, unnest(array['app_private.practice_session_for(uuid, date, text, time, time)'::regprocedure, 'app_private.games_practice_session()'::regprocedure, 'app_private.practice_session_date_sync()'::regprocedure, 'app_private.backfill_practice_sessions()'::regprocedure, 'app_private.event_belongs_to_team(uuid, text, uuid)'::regprocedure, 'app_private.event_attendance_validate()'::regprocedure, 'app_private.schedule_share_events(public.schedule_shares)'::regprocedure, 'app_private.practice_session_key(public.practice_sessions)'::regprocedure, 'app_private.purge_expired_schedule_data(date, text)'::regprocedure, 'app_private.count_expired_schedule_data(date)'::regprocedure]) f")" "f"
check "実行権限: security definer の関数はすべて search_path が空" "$($T -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prosecdef and n.nspname in ('public','app_private') and (p.proname like '%practice_session%' or p.proname like '%event_attendance%' or p.proname like '%team_event%' or p.proname like '%shared%' or p.proname like '%schedule_share%') and coalesce(array_to_string(p.proconfig, ','), '') <> 'search_path=\"\"'")" "0"
check "緊急停止(039の運用SQL): 練習・公式戦の出欠の共有も止まる" "$($P -f supabase/ops/039_disable_share_links.sql > /dev/null; as_anon "select save_shared_attendance('$TOK', '$GO', '$P1', 'yes', 'x')" | err 'permission denied')" "permission denied"
$P -f supabase/ops/039_enable_share_links.sql > /dev/null

# ----- 保存期間 -----
$P <<SQL
insert into practice_sessions(id, team_id, session_date) values ('99999999-0000-0000-0000-000000000001', '$A', current_date + 50), ('99999999-0000-0000-0000-000000000002', '$A', current_date + 51);
insert into games(id, team_id, game_type, tournament_id, game_date) values ('99999999-0000-0000-0000-0000000000f1', '$A', 'official', '$TOUR', current_date + 50);
-- 開催前に回答し(保存期間内)、その後で開催日を1年以上前に移す
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
 select '$A', 'practice', s.id, '$P1', 'yes', app_private.practice_session_key(s) from practice_sessions s where s.id::text like '99999999%';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
 select '$A', 'official', g.id, '$P1', 'yes', app_private.schedule_key_of(g) from games g where g.id = '99999999-0000-0000-0000-0000000000f1';
update practice_sessions set session_date = current_date - 400 where id = '99999999-0000-0000-0000-000000000001';
update practice_sessions set session_date = current_date - 364 where id = '99999999-0000-0000-0000-000000000002';
update games set game_date = current_date - 400 where id = '99999999-0000-0000-0000-0000000000f1';
SQL
check "保存期間: 件数確認に、1年を過ぎた練習・公式戦の出欠を含める" "$($T -c "select attendance_rows from app_private.count_expired_schedule_data(current_date)")" "2"
r=$($T -c "select app_private.purge_expired_schedule_data(current_date, 'test')")
check "保存期間: 1年を過ぎた練習・公式戦の出欠だけを削除し、練習・公式戦(記録本体)は残す" "$(echo "$r" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], d["event_attendance_deleted"], d["attendance_deleted"])')/$($T -c "select count(*) from event_attendance where event_id::text like '99999999%'")/$($T -c "select count(*) from practice_sessions where id::text like '99999999%'")/$($T -c "select count(*) from games where id::text like '99999999%'")" "ok 2 2/1/2/1"
check "保存期間: 実行記録に削除件数が残る" "$($T -c "select attendance_deleted from schedule_retention_runs order by ran_at desc limit 1")" "2"
check "保存期間の状況確認SQL: pg_cron が未インストールでもエラーにならない" "$($X -f supabase/ops/040_retention_status.sql | cut -d'|' -f1-2)" "f|"
check "保存期間: 040は自動削除のジョブを登録しない" "$(grep -ciE 'cron\.(schedule|unschedule)|create extension' $M040)" "0"

# ----- ロールバック(緊急停止中に実行しても停止したまま。データは残す) -----
answers_before=$($T -c "select count(*) from event_attendance")
scope_before="all:$(nev $TOK) off:$(nev $TOK_OFF) pr:$(nev $TOK_PR) both:$(nev $TOK_SEL) ro:$(nev $TOK_RO)"
sessions_before=$($T -c "select count(*) from practice_sessions")
$P -f supabase/ops/039_disable_share_links.sql > /dev/null
$P -f $R040 2>&1 | grep -v NOTICE
check "ロールバック(緊急停止中): 共有は止まったまま" "$(stopped)" "t"
$P -f supabase/ops/039_enable_share_links.sql > /dev/null
$P -f $R040 2>&1 | grep -v NOTICE
check "ロールバック(稼働中): 共有は稼働したまま(実行権限を変えない)" "$(stopped)" "f"
check "ロールバック: 練習・新しい出欠・メニューとの対応は残る(新しく記録したデータを失わない)" "$($T -c "select count(*) from practice_sessions")/$($T -c "select count(*) from event_attendance")/$($T -c "select count(*) > 0 from games where practice_session_id is not null")" "$sessions_before/$answers_before/t"
check "ロールバック: 共有リンクの関数は039の定義に戻り、保存期間の関数は新しい出欠も削除する定義のまま" "$($T -c "select (pg_get_functiondef('public.get_shared_schedule(text, uuid)'::regprocedure) like '%schedule_share_games%') || ' ' || (pg_get_functiondef('app_private.purge_expired_schedule_data(date, text)'::regprocedure) like '%event_attendance%')")" "true true"
check "ロールバック: 039以前のアプリのSCHEDULEがメニュー単位の出欠を保存できる" "$(as_user $UA "insert into practice_attendance(team_id, game_id, player_id, response) values ('$A', '$G4', '$P1', 'yes') returning response")" "yes"
check "ロールバック: 039の共有リンク(スクリメージ単位)が使える" "$(as_anon "select get_shared_schedule('$TOK_OLD')" | python3 -c 'import json,sys; print([e["id"][-2:] for e in json.load(sys.stdin)["events"]])')" "['a1']"
check "ロールバック: 040以降に発行したリンクは、039の関数では予定が一致せず範囲は広がらない" "$(as_anon "select get_shared_schedule('$TOK_SEL')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')" "0"
check "[再レビュー2] ロールバック中: 040以降のリンク(全予定・公式戦だけ・練習だけ・両方・閲覧専用)は予定を表示しない" "all:$(nev $TOK) off:$(nev $TOK_OFF) pr:$(nev $TOK_PR) both:$(nev $TOK_SEL) ro:$(nev $TOK_RO)" "all:0 off:0 pr:0 both:0 ro:0"
check "[再レビュー2] ロールバック中: 040以降のリンクの本人の回答一覧も返さない" "$(as_anon "select get_shared_schedule('$TOK', '$P1')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["member"]["attendance"]))')" "0"
check "[再レビュー2] ロールバック中: 公式戦だけ・全予定のリンクで、期間内のスクリメージへの回答は拒否する" "$(as_anon "select save_shared_attendance('$TOK_OFF', '$G1', '$P2', 'yes', \$k\$$(key_g $G1)\$k\$)" | st)/$(as_anon "select save_shared_attendance('$TOK', '$G1', '$P2', 'yes', \$k\$$(key_g $G1)\$k\$)" | st)/$(as_anon "select save_shared_attendance('$TOK_PR', '$G4', '$P2', 'yes', \$k\$$(key_g $G4)\$k\$)" | st)" "out_of_scope/out_of_scope/out_of_scope"
check "[再レビュー2] ロールバック中: 040以降のリンクでも参加可能時間はリンクの範囲内で保存できる(範囲外は拒否)" "$(as_anon "select save_shared_availability('$TOK', '$P2', jsonb_build_array(jsonb_build_object('date', current_date + 2, 'hour_mask', 7)))" | st)/$(as_anon "select save_shared_availability('$TOK', '$P2', jsonb_build_array(jsonb_build_object('date', current_date + 30, 'hour_mask', 7)))" | st)" "ok/out_of_scope"
check "[再レビュー2] ロールバック中: 039以前のリンクは039の範囲のまま(選んだスクリメージだけ)" "$(nev $TOK_OLD)/$(as_anon "select save_shared_attendance('$TOK_OLD', '$G1', '$P2', 'yes', \$k\$$(key_g $G1)\$k\$)" | st)/$(as_anon "select save_shared_attendance('$TOK_OLD', '$G2', '$P2', 'yes', \$k\$$(key_g $G2)\$k\$)" | st)" "1/ok/out_of_scope"
# ロールバック中のアプリの操作(039以前のアプリ): 練習を指定しないスクリメージの作成・メニューの開催日の変更・メニューの削除・共有リンクの発行
RBG=$(as_user $UA "insert into games(team_id, game_type, game_date) values ('$A', 'practice', current_date + 40) returning coalesce(practice_session_id::text, 'null') || ' ' || id")
check "ロールバック中: 練習の自動の割り当ては止まる(039以前のアプリと同じ動き)" "$(echo "$RBG" | cut -d' ' -f1)" "null"
RBG_ID=$(echo "$RBG" | cut -d' ' -f2)
as_user $UA "update games set game_date = current_date + 41 where id = '$G6'" >/dev/null
as_user $UA "delete from games where id = '$G5'" >/dev/null
TOK_RB=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6)")
check "ロールバック中: 開催日を変えたメニューは、古い練習の参照が残る(再適用で整える)" "$($T -c "select practice_session_id = '$S3' from games where id = '$G6'")" "t"
check "ロールバック中: 保存期間の削除処理は新しい出欠も対象にする" "$($T -c "select attendance_rows >= 0 from app_private.count_expired_schedule_data(current_date)")/$($T -c "select pg_get_functiondef('app_private.purge_expired_schedule_data(date, text)'::regprocedure) like '%event_attendance%'")" "t/t"

# ----- 再適用: ロールバック中の変更を整え、重複・誤った紐づけをしない -----
$P -f $M040 2>&1 | grep -v NOTICE
check "再適用: ロールバック中に作られたスクリメージは、その日の練習に入る" "$($T -c "select s.session_date = current_date + 40 from games g join practice_sessions s on s.id = g.practice_session_id where g.id = '$RBG_ID'")" "t"
check "再適用: ロールバック中に開催日を変えたメニューは、新しい日の練習へ移る(古い練習は残る)" "$($T -c "select s.session_date = current_date + 41 from games g join practice_sessions s on s.id = g.practice_session_id where g.id = '$G6'")/$($T -c "select count(*) from practice_sessions where id = '$S3'")" "t/1"
check "再適用: 開催日・チームが練習と合わないメニュー・練習に入った公式戦はない" "$($T -c "select count(*) from games g left join practice_sessions s on s.id = g.practice_session_id where (g.game_type in ('practice','shooting') and (s.id is null or s.session_date <> g.game_date or s.team_id <> g.team_id)) or (g.game_type = 'official' and g.practice_session_id is not null)")" "0"
check "再適用: 練習は重複しない(同じチーム・同じ日の新しい練習は1つだけ)" "$($T -c "select count(*) from practice_sessions where team_id = '$A' and session_date = current_date + 40")" "1"
check "再適用: 新しい出欠はそのまま残る" "$($T -c "select count(*) from event_attendance")" "$answers_before"
check "再適用: ロールバック中に039の関数で発行したリンクは039以前の形(予定は表示されない)" "$($T -c "select event_scope from schedule_shares where token_hash = encode(extensions.digest('$TOK_RB', 'sha256'), 'hex')")/$(as_anon "select get_shared_schedule('$TOK_RB')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')" "1/0"
check "再適用: 040以降のリンクは再び使える" "$(as_anon "select get_shared_schedule('$TOK_SEL')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')" "2"
check "[再レビュー2] 再適用: 040以降のリンクは元の範囲で使える(全予定・公式戦だけ・練習だけ・両方・閲覧専用)" "all:$(nev $TOK) off:$(nev $TOK_OFF) pr:$(nev $TOK_PR) both:$(nev $TOK_SEL) ro:$(nev $TOK_RO)" "$scope_before"
check "[再レビュー2] 再適用: 039以前のリンクは予定を持たない(新旧の範囲を混同しない)" "$(nev $TOK_OLD)/$(as_anon "select save_shared_attendance('$TOK_OLD', '$S1', '$P2', 'yes', \$k\$$(key_s $S1)\$k\$)" | st)" "0/out_of_scope"

# ----- [再レビュー1] 運用SQL: Tokyo Comets のメニュー単位の出欠を削除(承認後に実行。チームIDは実行時に指定する) -----
legacy_rows=$($T -c "select count(*) from practice_attendance where team_id = '$A'")
others_before=$($T -c "select (select count(*) from player_availability) || '/' || (select count(*) from event_attendance) || '/' || (select count(*) from games) || '/' || (select count(*) from stat_events) || '/' || (select count(*) from shooting_entries)")
check "[再レビュー1] 運用SQL: チームIDを書き換えずに実行すると止まる" "$($X -f supabase/ops/040_delete_test_practice_attendance.sql 2>&1 | err 'チームIDを指定してください')" "チームIDを指定してください"
check "[再レビュー1] 運用SQL: Tokyo Comets のテスト専用チームでないチームIDでは止まる" "$(ops06 $B delete | err 'Tokyo Comets の開発・テスト専用チームではありません')" "Tokyo Comets の開発・テスト専用チームではありません"
$T -c "update team_attributes set is_test_team = false where team_id = '$A'" >/dev/null
check "[再レビュー1] 運用SQL: 名前が Tokyo Comets でもテスト専用チームでなければ止まる" "$(ops06 $A delete | err 'Tokyo Comets の開発・テスト専用チームではありません')" "Tokyo Comets の開発・テスト専用チームではありません"
$T -c "update team_attributes set is_test_team = true where team_id = '$A'" >/dev/null
legacy_insert $B $GB $PB
check "[再レビュー1] 運用SQL: ほかのチームの出欠があるときは、何も削除せずに止まる" "$(ops06 $A delete | err 'ほかのチームの出欠が 1 件あります')/$($T -c "select count(*) from practice_attendance where team_id = '$A'")" "ほかのチームの出欠が 1 件あります/$legacy_rows"
$T -c "delete from practice_attendance where team_id = '$B'" >/dev/null
legacy_insert $A $GO $P1
check "[再レビュー1] 運用SQL: 公式戦・別チームの試合を参照する出欠があれば止まる" "$(ops06 $A delete | err '別チーム・公式戦の試合や別チームの選手を参照する出欠が 1 件')/$($T -c "select count(*) from practice_attendance where team_id = '$A'")" "別チーム・公式戦の試合や別チームの選手を参照する出欠が 1 件/$((legacy_rows + 1))"
$T -c "delete from practice_attendance where game_id = '$GO'" >/dev/null
( $T -c "begin; lock table practice_attendance in row exclusive mode; select pg_sleep(7); commit;" >/dev/null ) &
sleep 0.7
check "[再レビュー1] 運用SQL: 確認から削除までの間に別の書き込みが進行中なら、待った後に止まり削除しない(競合)" "$(ops06 $A delete | err 'lock timeout')/$($T -c "select count(*) from practice_attendance where team_id = '$A'")" "lock timeout/$legacy_rows"
wait
check "[再レビュー1] 運用SQL(dry_run): 削除対象の件数を表示し、何も削除しない" "$(ops06 $A dry_run | tail -1 | cut -d'|' -f1-5)/$($T -c "select count(*) from practice_attendance where team_id = '$A'")" "Tokyo Comets|dry_run|$legacy_rows|0|$legacy_rows/$legacy_rows"
check "[再レビュー1] 運用SQL(delete): 対象件数だけ削除し、残り0件" "$(ops06 $A delete | tail -1 | cut -d'|' -f1-5)" "Tokyo Comets|delete|$legacy_rows|$legacy_rows|0"
check "[再レビュー1] 運用SQL: 参加可能時間・新しい出欠・試合・スタッツ・シュート記録は削除しない" "$($T -c "select (select count(*) from player_availability) || '/' || (select count(*) from event_attendance) || '/' || (select count(*) from games) || '/' || (select count(*) from stat_events) || '/' || (select count(*) from shooting_entries)")" "$others_before"

# ----- 完全な削除(元に戻せない操作。ロールバックの後にだけ実行できる) -----
check "完全な削除: ロールバックの前には実行できない" "$($P -f $D040 2>&1 | err '先に 040_practice_sessions_rollback.sql')" "先に 040_practice_sessions_rollback.sql"
$P -f $R040 2>&1 | grep -v NOTICE
check "[再レビュー1] 運用SQL: ロールバック中は実行できない" "$(ops06 $A dry_run | err '040が正常に適用された状態でのみ実行できます')" "040が正常に適用された状態でのみ実行できます"
$P -f $D040 2>&1 | grep -v NOTICE
schema > /tmp/ps_schema_after.sql
check "[再レビュー2] 完全な削除の後: 040以降のリンクは無効化され、使えない(全予定・公式戦だけ・練習だけ・両方・閲覧専用)" "all:$(nev $TOK) off:$(nev $TOK_OFF) pr:$(nev $TOK_PR) both:$(nev $TOK_SEL) ro:$(nev $TOK_RO)" "all:revoked off:revoked pr:revoked both:revoked ro:revoked"
check "[再レビュー2] 完全な削除の後: 040以降のリンクでは参加可能時間・出欠も保存できない" "$(as_anon "select save_shared_availability('$TOK', '$P2', jsonb_build_array(jsonb_build_object('date', current_date + 2, 'hour_mask', 7)))" | st)/$(as_anon "select save_shared_attendance('$TOK_OFF', '$G1', '$P2', 'yes', \$k\$$(key_g $G1)\$k\$)" | st)" "revoked/revoked"
check "[再レビュー2] 完全な削除の後: 039以前のリンク・ロールバック中に発行したリンクは039の範囲で使える" "$(nev $TOK_OLD)/$(as_anon "select get_shared_schedule('$TOK_RB')" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], all(e["game_type"] in ("practice","shooting") for e in d["events"]))')" "1/ok True"
check "完全な削除: スキーマが040適用前と一致する" "$(diff /tmp/ps_schema_before.sql /tmp/ps_schema_after.sql > /dev/null && echo same || (diff /tmp/ps_schema_before.sql /tmp/ps_schema_after.sql | head -5))" "same"
check "完全な削除: 既存のスクリメージ・シューティング・公式戦とその記録は残る" "$($T -c "select (select count(*) from games where id in ('$G1','$G2','$G3','$G4','$G6','$GO','$GO2','$GB','$GC')) || '/' || (select count(*) from stat_events where game_id in ('$G1','$GO','$GB')) || '/' || (select count(*) from shooting_entries)")" "9/6/2"

echo "TOTAL $total / FAIL $fail"
[ $fail = 0 ] && echo "PRACTICE_SESSIONS: すべてPASS" || echo "PRACTICE_SESSIONS: FAILあり"
