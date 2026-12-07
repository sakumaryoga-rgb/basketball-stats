#!/bin/bash
# migration 041(大会の開始・終了時刻・大会単位の出欠)と 042(プロ版の開放リクエスト)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   確認: 既存の大会・出欠が変わらないこと、時刻の制約、大会の出欠の権限(所属・プロ版の利用権限・他チーム)と照合・削除の連動・保存期間、
#         開放リクエストの所属確認・1チーム1件(連打・同時・複数メンバー)・直接の読み書きの禁止・利用権限が変わらないこと、ロールバック
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=tournament_pro_test
export PGTZ=Asia/Tokyo
cd "$REPO"
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA"
bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in 036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share 040_practice_sessions; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
fail=0
total=0
check() { total=$((total+1)); if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=$((fail+1)); fi; }
as_user() { $T -c "set role authenticated; set request.jwt.claims = '{\"sub\":\"$1\"}'; $2" 2>&1; }
as_anon() { $T -c "set role anon; set request.jwt.claims = ''; $1" 2>&1; }

A=aaaaaaaa-0000-0000-0000-000000000000   # プロ版(schedule)の利用権限あり
B=bbbbbbbb-0000-0000-0000-000000000000   # 利用権限あり(別チーム)
C=cccccccc-0000-0000-0000-000000000000   # 利用権限なし
UA=00000000-0000-0000-0000-0000000000a1; UA2=00000000-0000-0000-0000-0000000000a2
UB=00000000-0000-0000-0000-0000000000b1; UC=00000000-0000-0000-0000-0000000000c1
PA1=aaaaaaaa-0000-0000-0000-0000000000a1; PB1=bbbbbbbb-0000-0000-0000-0000000000b1; PC1=cccccccc-0000-0000-0000-0000000000c1
TA=aaaaaaaa-1111-0000-0000-000000000000; TA2=aaaaaaaa-1111-0000-0000-000000000002; TOLD=aaaaaaaa-1111-0000-0000-0000000000ff
TB=bbbbbbbb-1111-0000-0000-000000000000; TC=cccccccc-1111-0000-0000-000000000000
GAO=00000000-0000-0000-0000-00000000aa0f; SA=aaaaaaaa-5555-0000-0000-000000000000
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B'), ('$C', 'TEAM C');
insert into auth.users(id) values ('$UA'), ('$UA2'), ('$UB'), ('$UC');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$A', '$UA2'), ('$B', '$UB'), ('$C', '$UC');
insert into players(id, team_id, name, number) values ('$PA1', '$A', 'A1', 1), ('$PB1', '$B', 'B1', 1), ('$PC1', '$C', 'C1', 1);
insert into tournaments(id, team_id, name, game_date, location) values
 ('$TA', '$A', '大会A', current_date + 3, ' 市民体育館 '), ('$TA2', '$A', '大会A2', current_date + 10, null),
 ('$TOLD', '$A', '昔の大会', current_date - 400, null), ('$TB', '$B', '大会B', current_date + 3, null), ('$TC', '$C', '大会C', current_date + 3, null);
insert into games(id, team_id, game_type, tournament_id, game_date, status) values ('$GAO', '$A', 'official', '$TA', current_date + 3, 'scheduled');
insert into practice_sessions(id, team_id, session_date) values ('$SA', '$A', current_date + 1);
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
-- 既存の出欠(練習・公式戦)。041 の後も変わらないこと
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'practice', '$SA', '$PA1', 'yes', app_private.practice_session_key(s) from practice_sessions s where s.id = '$SA';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'official', '$GAO', '$PA1', 'maybe', app_private.schedule_key_of(g) from games g where g.id = '$GAO';
SQL
snap_att() { $T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), '')) from (select team_id, event_kind, event_id, player_id, response, schedule_key, updated_at from event_attendance) x"; }
snap_tour() { $T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, name, created_at, game_date, location, period_system from tournaments) x"; }
# 040 の関数で発行した共有リンク(event_scope = 2。期間内のすべての予定の出欠)。041 の後も大会を含めない(公開範囲を広げない)こと
OLD_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '旧リンク', null)")
SHARES0=$($T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at, revoked_at from schedule_shares) x")
ATT0=$(snap_att); TOUR0=$(snap_tour)
GRANTS0=$($T -c "select count(*) from team_feature_grants where revoked_at is null")

# 適用前の確認SQL(本番で実行するものと同じファイル)が、未適用のDBで実行できること
check '確認SQL: 041/042 の precheck・適用状況・整合性の確認が、適用前に実行できる' "$($T -f supabase/checks/041_precheck.sql >/dev/null 2>&1 && $T -f supabase/checks/042_precheck.sql >/dev/null 2>&1 && $T -f supabase/checks/041_042_applied_status.sql >/dev/null 2>&1 && echo ok)" 'ok'
check '確認SQL: 適用前は applied_041 = false、applied_042 = false' "$($T -f supabase/checks/041_042_applied_status.sql | cut -d'|' -f1-2)" 'f|f'


# ===== 041 =====
$P -f supabase/migrations/041_tournament_schedule_attendance.sql 2>&1 | grep -v NOTICE
check '041: 既存の出欠(練習・公式戦)は変わらない' "$(snap_att)" "$ATT0"
check '041: 既存の大会の値は変わらない(追加した時刻は空)' "$(snap_tour)|$($T -c "select count(*) from tournaments where start_time is not null or end_time is not null")" "$TOUR0|0"
check '041: 大会の時刻は任意(開始だけ・両方・解除して未設定)' "$($T -c "update tournaments set start_time = '10:00' where id = '$TA2'; update tournaments set end_time = '12:00' where id = '$TA2'; update tournaments set start_time = null, end_time = null where id = '$TA2'; select coalesce(start_time::text, 'null') || coalesce(end_time::text, 'null') from tournaments where id = '$TA2'")" 'nullnull'
check '041: 終了が開始以前の時刻は保存できない' "$($T -c "update tournaments set start_time = '12:00', end_time = '10:00' where id = '$TA2'" 2>&1 | grep -o 'tournaments_time_order' | head -1)" 'tournaments_time_order'
KEY=$($T -c "select app_private.tournament_key(t) from tournaments t where id = '$TA'")
check '041: 大会の schedule_key は アプリと同じ形式(日付|開始|終了|場所。場所の前後の空白は除く)' "$KEY" "$($T -c "select (current_date + 3)::text")|||市民体育館"
check '041: プロ版を利用できるチームのメンバーは、大会の出欠を回答できる' "$(as_user $UA "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$A', 'tournament', '$TA', '$PA1', 'yes', '$KEY') returning response")" 'yes'
check '041: 大会の出欠は、同じ大会の公式戦の出欠とは別の行(公式戦の回答は変わらない)' "$($T -c "select string_agg(event_kind || ':' || response, ',' order by event_kind) from event_attendance where player_id = '$PA1' and event_id in ('$TA', '$GAO')")" 'official:maybe,tournament:yes'
check '041: メンバーは大会の出欠を読める' "$(as_user $UA "select count(*) from event_attendance where event_kind = 'tournament'")" '1'
check '041: 古い日時・場所への回答は保存しない(schedule_stale)' "$(as_user $UA "update event_attendance set response = 'no', schedule_key = 'old' where event_id = '$TA'" | grep -o 'schedule_stale' | head -1)" 'schedule_stale'
check '041: 他チームのメンバーは、そのチームの大会の出欠を読めない' "$(as_user $UB "select count(*) from event_attendance where event_kind = 'tournament'")" '0'
check '041: 他チームの大会には回答できない(自分のチームIDを付けても。トリガー・RLSのどちらかで拒否)' "$(as_user $UB "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$B', 'tournament', '$TA', '$PB1', 'yes', '$KEY')" | grep -oE 'row-level security|この予定には回答できません' | head -1 | sed 's/.*/rejected/')|$($T -c "select count(*) from event_attendance where event_id = '$TA' and team_id = '$B'")" 'rejected|0'
KEYC=$($T -c "select app_private.tournament_key(t) from tournaments t where id = '$TC'")
check '041: プロ版を利用できないチームは、大会の出欠を回答できない(RLS)' "$(as_user $UC "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$C', 'tournament', '$TC', '$PC1', 'yes', '$KEYC')" | grep -o 'row-level security' | head -1)" 'row-level security'
$T -c "set session_replication_role = replica; insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$C', 'tournament', '$TC', '$PC1', 'yes', '$KEYC')" >/dev/null
check '041: プロ版を利用できないチームは、既存の大会の出欠も読めない(実データを返さない)' "$(as_user $UC "select count(*) from event_attendance")" '0'
check '041: 匿名(ログインなし)は出欠を読めない' "$(as_anon "select count(*) from event_attendance" | grep -oE 'permission denied|^0$' | head -1)" 'permission denied'
$T -c "set session_replication_role = replica; insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$A', 'tournament', '$TOLD', '$PA1', 'yes', 'k')" >/dev/null
check '041: 保存期間を過ぎた大会の出欠も、削除の件数に含める' "$($T -c "select attendance_rows from app_private.count_expired_schedule_data()")" '1'
PURGED=$($T -c "select app_private.purge_expired_schedule_data(current_date, 'test')->>'event_attendance_deleted'")
check '041: 保存期間を過ぎた大会の出欠を削除する(ほかは残す)' "$PURGED:$($T -c "select count(*) from event_attendance where event_id = '$TOLD'"):$($T -c "select count(*) from event_attendance where event_id = '$TA'")" '1:0:1'
$T -c "delete from schedule_retention_runs" >/dev/null 2>&1
check '041: 大会を削除すると、その大会の出欠も削除される' "$($T -c "delete from tournaments where id = '$TB'; insert into tournaments(id, team_id, name) values ('$TB', '$B', '大会B'); select count(*) from event_attendance where event_id = '$TB'")" '0'
# 削除の連動: 大会Aの出欠を持つ大会を消す(公式戦も大会と一緒に消える既存の仕様)
$T -c "insert into tournaments(id, team_id, name, game_date) values ('aaaaaaaa-1111-0000-0000-0000000000dd', '$A', '消す大会', current_date + 5)" >/dev/null
KEYD=$($T -c "select app_private.tournament_key(t) from tournaments t where id = 'aaaaaaaa-1111-0000-0000-0000000000dd'")
as_user $UA "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$A', 'tournament', 'aaaaaaaa-1111-0000-0000-0000000000dd', '$PA1', 'no', '$KEYD')" >/dev/null
check '041: 大会の削除で出欠も削除(参照整合性)' "$($T -c "delete from tournaments where id = 'aaaaaaaa-1111-0000-0000-0000000000dd'; select count(*) from event_attendance where event_id = 'aaaaaaaa-1111-0000-0000-0000000000dd'")" '0'
check '041: tournament_key は一般ユーザーから実行できない' "$($T -c "select has_function_privilege('authenticated', 'app_private.tournament_key(public.tournaments)', 'execute')")" 'f'
# --- 共有リンク(大会の出欠) ---
st() { python3 -c 'import json,sys; t=sys.stdin.read().strip(); print(json.loads(t).get("status") if t.startswith("{") else t)'; }
kinds_of() { python3 -c 'import json,sys; t=sys.stdin.read().strip(); d=json.loads(t); print(",".join(sorted(e["kind"] + (":" + e["name"] if e.get("name") else "") for e in d.get("events", []))))'; }
check '共有: 041 の前に発行したリンクの内容(範囲・期間・選択)は変わらない' "$($T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at, revoked_at from schedule_shares) x")|$($T -c "select event_scope from schedule_shares where title = '旧リンク'")" "$SHARES0|2"
check '共有: 041 の前に発行した「期間内のすべて」のリンクに、大会は含まれない(公開範囲を広げない)' "$(as_anon "select get_shared_schedule('$OLD_TOKEN')" | kinds_of)" 'official,practice'
NEW_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '新リンク', null)")
check '共有: 041 以降に発行したリンクは event_scope = 3' "$($T -c "select event_scope from schedule_shares where title = '新リンク'")" '3'
check '共有: 041 以降の「期間内のすべて」のリンクには、期間内の大会が含まれる(期間外の大会は含まない)' "$(as_anon "select get_shared_schedule('$NEW_TOKEN')" | kinds_of)" 'official,practice,tournament:大会A'
TKEY=$($T -c "select app_private.tournament_key(t) from tournaments t where id = '$TA'")
check '共有: リンクから大会の出欠を回答できる' "$(as_anon "select save_shared_attendance('$NEW_TOKEN', '$TA', '$PA1', 'maybe', \$k\$$TKEY\$k\$)" | st)|$($T -c "select response from event_attendance where event_kind = 'tournament' and event_id = '$TA' and player_id = '$PA1'")" 'ok|maybe'
check '共有: 回答はその選手1人分だけ返す(大会の回答も含む)' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', '$PA1')->'member'->'attendance'" | python3 -c 'import json,sys; print(",".join(sorted(a["kind"] + ":" + a["response"] for a in json.load(sys.stdin))))')" 'official:maybe,practice:yes,tournament:maybe'
check '共有: 古い日時・場所の大会への回答は保存しない(stale)' "$(as_anon "select save_shared_attendance('$NEW_TOKEN', '$TA', '$PA1', 'no', 'old')" | st)" 'stale'
check '共有: 041 の前のリンクからは大会に回答できない(out_of_scope)' "$(as_anon "select save_shared_attendance('$OLD_TOKEN', '$TA', '$PA1', 'no', \$k\$$TKEY\$k\$)" | st)" 'out_of_scope'
check '共有: 期間外の大会には回答できない' "$(as_anon "select save_shared_attendance('$NEW_TOKEN', '$TA2', '$PA1', 'no', 'x')" | st)" 'out_of_scope'
check '共有: 他チームの大会には回答できない' "$(as_anon "select save_shared_attendance('$NEW_TOKEN', '$TB', '$PA1', 'no', 'x')" | st)" 'out_of_scope'
check '共有: 不正なトークンは invalid' "$(as_anon "select get_shared_schedule('$(printf 'x%.0s' $(seq 1 43))')" | st)" 'invalid'
TONLY=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$TA']::uuid[], '大会だけ', null)")
check '共有: 大会だけを選んだリンクは、その大会だけ(練習・公式戦は含まない)' "$(as_anon "select get_shared_schedule('$TONLY')" | kinds_of)" 'tournament:大会A'
check '共有: 期間外の大会を選んで発行できない' "$(as_user $UA "select create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$TA2']::uuid[], 'x', null)" | grep -o '期間内にありません' | head -1)" '期間内にありません'
check '共有: 他チームの大会を選んで発行できない' "$(as_user $UA "select create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$TB']::uuid[], 'x', null)" | grep -o '期間内にありません' | head -1)" '期間内にありません'
check '共有: 発行は従来どおりプロ版(schedule)の利用権限が必要' "$(as_user $UC "select create_schedule_share('$C', array['attendance'], current_date, current_date + 6, null, 'x', null)" | grep -o 'スケジュールを共有できません' | head -1)" 'スケジュールを共有できません'
check '共有: 関数の実行権限は 040 と同じ(anon は閲覧・保存だけ、発行はメンバーのみ)' "$($T -c "select has_function_privilege('anon', 'public.get_shared_schedule(text, uuid)', 'execute')::text || has_function_privilege('anon', 'public.save_shared_attendance(text, uuid, uuid, text, text)', 'execute')::text || has_function_privilege('anon', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', 'execute')::text || has_function_privilege('authenticated', 'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)', 'execute')::text")" 'truetruefalsetrue'

check '041: postcheck が実行できる' "$($T -f supabase/checks/041_postcheck.sql >/dev/null 2>&1 && echo ok)" 'ok'

# ===== 042 =====
$P -f supabase/migrations/042_pro_unlock_requests.sql 2>&1 | grep -v NOTICE
check '042: メンバーはリクエストできる(新規)' "$(as_user $UA "select created from request_pro_unlock('$A')")" 't'
FIRST=$($T -c "select requested_at from pro_unlock_requests where team_id = '$A'")
check '042: 連打しても1件のまま(2回目は新規ではなく、最初の日時を返す)' "$(as_user $UA "select created::text || '|' || (requested_at = '$FIRST'::timestamptz)::text from request_pro_unlock('$A')")|$($T -c "select count(*) from pro_unlock_requests where team_id = '$A'")" 'false|true|1'
check '042: 同じチームの別のメンバーがリクエストしても1件のまま' "$(as_user $UA2 "select created from request_pro_unlock('$A')")|$($T -c "select count(*) from pro_unlock_requests")" 'f|1'
for i in 1 2 3 4 5 6; do (as_user $UB "select created from request_pro_unlock('$B')" >/dev/null &) ; done; sleep 2
check '042: 同時のリクエストでも1チーム1件' "$($T -c "select count(*) from pro_unlock_requests where team_id = '$B'")" '1'
check '042: 所属していないチームにはリクエストできない' "$(as_user $UC "select * from request_pro_unlock('$A')" | grep -o 'メンバーのみ' | head -1)" 'メンバーのみ'
check '042: 匿名(ログインなし)はリクエストできない' "$(as_anon "select * from request_pro_unlock('$A')" | grep -o 'permission denied' | head -1)" 'permission denied'
check '042: メンバーはリクエスト済みの日時を取得できる(再読み込み・別端末でも同じ)' "$(as_user $UA2 "select (requested_at = '$FIRST'::timestamptz) from get_pro_unlock_request('$A')")" 't'
check '042: 所属していないチームのリクエストの状態は取得できない' "$(as_user $UC "select count(*) from get_pro_unlock_request('$A')")" '0'
check '042: 一般ユーザーはテーブルを直接読めない' "$(as_user $UA "select count(*) from pro_unlock_requests" | grep -o 'permission denied' | head -1)" 'permission denied'
check '042: 一般ユーザーはテーブルに直接書き込めない(他チームの登録もできない)' "$(as_user $UC "insert into pro_unlock_requests(team_id) values ('$A')" | grep -o 'permission denied' | head -1)" 'permission denied'
check '042: リクエストしてもプロ版の利用権限は変わらない' "$($T -c "select count(*) from team_feature_grants where revoked_at is null")|$($T -c "select app_private.team_feature_active('$C', 'schedule')")" "$GRANTS0|f"
check '042: 管理状態の既定は requested、保存するのはチームID・日時・状態だけ' "$($T -c "select status from pro_unlock_requests where team_id = '$A'")|$($T -c "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name = 'pro_unlock_requests'")" 'requested|team_id,requested_at,status,updated_at'
check '042: postcheck が実行できる' "$($T -f supabase/checks/042_postcheck.sql >/dev/null 2>&1 && echo ok)" 'ok'

# 適用直後(テストでの変更の前)の整合性は、別のデータベースで確かめる(下の「適用直後の整合性」)
check '確認SQL: 権限の確認(RLS・関数の実行権限)が期待どおり' "$($T -f supabase/checks/041_042_permissions_check.sql)" 't|5|t|t|t|create_schedule_share:0100 get_shared_schedule:1100 save_shared_attendance:1100|t|t|t|request:0100 status:0100'
check '確認SQL: 保存期間の確認(大会を含む・大会/試合/練習/スタッツは削除しない・ジョブなし)' "$($T -f supabase/checks/041_retention_check.sql | cut -d'|' -f2-4,9)" 't|t|t|'
check '確認SQL: 適用状況(041・042 とも適用済み)' "$($T -f supabase/checks/041_042_applied_status.sql | cut -d'|' -f1-11)" 't|t|2|t|t|3|t|t|t|t|t'

# ===== ロールバック =====
OLDLINK=$($T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at, revoked_at from schedule_shares where title = '旧リンク') x")
ATT1=$($T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), '')) from (select team_id, event_kind, event_id, player_id, response, schedule_key, updated_at from event_attendance where event_kind <> 'tournament') x")
$P -f supabase/rollbacks/042_pro_unlock_requests_rollback.sql 2>&1 | grep -v NOTICE
check '042 ロールバック: テーブル・関数が無くなる' "$($T -c "select to_regclass('public.pro_unlock_requests') is null and to_regprocedure('public.request_pro_unlock(uuid)') is null")" 't'
$P -f supabase/rollbacks/041_tournament_schedule_attendance_rollback.sql 2>&1 | grep -v NOTICE
check '041 ロールバック: 大会の出欠だけを削除し、練習・公式戦の出欠は変わらない' "$(snap_att)|$($T -c "select count(*) from event_attendance where event_kind = 'tournament'" 2>&1 | grep -c ERROR)" "$ATT1|0"
check '041 ロールバック: 大会の時刻の列・生成列・関数が無くなる' "$($T -c "select count(*) from information_schema.columns where (table_name = 'tournaments' and column_name in ('start_time', 'end_time')) or (table_name = 'event_attendance' and column_name = 'tournament_id')")|$($T -c "select to_regprocedure('app_private.tournament_key(public.tournaments)') is null")" '0|t'
check '041 ロールバック: 大会だけを選んだリンクは無効化し、ほかの 041 以降のリンクは練習・公式戦だけの範囲(event_scope = 2)に戻す' "$($T -c "select (revoked_at is not null)::text from schedule_shares where title = '大会だけ'")|$($T -c "select string_agg(distinct event_scope::text, ',') from schedule_shares")|$(as_anon "select get_shared_schedule('$NEW_TOKEN')" | kinds_of)" 'true|2|official,practice'
check '041 ロールバック: 041 の前のリンクは変わらない' "$($T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) from (select id, team_id, token_hash, kinds, start_date, end_date, event_ids, official_game_ids, event_scope, title, deadline, expires_at, revoked_at from schedule_shares where title = '旧リンク') x")" "$(echo -n)$OLDLINK"
check '041 ロールバック: 大会の出欠は回答できなくなる(040と同じ)' "$(psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA -c "insert into event_attendance(team_id, event_kind, event_id, player_id, response) values ('$A', 'tournament', '$TA', '$PA1', null)" 2>&1 | grep -oE 'event_attendance_event_kind_check|この予定には回答できません' | head -1 | sed 's/.*/rejected/')" 'rejected'
check '041 ロールバック: 練習の出欠は従来どおり回答できる' "$(as_user $UA "update event_attendance set response = null where event_id = '$SA' returning coalesce(response, 'null')")" 'null'
# 再適用できる
$P -f supabase/migrations/041_tournament_schedule_attendance.sql 2>&1 | grep -v NOTICE
$P -f supabase/migrations/042_pro_unlock_requests.sql 2>&1 | grep -v NOTICE
check 'ロールバック後に 041・042 を再適用できる' "$($T -c "select count(*) from information_schema.columns where table_name = 'tournaments' and column_name in ('start_time', 'end_time')")|$($T -c "select to_regclass('public.pro_unlock_requests') is not null")" '2|t'

# ===== 適用直後の整合性(既存データが変わらないこと)。同じ初期データの別のデータベースで、適用前後の整合性確認SQLの結果を比べる =====
DB2=${DB}_integrity
bash tests/db/load_base.sh $DB2 >/dev/null 2>&1
P2="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB2 -q -v ON_ERROR_STOP=1"
T2="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB2 -q -tA"
for f in 036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share 040_practice_sessions; do $P2 -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE; done
$P2 -f tests/db/seed.sql 2>&1 | grep -v NOTICE
$P2 <<SQL
insert into tournaments(id, team_id, name, game_date) select gen_random_uuid(), id, '整合性確認の大会', current_date from teams;
insert into team_feature_grants(team_id, feature_key, grant_type, reason) select id, 'schedule', 'developer', 'test' from teams on conflict do nothing;
SQL
BEFORE=$($T2 -f supabase/checks/041_042_integrity_snapshot.sql)
$P2 -f supabase/migrations/041_tournament_schedule_attendance.sql 2>&1 | grep -v NOTICE
$P2 -f supabase/migrations/042_pro_unlock_requests.sql 2>&1 | grep -v NOTICE
check '適用直後の整合性: 041・042 の適用前後で、既存データの整合性確認SQLの結果(件数・md5)がすべて同じ' "$($T2 -f supabase/checks/041_042_integrity_snapshot.sql)" "$BEFORE"
$P2 -f supabase/rollbacks/042_pro_unlock_requests_rollback.sql 2>&1 | grep -v NOTICE
$P2 -f supabase/rollbacks/041_tournament_schedule_attendance_rollback.sql 2>&1 | grep -v NOTICE
check '切り戻し直後の整合性: 切り戻し後も、既存データの整合性確認SQLの結果がすべて同じ' "$($T2 -f supabase/checks/041_042_integrity_snapshot.sql)" "$BEFORE"
psql -h 127.0.0.1 -p $PGPORT -U postgres -q -c "drop database if exists $DB2" >/dev/null

echo "TOTAL $total / FAIL $fail"
