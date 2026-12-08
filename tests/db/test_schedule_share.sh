#!/bin/bash
# migration 039(スケジュール共有リンク)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   確認: ログインしない(anon)リンク経由の閲覧・保存の範囲、無効化・期限切れ・機能利用権限の失効、呼び出し回数の上限、
#         不正なリクエスト、ユーザー・所属が増えないこと、トークンの平文を保存しないこと、保存期間との整合、ロールバック、
#         予定の変更と出欠の回答の競合、共有期間外の予定、回答期限と有効期限、発行数の上限、実行権限、緊急停止
#   M039=<ファイル> R039=<ファイル> で、別の版の039を検証できる(修正前の版で、指摘された問題を再現するときに使う)
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=share_test
M039=${M039:-supabase/migrations/039_schedule_share.sql}
R039=${R039:-supabase/rollbacks/039_schedule_share_rollback.sql}
export PGTZ=Asia/Tokyo   # current_date を日本時間の日付にする(共有の期間・期限は日本時間で判定する)
cd "$REPO"
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA"
bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in 036_practice_schedule 037_paid_features 038_schedule_retention; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
schema() { pg_dump -h 127.0.0.1 -p $PGPORT -U postgres -d $DB --schema-only --no-owner | grep -v '^--' | grep -v '^$' | grep -v '^\\\(un\)\?restrict'; }
schema > /tmp/share_schema_before.sql
$P -f $M039 2>&1 | grep -v NOTICE
fail=0
total=0
check() { total=$((total+1)); if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=$((fail+1)); fi; }

A=aaaaaaaa-0000-0000-0000-000000000000   # 機能利用権限あり
B=bbbbbbbb-0000-0000-0000-000000000000   # 機能利用権限あり(別チーム)
C=cccccccc-0000-0000-0000-000000000000   # 機能利用権限なし
UA=00000000-0000-0000-0000-0000000000a1  # Aのメンバー
UB=00000000-0000-0000-0000-0000000000b1  # Bのメンバー
PA1=aaaaaaaa-0000-0000-0000-0000000000a1; PA2=aaaaaaaa-0000-0000-0000-0000000000a2; PAG=aaaaaaaa-0000-0000-0000-0000000000a9
PB1=bbbbbbbb-0000-0000-0000-0000000000b1
GA1=00000000-0000-0000-0000-00000000aa01; GA2=00000000-0000-0000-0000-00000000aa02; GA3=00000000-0000-0000-0000-00000000aa03
GAO=00000000-0000-0000-0000-00000000aa0f; GB1=00000000-0000-0000-0000-00000000bb01; GOLD=aaaaaaaa-2222-0000-0000-000000000000
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B'), ('$C', 'TEAM C');
insert into auth.users(id) values ('$UA'), ('$UB');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UB'), ('$C', '$UA');
insert into tournaments(id, team_id, name) values ('aaaaaaaa-1111-0000-0000-000000000000', '$A', '大会');
insert into games(id, team_id, game_type, game_date, status) values ('$GOLD', '$A', 'practice', current_date - 400, 'final');
insert into players(id, team_id, name, number) values ('$PA1', '$A', 'A1', 1), ('$PA2', '$A', 'A2', 2), ('$PB1', '$B', 'B1', 1);
insert into players(id, team_id, name, guest_game_id) values ('$PAG', '$A', 'ゲスト', '$GOLD');
insert into games(id, team_id, game_type, tournament_id, game_date, start_time, end_time, location, status) values
 ('$GA1', '$A', 'practice', null, current_date + 1, '19:00', '21:00', ' 高円寺体育館 ', 'scheduled'),
 ('$GA2', '$A', 'shooting', null, current_date + 2, null, null, null, 'scheduled'),
 ('$GA3', '$A', 'practice', null, current_date + 3, '10:00', '12:00', '　区民体育館　', 'scheduled'),
 ('$GAO', '$A', 'official', 'aaaaaaaa-1111-0000-0000-000000000000', current_date + 1, null, null, null, 'scheduled'),
 ('$GB1', '$B', 'practice', null, current_date + 1, '10:00', '12:00', null, 'scheduled');
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
-- ほかのメンバー(A2)の回答(リンクからは返らないことの確認用)
insert into player_availability(team_id, player_id, date, hour_mask) values ('$A', '$PA2', current_date + 1, 255);
insert into practice_attendance(team_id, game_id, player_id, response, schedule_key) values ('$A', '$GA1', '$PA2', 'yes', 'k');
SQL

as_user() { $T -c "set role authenticated; set request.jwt.claims = '{\"sub\":\"$1\"}'; $2" 2>&1; }
as_anon() { $T -c "set role anon; set request.jwt.claims = ''; $1" 2>&1; }
err() { grep -o "$1" | head -1; }
# 共有用の関数の結果 { status } の status だけを取り出す
st() { python3 -c 'import json,sys; t=sys.stdin.read().strip(); print(json.loads(t).get("status") if t.startswith("{") else t)'; }
counts() { $T -c "select (select count(*) from auth.users) || '/' || (select count(*) from team_members)"; }
key_of() { $T -c "select app_private.schedule_key_of(g) from games g where g.id = '$1'"; }   # 予定の現在の schedule_key
# 出欠の保存: att <トークン> <予定> <選手> <回答(SQLの値)> [schedule_key(省略時は予定の現在の値)]
#   (修正前の版の039には schedule_key の引数が無いため、その場合は4引数で呼ぶ)
ATT5=$($T -c "select to_regprocedure('public.save_shared_attendance(text, uuid, uuid, text, text)') is not null")
att() {
  local key=${5-$(key_of $2)}
  if [ "$ATT5" = "t" ]; then as_anon "select save_shared_attendance('$1', '$2', '$3', $4, \$k\$$key\$k\$)"
  else as_anon "select save_shared_attendance('$1', '$2', '$3', $4)"; fi
}
before_counts=$(counts)
D3=$($T -c "select (current_date + 3)::text")

# ----- 発行(メンバー用) -----
out=$(as_user $UA "select id || ' ' || token from create_schedule_share('$A', array['availability','attendance','availability'], current_date, current_date + 6, null, '今週', current_date + 3)")
SID=$(echo "$out" | cut -d' ' -f1); TOK=$(echo "$out" | cut -d' ' -f2)
check "発行: トークンは43文字のbase64url" "$(echo "$TOK" | grep -cE '^[A-Za-z0-9_-]{43}$')" "1"
check "発行: 内容の重複は1つにまとめて保存する" "$($T -c "select array_to_string(kinds, ',') from schedule_shares where id = '$SID'")" "attendance,availability"
check "発行: DBにはトークンの平文を保存しない(ハッシュのみ)" "$($T -c "select count(*) from schedule_shares s where s::text like '%$TOK%'")/$($T -c "select (token_hash = encode(extensions.digest('$TOK', 'sha256'), 'hex'))::text from schedule_shares where id = '$SID'")" "0/true"
check "発行: 有効期限 = 終了日か回答期限の遅い方の7日後の終わり(日本時間)" "$($T -c "select expires_at = ((current_date + 6 + 8)::timestamp at time zone 'Asia/Tokyo') from schedule_shares where id = '$SID'")" "t"
check "発行: メンバーでないチームでは発行できない" "$(as_user $UB "select create_schedule_share('$A', array['events'], current_date, current_date)" | err 'スケジュールを共有できません')" "スケジュールを共有できません"
check "発行: 機能利用権限のないチームでは発行できない" "$(as_user $UA "select create_schedule_share('$C', array['events'], current_date, current_date)" | err 'スケジュールを共有できません')" "スケジュールを共有できません"
check "発行: anonは発行できない" "$(as_anon "select create_schedule_share('$A', array['events'], current_date, current_date)" | err 'permission denied')" "permission denied"
check "発行: 63日以上の期間は発行できない" "$(as_user $UA "select create_schedule_share('$A', array['events'], current_date, current_date + 62)" | err '62日まで')" "62日まで"
check "発行: 有効期限が発行から120日を超える設定は発行できない" "$(as_user $UA "select create_schedule_share('$A', array['events'], current_date + 100, current_date + 113)" | err '120日を超える')" "120日を超える"
check "発行: 有効期限がちょうど120日以内なら発行できる" "$(as_user $UA "select count(*) from create_schedule_share('$A', array['events'], current_date + 100, current_date + 112)")" "1"
check "発行: 他チームの予定は選べない" "$(as_user $UA "select create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$GB1']::uuid[])" | err '練習予定')" "練習予定"
check "発行: 公式試合は選べない" "$(as_user $UA "select create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$GAO']::uuid[])" | err '練習予定')" "練習予定"
check "発行: 内容が空・不明だと発行できない" "$(as_user $UA "select create_schedule_share('$A', array['stats'], current_date, current_date)" | err '共有する内容')" "共有する内容"

# ----- [指摘3] 回答期限とリンクの有効期限 -----
check "[指摘3] 回答期限: 共有期間の終了日より後にも設定できる" "$(as_user $UA "select count(*) from create_schedule_share('$A', array['availability'], current_date, current_date + 1, null, '', current_date + 10)")" "1"
check "[指摘3] 回答期限が終了日より後: 有効期限は回答期限の7日後の終わり" "$($T -c "select expires_at = ((current_date + 10 + 8)::timestamp at time zone 'Asia/Tokyo') from schedule_shares where deadline = current_date + 10")" "t"
check "[指摘3] 回答期限: 今日より前は設定できない" "$(as_user $UA "select create_schedule_share('$A', array['availability'], current_date, current_date + 1, null, '', current_date - 1)" | err '今日以降')" "今日以降"
check "[指摘3] 回答期限の7日後が発行から120日を超える設定は発行できない" "$(as_user $UA "select create_schedule_share('$A', array['availability'], current_date, current_date + 1, null, '', current_date + 113)" | err '120日を超える')" "120日を超える"
check "[指摘3] 発行時点で有効期限が過ぎている設定は発行できない(終了日が20日前・回答期限なし)" "$(as_user $UA "select create_schedule_share('$A', array['availability'], current_date - 21, current_date - 20)" | err 'すでに過ぎる')" "すでに過ぎる"
check "[指摘3] 終了日が過ぎていても、回答期限が先なら発行できる(有効期限は回答期限から)" "$(as_user $UA "select count(*) from create_schedule_share('$A', array['availability'], current_date - 21, current_date - 20, null, '', current_date + 2)")" "1"
check "[指摘3] DB制約: 有効期限は計算式と一致しなければ保存できない" "$($T -c "insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, expires_at) values ('$A', repeat('e', 64), array['events'], current_date, current_date, now() + interval '30 days')" 2>&1 | err 'check constraint')" "check constraint"
$P -c "delete from schedule_shares where team_id = '$A' and id <> '$SID'"

# ----- 閲覧(リンク用・anon) -----
j=$(as_anon "select get_shared_schedule('$TOK')")
check "閲覧(anon): 有効なリンクは status=ok・チーム名・期間" "$(echo "$j" | python3 -c 'import json,sys; d=json.load(sys.stdin); s=d["share"]; print(d["status"], s["team_name"], s["title"], s["deadline"] is not None)')" "ok TEAM A 今週 True"
check "閲覧: 対象の予定は期間内のそのチームの練習・シューティングだけ(公式試合・他チームは含めない)" "$(echo "$j" | python3 -c 'import json,sys; print(",".join(sorted(e["id"][-4:] for e in json.load(sys.stdin)["events"])))')" "aa01,aa02,aa03"
check "閲覧: メンバーの選択肢はゲストを含まない(名前・背番号・ポジションのみ)" "$(echo "$j" | python3 -c 'import json,sys; r=json.load(sys.stdin)["roster"]; print(len(r), sorted(r[0].keys()))')" "2 ['id', 'name', 'number', 'position']"
check "閲覧: メンバーを指定しなければ回答は返さない" "$(echo "$j" | python3 -c 'import json,sys; print("member" in json.load(sys.stdin))')" "False"
check "[指摘4] 閲覧: 返す項目は画面の表示に使うものだけ(共有の設定・予定・選択肢)" "$(echo "$j" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(sorted(d.keys()), sorted(d["share"].keys()), sorted(d["events"][0].keys()))')" "['events', 'roster', 'share', 'status'] ['deadline', 'end_date', 'id', 'kinds', 'start_date', 'team_id', 'team_name', 'title'] ['end_time', 'game_date', 'game_type', 'id', 'location', 'opponent_name', 'start_time']"
j2=$(as_anon "select get_shared_schedule('$TOK', '$PA1')")
check "閲覧: 指定した1人の回答だけを返す(ほかのメンバーの回答・人数を含めない)" "$(echo "$j2" | python3 -c 'import json,sys; d=json.load(sys.stdin); m=d["member"]; print(m["player_id"][-2:], len(m["availability"]), len(m["attendance"]), "aa'"$PA2"'"[2:] in json.dumps(m), sorted(d.keys()))')" "a1 0 0 False ['events', 'member', 'roster', 'share', 'status']"
check "閲覧: 他チームの選手を指定しても回答は返さない" "$(as_anon "select get_shared_schedule('$TOK', '$PB1')" | python3 -c 'import json,sys; print("member" in json.load(sys.stdin))')" "False"

# ----- 保存(リンク用・anon) -----
check "保存(anon): 期間内の参加可能時間を保存できる" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 3), jsonb_build_object('date', current_date + 2, 'hour_mask', 0)))")" '{"saved": 2, "status": "ok"}'
check "保存: 同じ日付が重なる場合は後の値(null を明示した取り消しも保存できる)" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 3, 'hour_mask', 1), jsonb_build_object('date', current_date + 3, 'hour_mask', null)))" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("saved"))')/$($T -c "select coalesce(hour_mask::text, 'null') from player_availability where player_id = '$PA1' and date = current_date + 3")" "1/null"
check "保存: DBの値(0=参加できる時間なし と 3)" "$($T -c "select string_agg(hour_mask::text, ',' order by date) from player_availability where player_id = '$PA1' and hour_mask is not null")" "3,0"
check "保存: 保存した回答は閲覧で返る(本人の分)" "$(as_anon "select get_shared_schedule('$TOK', '$PA1')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["member"]["availability"]))')" "2"
check "保存: 期間外の日付は拒否" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 7, 'hour_mask', 3)))" | st)" "out_of_scope"
check "保存: 他チームの選手は拒否" "$(as_anon "select save_shared_availability('$TOK', '$PB1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 3)))" | st)" "forbidden"
check "保存: ゲスト選手は拒否" "$(as_anon "select save_shared_availability('$TOK', '$PAG', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 3)))" | st)" "forbidden"
check "保存: 範囲外の値(24時間分を超えるビット)は拒否" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 16777216)))" | st)" "out_of_scope"
check "保存: 63日分以上・空・配列以外は拒否" "$(as_anon "select save_shared_availability('$TOK', '$PA1', (select jsonb_agg(jsonb_build_object('date', current_date, 'hour_mask', 1)) from generate_series(1, 63)))" | st)/$(as_anon "select save_shared_availability('$TOK', '$PA1', '{}'::jsonb)" | st)" "invalid_request/invalid_request"
# [指摘4] hour_mask のキーが無い不正なリクエストを、null を明示した取り消しと区別する
$P -c "update player_availability set hour_mask = 5 where player_id = '$PA1' and date = current_date + 3"
check "[指摘4] hour_mask のキーが無い保存は不正なリクエストとして拒否し、既存の値を消さない" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 3)))" | st)/$($T -c "select hour_mask from player_availability where player_id = '$PA1' and date = current_date + 3")" "invalid_request/5"
check "[指摘4] 知らないキーを含む保存・date が文字列でない保存も拒否" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 3, 'hour_mask', 1, 'player_id', '$PA2')))" | st)/$(as_anon "select save_shared_availability('$TOK', '$PA1', '[{\"date\": 20261201, \"hour_mask\": 1}]'::jsonb)" | st)" "invalid_request/invalid_request"
check "[指摘4] null を明示した取り消しは保存される" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 3, 'hour_mask', null)))" | st)/$($T -c "select coalesce(hour_mask::text, 'null') from player_availability where player_id = '$PA1' and date = current_date + 3")" "ok/null"

check "出欠(anon): 対象の予定に回答でき、schedule_keyはDBで作る(アプリと同じ形式)" "$(att $TOK $GA1 $PA1 "'maybe'" | st)/$($T -c "select response || ' ' || schedule_key = 'maybe ' || (current_date + 1)::text || '|19:00|21:00|高円寺体育館' from practice_attendance where game_id = '$GA1' and player_id = '$PA1'")" "ok/t"
check "出欠: 場所の前後の全角スペースも、アプリ(JavaScriptのtrim)と同じく取り除いて照合・保存する" "$(att $TOK $GA3 $PA1 "'yes'" "$D3|10:00|12:00|区民体育館" | st)/$($T -c "select schedule_key from practice_attendance where game_id = '$GA3' and player_id = '$PA1'")" "ok/$D3|10:00|12:00|区民体育館"
check "出欠: 取り消し(null)は schedule_key も null" "$(att $TOK $GA2 $PA1 "null" | st)/$($T -c "select coalesce(response, '-') || coalesce(schedule_key, '-') from practice_attendance where game_id = '$GA2' and player_id = '$PA1'")" "ok/--"
check "出欠: 公式試合は拒否" "$(att $TOK $GAO $PA1 "'yes'" | st)" "out_of_scope"
check "出欠: 他チームの予定は拒否" "$(att $TOK $GB1 $PA1 "'yes'" | st)" "out_of_scope"
check "出欠: 不明な回答は拒否" "$(att $TOK $GA1 $PA1 "'maybe2'" | st)" "invalid_request"
check "出欠: 本人の回答は閲覧で返り、ほかのメンバーの回答は返らない" "$(as_anon "select get_shared_schedule('$TOK', '$PA1')" | python3 -c 'import json,sys; a=json.load(sys.stdin)["member"]["attendance"]; print(len(a), sorted(x["response"] for x in a))')" "2 ['maybe', 'yes']"

# ----- [指摘2] 予定の変更と出欠の回答の競合 -----
OLDKEY=$(key_of $GA1)
$P -c "update games set start_time = '18:00' where id = '$GA1'"
check "予定の変更後: 以前の回答の schedule_key は今の予定と一致しない(再確認待ちの判定を保つ)" "$($T -c "select pa.schedule_key = app_private.schedule_key_of(g) from practice_attendance pa join games g on g.id = pa.game_id where pa.game_id = '$GA1' and pa.player_id = '$PA1'")" "f"
check "[指摘2] 変更前の予定を見ていた画面からの回答は stale で拒否し、保存しない(変更後の予定への回答にしない)" "$(att $TOK $GA1 $PA1 "'yes'" "$OLDKEY" | st)/$($T -c "select response from practice_attendance where game_id = '$GA1' and player_id = '$PA1'")" "stale/maybe"
check "[指摘2] 最新の予定を見て回答し直すと保存され、schedule_key は変更後の予定" "$(att $TOK $GA1 $PA1 "'yes'" | st)/$($T -c "select response || ' ' || (schedule_key = app_private.schedule_key_of(g)) from practice_attendance pa join games g on g.id = pa.game_id where pa.game_id = '$GA1' and pa.player_id = '$PA1'")" "ok/yes true"
check "[指摘2] 端末から送った schedule_key はそのまま保存しない(現在の予定と一致しないものは拒否)" "$(att $TOK $GA1 $PA2 "'yes'" "偽の値" | st)/$($T -c "select schedule_key from practice_attendance where game_id = '$GA1' and player_id = '$PA2'")" "stale/k"
# (a) 予定の変更が先にロックを取る → 回答は変更の確定を待ち、変更前の予定への回答として stale で拒否される
KEY_BEFORE=$(key_of $GA1)
( $T -c "begin; update games set location = '総合体育館' where id = '$GA1'; select pg_sleep(1.5); commit;" > /dev/null ) &
sleep 0.5
r_c=$(att $TOK $GA1 $PA2 "'no'" "$KEY_BEFORE" | st)
wait
check "[指摘2] 同時実行(予定の変更が先): 変更前の予定を見た回答は、変更の確定を待って stale で拒否される" "$r_c/$($T -c "select response from practice_attendance where game_id = '$GA1' and player_id = '$PA2'")" "stale/yes"
# (b) 回答が先にロックを取る → 予定の変更は回答の確定を待つ。回答は変更前の予定への回答として残り、変更後は再確認待ちになる
KEY_BEFORE=$(key_of $GA1)
if [ "$ATT5" = "t" ]; then
  ( $T -c "begin; set local role anon; select save_shared_attendance('$TOK', '$GA1', '$PA2', 'no', \$k\$$KEY_BEFORE\$k\$); select pg_sleep(1.5); commit;" > /dev/null ) &
else
  ( $T -c "begin; set local role anon; select save_shared_attendance('$TOK', '$GA1', '$PA2', 'no'); select pg_sleep(1.5); commit;" > /dev/null ) &
fi
sleep 0.5
t0=$(date +%s%N); $T -c "update games set location = '第二体育館' where id = '$GA1'" > /dev/null; t1=$(date +%s%N)
wait
check "[指摘2] 同時実行(回答が先): 予定の変更は回答の確定を待ち、回答は変更前の予定のものとして残る(変更後は再確認待ち)" "$($T -c "select response || ' ' || (schedule_key = '$KEY_BEFORE') || ' ' || (schedule_key = app_private.schedule_key_of(g)) from practice_attendance pa join games g on g.id = pa.game_id where pa.game_id = '$GA1' and pa.player_id = '$PA2'")/$([ $(( (t1 - t0) / 1000000 )) -ge 700 ] && echo waited || echo nowait)" "no true false/waited"

# ----- [指摘1] 共有期間外の練習予定 -----
TOK_EV=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$GA2']::uuid[])")
check "予定を選んだ共有: 選んだ予定だけを返す" "$(as_anon "select get_shared_schedule('$TOK_EV')" | python3 -c 'import json,sys; print([e["id"][-4:] for e in json.load(sys.stdin)["events"]])')" "['aa02']"
check "予定を選んだ共有: 選んでいない予定には回答できない" "$(att $TOK_EV $GA1 $PA1 "'yes'" | st)" "out_of_scope"
check "出欠だけの共有: 参加可能時間は保存できない" "$(as_anon "select save_shared_availability('$TOK_EV', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 3)))" | st)" "forbidden"
check "[指摘1] 発行: 選んだ予定が共有期間外なら発行できない" "$(as_user $UA "select count(*) from create_schedule_share('$A', array['attendance'], current_date, current_date + 1, array['$GA2']::uuid[])" | err '共有する期間内にありません')" "共有する期間内にありません"
# 共有した後に、選んだ予定を共有期間外へ移す
$P -c "update games set game_date = current_date + 20 where id = '$GA2'"
check "[指摘1] 選んだ予定が共有期間外へ移されたら、閲覧の対象外になる" "$(as_anon "select get_shared_schedule('$TOK_EV')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')" "0"
check "[指摘1] 選んだ予定が共有期間外へ移されたら、回答もできない" "$(att $TOK_EV $GA2 $PA1 "'yes'" | st)/$($T -c "select coalesce(response, '-') from practice_attendance where game_id = '$GA2' and player_id = '$PA1'")" "out_of_scope/-"
check "[指摘1] 期間内の全予定の共有でも、期間外へ移された予定は対象外(本人の回答も返さない)" "$(as_anon "select get_shared_schedule('$TOK', '$PA1')" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("aa02" in json.dumps(d["events"]), "aa02" in json.dumps(d["member"]["attendance"]))')" "False False"
$P -c "update games set game_date = current_date + 2 where id = '$GA2'"
check "[指摘1] 期間内に戻すと、また対象になる" "$(as_anon "select get_shared_schedule('$TOK_EV')" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["events"]))')" "1"

# 閲覧専用(練習予定だけ)
TOK_RO=$(as_user $UA "select token from create_schedule_share('$A', array['events'], current_date, current_date + 6)")
check "閲覧専用: 予定は返し、メンバーの選択肢は返さない" "$(as_anon "select get_shared_schedule('$TOK_RO', '$PA1')" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d["events"]), len(d["roster"]), "member" in d)')" "3 0 False"
check "閲覧専用: 参加可能時間を保存できない" "$(as_anon "select save_shared_availability('$TOK_RO', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 3)))" | st)" "forbidden"
check "閲覧専用: 出欠を保存できない" "$(att $TOK_RO $GA1 $PA1 "'yes'" | st)" "forbidden"

# 保存期間を過ぎた日付は、古いリンクからも作り直せない(発行では作れない古い期間の共有を直接入れて確認する。回答期限で有効期限を延ばす)
OLD_TOK=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
$P -c "insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, deadline, expires_at) values ('$A', encode(extensions.digest('$OLD_TOK', 'sha256'), 'hex'), array['availability','attendance'], current_date - 400, current_date - 380, current_date + 1, ((current_date + 9)::timestamp at time zone 'Asia/Tokyo'))"
check "保存期間: 1年より前の日付には保存できない" "$(as_anon "select save_shared_availability('$OLD_TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date - 390, 'hour_mask', 3)))" | st)" "out_of_scope"
check "保存期間: 1年より前の練習予定の出欠も保存できない" "$(att $OLD_TOK $GOLD $PA1 "'yes'" | st)" "out_of_scope"

# ----- 不正なトークン -----
check "不正なトークン: 形式が違う・存在しないトークンはすべて invalid(チームの情報を返さない)" "$(as_anon "select get_shared_schedule('abc')")|$(as_anon "select get_shared_schedule('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB')")|$(as_anon "select get_shared_schedule(null)")" '{"status": "invalid"}|{"status": "invalid"}|{"status": "invalid"}'
check "不正なトークン: 保存は拒否" "$(att BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB $GA1 $PA1 "'yes'" | st)" "invalid"

# ----- 直接のアクセス・内部関数 -----
check "anonは共有のテーブルを直接読めない" "$(as_anon "select count(*) from schedule_shares" | err 'permission denied')" "permission denied"
check "メンバーも共有のテーブルを直接読めない(トークンのハッシュを見られない)" "$(as_user $UA "select count(*) from schedule_shares" | err 'permission denied')" "permission denied"
check "anonは内部の関数を実行できない" "$(as_anon "select app_private.schedule_share_open('$TOK')" | err 'permission denied')" "permission denied"
check "authenticatedも内部の関数を実行できない" "$(as_user $UA "select app_private.schedule_share_open('$TOK')" | err 'permission denied')" "permission denied"
check "anonは既存のテーブル(参加可能時間・出欠)を直接読めない(既存の権限のまま)" "$(as_anon "select count(*) from player_availability" | err 'permission denied')/$(as_anon "select count(*) from practice_attendance" | err 'permission denied')" "permission denied/permission denied"
check "一覧: メンバーは自チームの共有を一覧でき、トークン・ハッシュは返らない" "$(as_user $UA "select count(*) from list_schedule_shares('$A')")/$($T -c "select count(*) from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name where r.routine_name = 'list_schedule_shares' and p.parameter_name like '%token%'")" "4/0"
check "一覧: 他チームの共有は一覧できない" "$(as_user $UB "select count(*) from list_schedule_shares('$A')")" "0"

# ----- 繰り返しのアクセス: ユーザー・所属が増えない -----
for i in $(seq 1 10); do as_anon "select get_shared_schedule('$TOK', '$PA1')" >/dev/null; done
check "リンクを10回開いても auth.users・team_members は増えない" "$(counts)" "$before_counts"
check "呼び出し回数を数える(日本時間の今日)" "$($T -c "select (calls_on = (now() at time zone 'Asia/Tokyo')::date) || ' ' || (calls_today >= 10) || ' ' || (last_used_at is not null) from schedule_shares where id = '$SID'")" "true true true"

# ----- 呼び出し回数の上限 -----
$P -c "update schedule_shares set calls_on = current_date, calls_today = 5000 where id = '$SID'"
xmin0=$($T -c "select xmin from schedule_shares where id = '$SID'")
check "上限: 1日5000回に達すると閲覧は rate_limited" "$(as_anon "select get_shared_schedule('$TOK')")" '{"status": "rate_limited"}'
check "上限: 保存も rate_limited(一時的な失敗として扱う)" "$(att $TOK $GA1 $PA1 "'yes'" | st)" "rate_limited"
check "[指摘4] 上限に達した後の呼び出しでは、共有の行を更新しない(DBへの書き込みなし)" "$($T -c "select xmin from schedule_shares where id = '$SID'")/$($T -c "select calls_today from schedule_shares where id = '$SID'")" "$xmin0/5000"
$P -c "update schedule_shares set calls_on = current_date - 1, calls_today = 5000 where id = '$SID'"
check "上限: 日付が変わると数え直す" "$(as_anon "select get_shared_schedule('$TOK')" | st)/$($T -c "select calls_today from schedule_shares where id = '$SID'")" "ok/1"

# ----- 機能利用権限の失効・無効化・期限切れ -----
$P -c "update team_feature_grants set revoked_at = now(), revoked_reason = 'test' where team_id = '$A'"
check "機能利用権限の失効後: 閲覧は unavailable" "$(as_anon "select get_shared_schedule('$TOK')")" '{"status": "unavailable"}'
check "機能利用権限の失効後: 保存は拒否" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 7)))" | st)" "unavailable"
$P -c "insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test2')"
check "機能利用権限が戻ると、また使える" "$(as_anon "select get_shared_schedule('$TOK')" | st)" "ok"
check "無効化: 他チームのメンバーは無効化できない" "$(as_user $UB "select manage_schedule_share('$SID', 'revoke')" | err 'この共有リンクは操作できません')" "この共有リンクは操作できません"
check "無効化: anonは無効化できない" "$(as_anon "select manage_schedule_share('$SID', 'revoke')" | err 'permission denied')" "permission denied"
as_user $UA "select manage_schedule_share('$SID', 'revoke')" >/dev/null
check "無効化後: 閲覧は revoked" "$(as_anon "select get_shared_schedule('$TOK')")" '{"status": "revoked"}'
check "無効化後: 端末に残っていた未送信の変更も保存されない" "$(as_anon "select save_shared_availability('$TOK', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 7)))" | st)/$($T -c "select hour_mask from player_availability where player_id = '$PA1' and date = current_date + 1")" "revoked/3"
xmin1=$($T -c "select xmin from schedule_shares where id = '$SID'")
for i in 1 2 3; do as_anon "select get_shared_schedule('$TOK')" >/dev/null; done
check "[指摘4] 無効化したリンクへの呼び出しでは、共有の行を更新しない" "$($T -c "select xmin from schedule_shares where id = '$SID'")" "$xmin1"
# 期限切れ(有効期限は計算式と一致させるため、期間と作成日時を過去にずらす)
$P -c "update schedule_shares set start_date = current_date - 20, end_date = current_date - 20, deadline = null, created_at = now() - interval '30 days', expires_at = ((current_date - 12)::timestamp at time zone 'Asia/Tokyo') where token_hash = encode(extensions.digest('$TOK_EV', 'sha256'), 'hex')"
check "期限切れ: 閲覧は expired、保存は拒否" "$(as_anon "select get_shared_schedule('$TOK_EV')")|$(att $TOK_EV $GA2 $PA1 "'yes'" | st)" '{"status": "expired"}|expired'
check "削除: メンバーは削除できる" "$(as_user $UA "select manage_schedule_share((select id from list_schedule_shares('$A') where revoked_at is not null limit 1), 'delete')")" "t"

# ----- 実行権限・security definer・search_path(PUBLIC・anon・authenticated・service_role) -----
check "実行権限: 6つの関数の PUBLIC/anon/authenticated/service_role と security definer・search_path" "$($T -c "select string_agg(p.proname || ':' || (exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'))::int || has_function_privilege('anon', p.oid, 'execute')::int || has_function_privilege('authenticated', p.oid, 'execute')::int || has_function_privilege('service_role', p.oid, 'execute')::int || p.prosecdef::int || coalesce(array_to_string(p.proconfig, ''), '-'), ' ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('create_schedule_share','list_schedule_shares','manage_schedule_share','get_shared_schedule','save_shared_availability','save_shared_attendance')")" 'create_schedule_share:00101search_path="" get_shared_schedule:01101search_path="" list_schedule_shares:00101search_path="" manage_schedule_share:00101search_path="" save_shared_attendance:01101search_path="" save_shared_availability:01101search_path=""'
check "実行権限: 内部の関数・共有のテーブルは service_role からも使えない" "$($T -c "select bool_or(has_function_privilege(r, f, 'execute')) or bool_or(has_table_privilege(r, 'public.schedule_shares', 'select')) from unnest(array['anon','authenticated','service_role']) r, unnest(array['app_private.schedule_share_open(text)'::regprocedure, 'app_private.schedule_share_games(public.schedule_shares)'::regprocedure, 'app_private.schedule_key_of(public.games)'::regprocedure]) f")" "f"
check "[指摘4] 削除処理(purge_expired_schedule_data)は PUBLIC・anon・authenticated・service_role のどれも実行できない" "$($T -c "select bool_or(has_function_privilege(r, 'app_private.purge_expired_schedule_data(date, text)', 'execute')) from unnest(array['public','anon','authenticated','service_role']) r")" "f"
check "security definer の関数はすべて search_path が空" "$($T -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prosecdef and (p.proname like '%schedule_share%' or p.proname like '%shared_%' or p.proname = 'purge_expired_schedule_data') and coalesce(array_to_string(p.proconfig, ','), '') <> 'search_path=\"\"'")" "0"

# ----- 呼び出し回数: 拒否されたリクエストでも数え、取り消されない -----
TOK_C=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6)")
SID_C=$($T -c "select id from schedule_shares where token_hash = encode(extensions.digest('$TOK_C', 'sha256'), 'hex')")
as_anon "select save_shared_availability('$TOK_C', '$PA1', jsonb_build_array(jsonb_build_object('date', current_date + 30, 'hour_mask', 1)))" >/dev/null   # 期間外
as_anon "select save_shared_availability('$TOK_C', '$PB1', jsonb_build_array(jsonb_build_object('date', current_date + 1, 'hour_mask', 1)))" >/dev/null   # 他チームの選手
r_bad=$(as_anon "select save_shared_availability('$TOK_C', '$PA1', '[{\"date\":\"2026-02-30\",\"hour_mask\":1}]'::jsonb)" | st)                         # 実在しない日付
att $TOK_C $GB1 $PA1 "'yes'" >/dev/null                                                                                                                   # 他チームの予定
check "実在しない日付などの形式の誤りは invalid_request(例外にしない)" "$r_bad" "invalid_request"
check "拒否された4回の保存も呼び出し回数に残る(トランザクションの取り消しで消えない)" "$($T -c "select calls_today from schedule_shares where id = '$SID_C'")" "4"
check "拒否された保存では何も書き込まれない" "$($T -c "select count(*) from player_availability where player_id = '$PB1' and date = current_date + 1")/$($T -c "select count(*) from practice_attendance where game_id = '$GB1'")" "0/0"

# ----- 同時実行: 1日5000回の上限を超えない -----
$P -c "update schedule_shares set calls_on = current_date, calls_today = 4990 where id = '$SID_C'"
tmp=$(mktemp -d)
for i in $(seq 1 40); do (as_anon "select get_shared_schedule('$TOK_C')" | st > $tmp/$i) & done
wait
check "同時実行: 残り10回のところへ40件同時に呼んでも、通るのは10件だけ" "$(cat $tmp/* | grep -c '^ok$')/$(cat $tmp/* | grep -c '^rate_limited$')" "10/30"
check "同時実行: 回数は上限の5000以上(数え漏れなし)、上限に達した後の呼び出しは数えない(最大 4990 + 40)" "$($T -c "select calls_today between 5000 and 5030 from schedule_shares where id = '$SID_C'")" "t"
$P -c "update schedule_shares set calls_today = 0 where id = '$SID_C'"

# ----- 発行数の上限(同時実行・無効化を繰り返した場合) -----
$P -c "insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, expires_at, created_at) select '$B', encode(extensions.digest('fill' || g, 'sha256'), 'hex'), array['events'], current_date, current_date, ((current_date + 8)::timestamp at time zone 'Asia/Tokyo'), now() - interval '2 days' from generate_series(1, 99) g"
rm -f $tmp/*
for i in $(seq 1 8); do (as_user $UB "select count(*) from create_schedule_share('$B', array['events'], current_date, current_date)" > $tmp/$i) & done
wait
check "同時実行: 有効なリンクが99件ある状態で8件同時に発行しても、通るのは1件だけ(100件で止まる)" "$(grep -l '^1$' $tmp/* | wc -l | tr -d ' ')/$($T -c "select count(*) from schedule_shares where team_id = '$B' and revoked_at is null and expires_at > now()")" "1/100"
# [指摘4] 発行と無効化を繰り返しても、行は増え続けない
$P -c "update schedule_shares set revoked_at = now() where team_id = '$B'"
$P -c "insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, expires_at, revoked_at, created_at) select '$B', encode(extensions.digest('old' || g, 'sha256'), 'hex'), array['events'], current_date, current_date, ((current_date + 8)::timestamp at time zone 'Asia/Tokyo'), now(), now() - interval '2 days' from generate_series(1, 200) g"
check "[指摘4] 無効化したリンクを含めて300件あると、それ以上は発行できない(削除処理が動いていなくても増え続けない)" "$($T -c "select count(*) from schedule_shares where team_id = '$B'")/$(as_user $UB "select create_schedule_share('$B', array['events'], current_date, current_date)" | err '無効化・期限切れのリンクを削除')" "300/無効化・期限切れのリンクを削除"
$P -c "delete from schedule_shares where team_id = '$B'"
$P -c "insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, expires_at, revoked_at) select '$B', encode(extensions.digest('day' || g, 'sha256'), 'hex'), array['events'], current_date, current_date, ((current_date + 8)::timestamp at time zone 'Asia/Tokyo'), now() from generate_series(1, 50) g"
check "[指摘4] 発行してすぐ無効化を繰り返しても、24時間に50件までしか発行できない" "$(as_user $UB "select create_schedule_share('$B', array['events'], current_date, current_date)" | err '時間をおいてから')" "時間をおいてから"
$P -c "delete from schedule_shares where team_id = '$B'"

# ----- 無効化と保存が同時に実行された場合 -----
# (a) 無効化が先にロックを取る → 保存は待ってから revoked で拒否され、書き込まない
( $T -c "begin; set local role authenticated; set local request.jwt.claims = '{\"sub\":\"$UA\"}'; select manage_schedule_share('$SID_C', 'revoke'); select pg_sleep(1.5); commit;" > /dev/null ) &
sleep 0.5
r_a=$(att $TOK_C $GA2 $PA2 "'yes'" | st)
wait
check "同時実行(無効化が先): 保存は無効化の確定を待って拒否され、書き込まれない" "$r_a/$($T -c "select count(*) from practice_attendance where game_id = '$GA2' and player_id = '$PA2'")" "revoked/0"
$P -c "update schedule_shares set revoked_at = null where id = '$SID_C'"
# (b) 保存が先にロックを取る → 無効化は保存の確定を待つ。保存は無効化より前に確定する(順番に処理される)
KEY_GA2=$(key_of $GA2)
if [ "$ATT5" = "t" ]; then
  ( $T -c "begin; set local role anon; select save_shared_attendance('$TOK_C', '$GA2', '$PA2', 'maybe', \$k\$$KEY_GA2\$k\$); select pg_sleep(1.5); commit;" > /dev/null ) &
else
  ( $T -c "begin; set local role anon; select save_shared_attendance('$TOK_C', '$GA2', '$PA2', 'maybe'); select pg_sleep(1.5); commit;" > /dev/null ) &
fi
sleep 0.5
t0=$(date +%s%N); as_user $UA "select manage_schedule_share('$SID_C', 'revoke')" > /dev/null; t1=$(date +%s%N)
wait
check "同時実行(保存が先): 無効化は保存の確定を待ち、保存は確定・その後のリンクは無効" "$($T -c "select response from practice_attendance where game_id = '$GA2' and player_id = '$PA2'")/$(as_anon "select get_shared_schedule('$TOK_C')" | st)/$([ $(( (t1 - t0) / 1000000 )) -ge 700 ] && echo waited || echo nowait)" "maybe/revoked/waited"
rm -rf $tmp

# ----- 緊急停止(運用SQL)と再開 -----
TOK_E=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6)")
$P -f supabase/ops/039_disable_share_links.sql > /dev/null
check "緊急停止: リンクの閲覧・保存(参加可能時間・出欠)、メンバーの発行・一覧・無効化ができなくなる" "$(as_anon "select get_shared_schedule('$TOK_E')" | err 'permission denied')/$(as_anon "select save_shared_availability('$TOK_E', '$PA1', '[]'::jsonb)" | err 'permission denied')/$(att $TOK_E $GA1 $PA1 "'yes'" | err 'permission denied')/$(as_user $UA "select count(*) from list_schedule_shares('$A')" | err 'permission denied')/$(as_user $UA "select create_schedule_share('$A', array['events'], current_date, current_date)" | err 'permission denied')/$(as_user $UA "select manage_schedule_share('$SID_C', 'delete')" | err 'permission denied')" "permission denied/permission denied/permission denied/permission denied/permission denied/permission denied"
check "緊急停止: 共有の設定・回答のデータは残る" "$($T -c "select count(*) > 0 from schedule_shares where team_id = '$A'")/$($T -c "select count(*) > 0 from player_availability where player_id = '$PA1'")" "t/t"
$P -f supabase/ops/039_enable_share_links.sql > /dev/null
check "再開: 実行権限が039の適用時と同じに戻り、使えるようになる" "$(as_anon "select get_shared_schedule('$TOK_E')" | st)/$($T -c "select string_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute')::int || has_function_privilege('authenticated', p.oid, 'execute')::int || has_function_privilege('service_role', p.oid, 'execute')::int, ' ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('create_schedule_share','list_schedule_shares','manage_schedule_share','get_shared_schedule','save_shared_availability','save_shared_attendance')")" "ok/create_schedule_share:010 get_shared_schedule:110 list_schedule_shares:010 manage_schedule_share:010 save_shared_attendance:110 save_shared_availability:110"

# ----- 038・039は自動削除を開始しない -----
check "migration 038・039 は pg_cron のジョブを登録しない(自動削除は運用SQLで明示的に開始するまで動かない)" "$(grep -ciE 'cron\.(schedule|unschedule)|create extension' supabase/migrations/038_schedule_retention.sql $M039 | awk -F: '{s+=$2} END {print s}')" "0"

# ----- 保存期間: 期限切れ・無効化から30日を過ぎた共有を削除 -----
$P <<SQL
insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, expires_at, revoked_at, created_at) values
 ('$A', repeat('1', 64), array['events'], current_date - 40, current_date - 40, ((current_date - 32)::timestamp at time zone 'Asia/Tokyo'), null, now() - interval '50 days'),   -- 期限切れから32日: 削除
 ('$A', repeat('2', 64), array['events'], current_date - 37, current_date - 37, ((current_date - 29)::timestamp at time zone 'Asia/Tokyo'), null, now() - interval '50 days'),   -- 期限切れから29日: 残す
 ('$A', repeat('3', 64), array['events'], current_date, current_date + 1, ((current_date + 9)::timestamp at time zone 'Asia/Tokyo'), now() - interval '31 days', now() - interval '35 days'); -- 無効化から31日: 削除
SQL
r=$($T -c "select app_private.purge_expired_schedule_data(current_date, 'test')")
check "削除処理: 期限切れ・無効化から30日を過ぎた共有だけを削除" "$(echo "$r" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], d["shares_deleted"])')/$($T -c "select string_agg(left(token_hash, 1), ',' order by token_hash) from schedule_shares where token_hash in (repeat('1', 64), repeat('2', 64), repeat('3', 64))")" "ok 2/2"
check "削除処理: 実行記録に共有の削除件数が残る" "$($T -c "select shares_deleted from schedule_retention_runs order by ran_at desc limit 1")" "2"
check "削除処理: 一般ユーザーは実行できない(038と同じ)" "$(as_anon "select app_private.purge_expired_schedule_data()" | err 'permission denied')" "permission denied"
check "ユーザー・所属の件数は最後まで変わらない" "$(counts)" "$before_counts"

# ----- ロールバック -----
$P -f $R039 2>&1 | grep -v NOTICE
schema > /tmp/share_schema_after.sql
check "ロールバック: スキーマが039適用前と一致する" "$(diff /tmp/share_schema_before.sql /tmp/share_schema_after.sql > /dev/null && echo same || echo diff)" "same"
check "ロールバック: 共有リンクから保存した回答は残る" "$($T -c "select count(*) from player_availability where player_id = '$PA1'")/$($T -c "select count(*) from practice_attendance where player_id = '$PA1'")" "3/3"
$P -f $M039 2>&1 | grep -v NOTICE
check "ロールバック後に再適用できる" "$($T -c "select to_regclass('public.schedule_shares') is not null")" "t"

echo "TOTAL $total / FAIL $fail"
[ $fail = 0 ] && echo "SHARE: すべてPASS" || echo "SHARE: FAILあり"
