#!/bin/bash
# migration 043(出欠のメモ)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   確認: 既存の出欠の保全、メモの登録・変更・削除、メモだけの保存、通常の画面(PostgRESTのupsertと同じSQL)・共有リンクからの保存、
#         旧クライアントによるメモの消失の防止、未契約チーム・他チーム・共有リンクで選んでいない選手のメモの漏えい防止、
#         日時・場所の変更時の整合性、保存期間、共有リンクの公開範囲・緊急停止、無料開放・有料機能の設定、緊急対応SQL、切り戻しと再適用
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=attendance_notes_test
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
C=cccccccc-0000-0000-0000-000000000000   # 利用権限なし(未契約)
UA=00000000-0000-0000-0000-0000000000a1; UB=00000000-0000-0000-0000-0000000000b1; UC=00000000-0000-0000-0000-0000000000c1
PA1=aaaaaaaa-0000-0000-0000-0000000000a1; PA2=aaaaaaaa-0000-0000-0000-0000000000a2; PB1=bbbbbbbb-0000-0000-0000-0000000000b1; PC1=cccccccc-0000-0000-0000-0000000000c1
GUEST=aaaaaaaa-0000-0000-0000-0000000000f1
SA=aaaaaaaa-5555-0000-0000-000000000000; SOLD=aaaaaaaa-5555-0000-0000-0000000000ff; SB=bbbbbbbb-5555-0000-0000-000000000000; SC=cccccccc-5555-0000-0000-000000000000
TA=aaaaaaaa-1111-0000-0000-000000000000; GAO=00000000-0000-0000-0000-00000000aa0f; GAX=00000000-0000-0000-0000-00000000aa1f
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B'), ('$C', 'TEAM C');
insert into auth.users(id) values ('$UA'), ('$UB'), ('$UC');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UB'), ('$C', '$UC');
insert into players(id, team_id, name, number) values ('$PA1', '$A', '佐藤', 1), ('$PA2', '$A', '田中', 2), ('$PB1', '$B', 'B1', 1), ('$PC1', '$C', 'C1', 1);
insert into games(id, team_id, game_type, game_date, status) values ('$GAX', '$A', 'practice', current_date + 1, 'scheduled');
update players set guest_game_id = null;
insert into players(id, team_id, name, number, guest_game_id) values ('$GUEST', '$A', 'ゲスト', 99, '$GAX');
insert into practice_sessions(id, team_id, session_date, location) values ('$SA', '$A', current_date + 1, '体育館'), ('$SOLD', '$A', current_date - 400, null),
  ('$SB', '$B', current_date + 1, null), ('$SC', '$C', current_date + 1, null);
insert into tournaments(id, team_id, name, game_date) values ('$TA', '$A', '大会A', current_date + 3);
insert into games(id, team_id, game_type, tournament_id, game_date, status) values ('$GAO', '$A', 'official', '$TA', current_date + 3, 'scheduled');
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
-- 既存の出欠(043 の後も変わらないこと)
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'practice', '$SA', '$PA2', 'no', app_private.practice_session_key(s) from practice_sessions s where s.id = '$SA';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'official', '$GAO', '$PA1', 'maybe', app_private.schedule_key_of(g) from games g where g.id = '$GAO';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$B', 'practice', '$SB', '$PB1', 'yes', app_private.practice_session_key(s) from practice_sessions s where s.id = '$SB';
SQL
# 040 の関数で発行した共有リンク(event_scope = 2。期間内のすべて)。041・043 の後も大会を含めない(公開範囲を広げない)こと
OLD_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '旧リンク', null)")
$P -f supabase/migrations/041_tournament_schedule_attendance.sql 2>&1 | grep -v NOTICE
$P -f supabase/migrations/042_pro_unlock_requests.sql 2>&1 | grep -v NOTICE
# 041 以降の大会の出欠(既存のデータとして残ること)
$P -c "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) select '$A', 'tournament', '$TA', '$PA1', 'yes', app_private.tournament_key(t) from tournaments t where t.id = '$TA'"
NEW_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '', null)")
GRANTS0="$($T -c "select count(*) from team_feature_grants where revoked_at is null and feature_key = 'schedule'")|$($T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x::text), '')) from (select * from paid_features) x")"
ATT_COLS="team_id, event_kind, event_id, player_id, response, schedule_key, updated_at"
snap_att() { $T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.event_kind, x.event_id, x.player_id), '')) from (select $ATT_COLS from event_attendance) x"; }

check '確認SQL: 043 の precheck・適用状況・切り分けSQLが、適用前に実行できる' "$($T -f supabase/checks/043_precheck.sql >/dev/null 2>&1 && $T -f supabase/checks/043_applied_status.sql >/dev/null 2>&1 && $T -f supabase/checks/043_share_scope_diagnosis.sql >/dev/null 2>&1 && echo ok)" 'ok'
check '確認SQL: 適用前は has_041 = true、applied_043 = false' "$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f1-2)" 't|f'
check '切り分けSQL: 041 の前のリンク(scope 2)と 041 の後のリンク(scope 3)を区別して数える' "$($T -f supabase/checks/043_share_scope_diagnosis.sql | cut -d'|' -f1-4 | tr '\n' ' ')" '2|attendance|all-in-period|1 3|attendance,availability|all-in-period|1 '

# ===== 043 =====
PRE=$($T -f supabase/checks/043_precheck.sql | cut -d'|' -f4-10)
INTEGRITY_BEFORE=$($T -f supabase/checks/043_integrity_snapshot.sql)
ATT0=$(snap_att)
$P -f supabase/migrations/043_attendance_notes.sql 2>&1 | grep -v NOTICE
check '043 適用直後: 既存データの整合性確認SQL(21項目)が適用前と同じ' "$($T -f supabase/checks/043_integrity_snapshot.sql)" "$INTEGRITY_BEFORE"
check '043 適用直後: 出欠の件数・全列・共有リンクの数が precheck と同じ' "$($T -f supabase/checks/043_postcheck.sql | cut -d'|' -f4-10)" "$PRE"
check '043 適用直後: メモ 0件・不正なメモ 0件・共有リンクの関数は稼働中のまま(anon・authenticated)' "$($T -f supabase/checks/043_postcheck.sql | cut -d'|' -f1-3,10-13)" 't|0|0|f|anon=1 authenticated=1|f|0'
check '043 適用状況: 列・制約・トリガー・共有リンクの関数・メモの保存の設定がそろっている(共有リンク稼働・メモの保存稼働)' "$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f2-11)" 't|t|t|t|t|t|t|f|f|t'
check '043 権限: RLS・ポリシーは 041 と同じ、メモの列は authenticated だけ、共有リンクの関数は稼働中の権限、重複定義なし' "$($T -f supabase/checks/043_permissions_check.sql)" 't|5|t|t|select=1 insert=1 update=1|get_shared_schedule:0110 save_shared_attendance:0110 save_shared_attendance_note:0110|attendance_note_saving_enabled:0000 event_attendance_validate:0000|t|get_attendance_note_status:0010|t|get_shared_schedule=1 save_shared_attendance=1 save_shared_attendance_note=1|t|trigger=1 enabled=1 before_delete=1|event_attendance_note_delete_guard:0000|t|authenticated=1 anon=0'
check '043 適用状況: 停止中の削除の防止・共有リンクごとのメモの可否の列がある・メモの保存の関数の権限に食い違いがない' "$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f13-15)" 't|t|f'
check '043: 二重に適用しようとすると、何も変更せずに中断する' "$($T -f supabase/migrations/043_attendance_notes.sql 2>&1 | grep -o 'すでに適用されている' | head -1)|$($T -f supabase/checks/043_integrity_snapshot.sql | md5)" "すでに適用されている|$(echo "$INTEGRITY_BEFORE" | md5)"
check '043: 既存の出欠は変わらない(全列)' "$(snap_att)" "$ATT0"
check '043 適用直後: 既存の共有リンクはすべてメモに対応しない(postcheck の shares_notes_allowed = 0)' "$($T -f supabase/checks/043_postcheck.sql | cut -d'|' -f14)" '0'

# 既存の共有リンク(043 の適用前に発行)はメモに対応しない。メモの確認には 043 の適用後に発行したリンクを使う
PRE43_TOKEN=$NEW_TOKEN
NEW_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '', null)")
check '共有リンク: 043 の適用後に発行したリンクはメモに対応する(notes_allowed = true は列の既定値。発行の関数は変更なし)' "$($T -c "select string_agg(notes_allowed::text, ',' order by created_at) from schedule_shares")" 'false,false,true'

KEY_SA=$($T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$SA'")
KEY_TA=$($T -c "select app_private.tournament_key(t) from tournaments t where id = '$TA'")
# 通常の画面の保存は PostgREST の upsert(送った列だけを ON CONFLICT DO UPDATE SET で更新する)と同じSQLで確かめる
upsert_resp() { # $1 user $2 kind $3 event $4 player $5 response(sql) $6 key(sql)
  as_user $1 "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$A', '$2', '$3', '$4', $5, $6)
    on conflict (event_kind, event_id, player_id) do update set team_id = excluded.team_id, event_kind = excluded.event_kind, event_id = excluded.event_id,
    player_id = excluded.player_id, response = excluded.response, schedule_key = excluded.schedule_key returning coalesce(response, '-')"; }
upsert_note() { # $1 user $2 team $3 kind $4 event $5 player $6 note(sql)
  as_user $1 "insert into event_attendance(team_id, event_kind, event_id, player_id, note) values ('$2', '$3', '$4', '$5', $6)
    on conflict (event_kind, event_id, player_id) do update set team_id = excluded.team_id, event_kind = excluded.event_kind, event_id = excluded.event_id,
    player_id = excluded.player_id, note = excluded.note returning coalesce(note, '(null)')"; }
note_of() { $T -c "select coalesce(note, '(null)') || '|' || coalesce(response, '-') from event_attendance where event_id = '$1' and player_id = '$2'"; }

# --- 登録・変更・削除 ---
check 'メモ: 回答と一緒に登録できる(回答 → メモの順に保存)' "$(upsert_resp $UA practice $SA $PA1 "'yes'" "'$KEY_SA'")|$(upsert_note $UA $A practice $SA $PA1 "'30分遅れて到着します'")" 'yes|30分遅れて到着します'
check 'メモ: 変更できる(回答は変わらない)' "$(upsert_note $UA $A practice $SA $PA1 "'仕事が終わり次第参加します'")|$(note_of $SA $PA1)" '仕事が終わり次第参加します|仕事が終わり次第参加します|yes'
check 'メモ: 空文字で削除できる(未設定 = null)' "$(upsert_note $UA $A practice $SA $PA1 "''")|$(note_of $SA $PA1)" '(null)|(null)|yes'
check 'メモ: 空白だけ(全角スペース・改行を含む)は未設定' "$(upsert_note $UA $A practice $SA $PA1 "E'　 \n '")" '(null)'
check 'メモ: 前後の空白は除き、途中の改行は残す' "$(upsert_note $UA $A practice $SA $PA1 "E'  早退します\n20時頃  '" | tr '\n' '~')" '早退します~20時頃~'
check 'メモ: 300文字まで登録できる' "$(upsert_note $UA $A practice $SA $PA1 "repeat('あ', 300)" >/dev/null; $T -c "select char_length(note) from event_attendance where event_id = '$SA' and player_id = '$PA1'")" '300'
check 'メモ: 301文字は保存できない(DBの制約)' "$(upsert_note $UA $A practice $SA $PA1 "repeat('あ', 301)" | grep -o 'event_attendance_note_length' | head -1)" 'event_attendance_note_length'
check 'メモ: HTMLは文字のまま保存する(変換しない)' "$(upsert_note $UA $A practice $SA $PA1 "'<b>遅刻</b><script>x</script>'")" '<b>遅刻</b><script>x</script>'
check 'メモ: 回答のない選手もメモだけ登録できる(メモだけの保存)' "$(upsert_note $UA $A practice $SA $PA2 "'当日まで分かりません'")|$(upsert_note $UA $A tournament $TA $PA2 "'途中で早退します'")|$(note_of $TA $PA2)" '当日まで分かりません|途中で早退します|途中で早退します|-'
check 'メモ: 同じ選手でも予定ごとに別のメモ' "$(note_of $SA $PA2)/$(note_of $TA $PA2)" '当日まで分かりません|no/途中で早退します|-'
check 'メモ: 公式戦(個別の試合)には付けられない' "$(upsert_note $UA $A official $GAO $PA1 "'x'" | grep -o 'event_attendance_note_kind' | head -1)" 'event_attendance_note_kind'
check 'メモ: ゲスト選手は登録できない' "$(upsert_note $UA $A practice $SA $GUEST "'x'" | grep -o 'この選手は回答できません' | head -1)" 'この選手は回答できません'
check 'メモ: 保存期間を過ぎた予定には新しく付けられない' "$(upsert_note $UA $A practice $SOLD $PA1 "'x'" | grep -o 'schedule_expired' | head -1)" 'schedule_expired'

# --- 旧クライアント ---
upsert_note $UA $A practice $SA $PA1 "'30分遅れて到着します'" >/dev/null
check '旧クライアント: 出欠だけの保存(note を送らない)ではメモが消えない' "$(upsert_resp $UA practice $SA $PA1 "'maybe'" "'$KEY_SA'")|$(note_of $SA $PA1)" 'maybe|30分遅れて到着します|maybe'
check '旧クライアント: 回答の解除(response = null)でもメモは残る' "$(upsert_resp $UA practice $SA $PA1 "null" "null")|$(note_of $SA $PA1)" '-|30分遅れて到着します|-'
upsert_resp $UA practice $SA $PA1 "'yes'" "'$KEY_SA'" >/dev/null
check '旧クライアント: 共有リンクの出欠の保存(save_shared_attendance)でもメモは消えない' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', null)->>'status'; select save_shared_attendance('$NEW_TOKEN', '$SA', '$PA1', 'no', '$KEY_SA')->>'status'" | tr '\n' ' ')|$(note_of $SA $PA1)" 'ok ok |30分遅れて到着します|no'

# --- 日時・場所の変更 ---
$P -c "update practice_sessions set location = '別の体育館' where id = '$SA'"
NEWKEY_SA=$($T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$SA'")
check '日時・場所の変更: メモだけの変更は保存でき、回答は再確認待ち(古い schedule_key)のまま' "$(upsert_note $UA $A practice $SA $PA1 "'変更後もこの時間に参加します'")|$($T -c "select response || '|' || (schedule_key = '$KEY_SA') from event_attendance where event_id = '$SA' and player_id = '$PA1'")" '変更後もこの時間に参加します|no|true'
check '日時・場所の変更: 古い予定への回答は保存しない(schedule_stale。これまでどおり)' "$(upsert_resp $UA practice $SA $PA1 "'yes'" "'$KEY_SA'" | grep -o schedule_stale | head -1)" 'schedule_stale'
check '日時・場所の変更: 同じ回答・古い schedule_key の送り直しも schedule_stale(041 と同じ)' "$(upsert_resp $UA practice $SA $PA1 "'no'" "'$KEY_SA'" | grep -o schedule_stale | head -1)" 'schedule_stale'
check '日時・場所の変更: 最新の予定で回答し直すと確定し、メモは残る' "$(upsert_resp $UA practice $SA $PA1 "'yes'" "'$NEWKEY_SA'")|$(note_of $SA $PA1)" 'yes|変更後もこの時間に参加します|yes'
check '日時・場所の変更: 共有リンクからのメモだけの保存も、再確認待ちの回答を確定しない' "$($P -c "update practice_sessions set location = '体育館' where id = '$SA'"; as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA1', '共有リンクから変更')->>'status'")|$($T -c "select response || '|' || (schedule_key = '$NEWKEY_SA') || '|' || note from event_attendance where event_id = '$SA' and player_id = '$PA1'")" 'ok|yes|true|共有リンクから変更'
KEY_SA=$($T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$SA'")

# --- 権限・漏えい ---
check '権限: 同じチームのメンバーはメモを読める' "$(as_user $UA "select count(*) from event_attendance where note is not null")" '3'
check '権限: 他チームのメンバーはメモを読めない' "$(as_user $UB "select count(*) from event_attendance where team_id = '$A'")" '0'
check '権限: 他チームの予定・選手にはメモを付けられない(自分のチームIDを付けても)' "$(upsert_note $UB $B practice $SA $PB1 "'x'" | grep -oE 'row-level security|この予定には回答できません' | head -1 | sed 's/.*/rejected/')|$(upsert_note $UB $A practice $SA $PA1 "'x'" | grep -oE 'row-level security|violates' | head -1 | sed 's/.*/rejected/')" 'rejected|rejected'
check '権限: 未契約チームのメンバーは、自分のチームのメモも登録・取得できない(プロ版の利用権限)' "$(upsert_note $UC $C practice $SC $PC1 "'x'" | grep -o 'row-level security' | head -1)|$(as_user $UC "select count(*) from event_attendance")" 'row-level security|0'
check '権限: anon は出欠・メモを直接読めない' "$(as_anon "select count(*) from event_attendance" | grep -o 'permission denied' | head -1)" 'permission denied'

# --- 共有リンク ---
check '共有リンク: 選んだ選手のメモだけを返す(ほかの選手のメモは含めない)' "$(as_anon "select jsonb_path_query_array(get_shared_schedule('$NEW_TOKEN', '$PA2')->'member'->'attendance', '\$[*].note') ")" '["当日まで分かりません", "途中で早退します"]'
check '共有リンク: 選手を選ばない場合は、メモ・回答を返さない' "$(as_anon "select (get_shared_schedule('$NEW_TOKEN', null) ? 'member')::text || '|' || (get_shared_schedule('$NEW_TOKEN', null)::text like '%当日まで%')::text")" 'false|false'
check '共有リンク: share に event_scope と notes を返す' "$(as_anon "select (get_shared_schedule('$NEW_TOKEN', null)->'share'->>'event_scope') || '|' || (get_shared_schedule('$NEW_TOKEN', null)->'share'->>'notes')")" '3|true'
check '共有リンク: メモの登録・変更・削除(選んだ選手1人分)' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$TA', '$PA1', '仕事が終わり次第')->>'status'")|$(note_of $TA $PA1)|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$TA', '$PA1', '  ')->>'status'")|$(note_of $TA $PA1)" 'ok|仕事が終わり次第|yes|ok|(null)|yes'
check '共有リンク: 他チームの選手・ゲスト選手のメモは保存しない' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PB1', 'x')->>'status'")|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$GUEST', 'x')->>'status'")" 'forbidden|forbidden'
check '共有リンク: 公式戦・リンクの対象外の予定・他チームの予定には保存しない' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$GAO', '$PA1', 'x')->>'status'")|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SB', '$PA1', 'x')->>'status'")" 'out_of_scope|out_of_scope'
check '共有リンク: 301文字は保存しない' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA1', repeat('あ', 301))->>'status'")" 'invalid_request'
check '共有リンク: 不正なトークン・無効化したリンクでは保存しない' "$(as_anon "select save_shared_attendance_note('xxx', '$SA', '$PA1', 'x')->>'status'")|$(as_anon "select save_shared_attendance_note('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '$SA', '$PA1', 'x')->>'status'")" 'invalid|invalid'
AV_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['availability'], current_date, current_date + 6, null, '', null)")
check '共有リンク: 出欠回答を含まないリンク(参加可能時間だけ)ではメモを保存しない' "$(as_anon "select save_shared_attendance_note('$AV_TOKEN', '$SA', '$PA1', 'x')->>'status'")" 'forbidden'
check '公開範囲: 041 の前のリンク(scope 2)は大会を表示しない・043 の前のリンクのためメモを保存・取得しない' "$(as_anon "select jsonb_path_query_array(get_shared_schedule('$OLD_TOKEN', '$PA2')->'events', '\$[*].kind')")|$(as_anon "select save_shared_attendance_note('$OLD_TOKEN', '$TA', '$PA2', 'x')->>'status'")|$(as_anon "select jsonb_path_query_array(get_shared_schedule('$OLD_TOKEN', '$PA2')->'member'->'attendance', '\$[*].note')")|$(as_anon "select get_shared_schedule('$OLD_TOKEN', null)->'share'->>'event_scope'")" '["practice", "practice", "official"]|forbidden|[null]|2'
check '公開範囲: 041 の後のリンク(scope 3)は大会を表示する' "$(as_anon "select jsonb_path_query_array(get_shared_schedule('$NEW_TOKEN', null)->'events', '\$[*].kind')")" '["practice", "practice", "official", "tournament"]'
check '公開範囲: 共有リンクの設定(範囲・対象)は 043 で変わらない' "$($T -c "select string_agg(event_scope::text, ',' order by created_at) from schedule_shares")" '2,3,3,3'
$P -c "update schedule_shares set revoked_at = now() where token_hash = encode(extensions.digest('$AV_TOKEN', 'sha256'), 'hex')"
check '共有リンク: 無効化したリンクでは保存しない' "$(as_anon "select save_shared_attendance_note('$AV_TOKEN', '$SA', '$PA1', 'x')->>'status'")" 'revoked'
$P -c "delete from team_feature_grants where team_id = '$A'"
check '共有リンク: プロ版の利用権限がなくなったチームのリンクでは、閲覧・メモの保存をしない' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', '$PA1')->>'status'")|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA1', 'x')->>'status'")" 'unavailable|unavailable'
check '権限: プロ版の利用権限がなくなると、メンバーもメモを読めない' "$(as_user $UA "select count(*) from event_attendance where note is not null")" '0'
$P -c "insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test')"

# --- 共有リンクの緊急停止 ---
$P -f supabase/ops/039_disable_share_links.sql >/dev/null 2>&1
check '緊急停止(039 の手順): メモの保存の関数も保存しない(関数の中で確認)' "$($T -c "select public.save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA1', 'x')->>'status'")|$(note_of $SA $PA1)" 'unavailable|共有リンクから変更|yes'
$P -f supabase/ops/039_enable_share_links.sql >/dev/null 2>&1
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
check '緊急停止(043 の手順): 7つの関数すべての実行権限を外す' "$($T -f supabase/checks/043_permissions_check.sql | cut -d'|' -f6)" 'get_shared_schedule:0000 save_shared_attendance:0000 save_shared_attendance_note:0000'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '緊急停止(043 の手順): 再開で元の権限に戻る' "$($T -f supabase/checks/043_permissions_check.sql | cut -d'|' -f6)" 'get_shared_schedule:0110 save_shared_attendance:0110 save_shared_attendance_note:0110'

# --- メモの保存の停止(データを保持) ---
$P -f supabase/ops/043_disable_notes.sql >/dev/null 2>&1
check 'メモの保存の停止: メモの保存は権限のエラー、出欠の回答は保存できる、登録済みのメモは残る' "$(upsert_note $UA $A practice $SA $PA2 "'x'" | grep -o 'permission denied' | head -1)|$(upsert_resp $UA practice $SA $PA2 "'yes'" "'$KEY_SA'")|$(note_of $SA $PA2)|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA2', 'x')" | grep -o 'permission denied' | head -1)" 'permission denied|yes|当日まで分かりません|yes|permission denied'
check 'メモの保存の停止: 適用状況SQLで notes_stopped = true・share_notes_active = false' "$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f10,11)" 't|f'
$P -f supabase/ops/043_enable_notes.sql >/dev/null 2>&1
check 'メモの保存の再開: メモを保存できる・権限が 043 の適用時と同じ' "$(upsert_note $UA $A practice $SA $PA2 "'再開後のメモ'")|$($T -f supabase/checks/043_permissions_check.sql | cut -d'|' -f5,6)" '再開後のメモ|select=1 insert=1 update=1|get_shared_schedule:0110 save_shared_attendance:0110 save_shared_attendance_note:0110'

# --- 共有リンクの停止・再開と、メモの保存の停止・再開は独立している ---
SHARE_ACL() { $T -f supabase/checks/043_permissions_check.sql | cut -d'|' -f6; }
STATUS() { $T -f supabase/checks/043_applied_status.sql | cut -d'|' -f9,10,11; }   # share_links_stopped|notes_stopped|share_notes_active
NOTE_STATUS() { as_user $UA "select public.get_attendance_note_status()->>'saving_enabled'"; }
check '独立: 初期状態は 共有リンク稼働・メモの保存稼働・共有リンクからメモを保存できる(アプリの状態取得も true)' "$(STATUS)|$(as_anon "select get_shared_schedule('$NEW_TOKEN', '$PA2')->'share'->>'notes'")|$(NOTE_STATUS)" 'f|f|t|true|true'
check '共有リンク: share.notes_supported = true(043 の適用後)・share.notes はメモの保存の状態' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', null)->'share'->>'notes_supported'")" 'true'
check 'メモの保存の状態の取得: anon は実行できない・停止の状態だけを返す(チーム・メモのデータは返さない)' "$(as_anon "select public.get_attendance_note_status()" | grep -o 'permission denied' | head -1)|$(as_user $UA "select string_agg(k, ',') from jsonb_object_keys(public.get_attendance_note_status()) k")" 'permission denied|saving_enabled'
# (1) メモの保存を止めてから、共有リンクを停止(043)→ 再開(043)
$P -f supabase/ops/043_disable_notes.sql >/dev/null 2>&1
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
check '独立(043): メモの保存の停止中に共有リンクを停止すると、両方とも停止' "$(STATUS)|$(SHARE_ACL)" 't|t|f|get_shared_schedule:0000 save_shared_attendance:0000 save_shared_attendance_note:0000'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '独立(043): 共有リンクを再開しても、メモの保存は止まったまま(メモの保存の関数の実行権限は戻らない)' "$(STATUS)|$(SHARE_ACL)" 'f|t|f|get_shared_schedule:0110 save_shared_attendance:0110 save_shared_attendance_note:0000'
check '独立(043): 共有リンクの再開後、共有リンクの閲覧・出欠の保存はでき、メモの欄は出さない(notes = false)・メモは保存できない' \
  "$(as_anon "select get_shared_schedule('$NEW_TOKEN', '$PA2')->'share'->>'notes'")|$(as_anon "select save_shared_attendance('$NEW_TOKEN', '$SA', '$PA2', 'yes', '$KEY_SA')->>'status'")|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA2', '再開で保存されてはいけない')" | grep -o 'permission denied' | head -1)|$(note_of $SA $PA2)" \
  'false|ok|permission denied|再開後のメモ|yes'
check '独立(043): 共有リンクの再開後も、アプリからのメモの保存は止まったまま(アプリの状態取得も false)' "$(upsert_note $UA $A practice $SA $PA2 "'x'" | grep -o 'permission denied' | head -1)|$(note_of $SA $PA2)|$(NOTE_STATUS)" 'permission denied|再開後のメモ|yes|false'
# (2) 039 の手順で停止 → 再開しても同じ
$P -f supabase/ops/039_disable_share_links.sql >/dev/null 2>&1
$P -f supabase/ops/039_enable_share_links.sql >/dev/null 2>&1
check '独立(039): 039 の手順で共有リンクを停止・再開しても、メモの保存は止まったまま' "$(STATUS)|$(SHARE_ACL)|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA2', 'x')" | grep -o 'permission denied' | head -1)" 'f|t|f|get_shared_schedule:0110 save_shared_attendance:0110 save_shared_attendance_note:0000|permission denied'
# (3) 停止中に、誤って権限だけを戻しても(手作業の GRANT など)、設定が停止ならメモは保存されない
$P -c "grant insert, update on table public.event_attendance to authenticated; grant execute on function public.save_shared_attendance_note(text, uuid, uuid, text) to anon, authenticated" >/dev/null
check '独立: 停止中に権限だけが戻っても、トリガーがアプリからのメモの保存・削除を拒否し、共有リンクの関数は unavailable' \
  "$(upsert_note $UA $A practice $SA $PA2 "'x'" | grep -o 'attendance_note_disabled' | head -1)|$(upsert_note $UA $A practice $SA $PA2 "null" | grep -o 'attendance_note_disabled' | head -1)|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA2', 'x')->>'status'")|$(note_of $SA $PA2)" \
  'attendance_note_disabled|attendance_note_disabled|unavailable|再開後のメモ|yes'
check '独立: 停止中も、メモを送らない出欠の保存(旧クライアント・共有リンク)はでき、メモは残る' "$(upsert_resp $UA practice $SA $PA2 "'maybe'" "'$KEY_SA'")|$(as_anon "select save_shared_attendance('$NEW_TOKEN', '$SA', '$PA2', 'yes', '$KEY_SA')->>'status'")|$(note_of $SA $PA2)" 'maybe|ok|再開後のメモ|yes'
$P -f supabase/ops/043_disable_notes.sql >/dev/null 2>&1   # 権限を停止中の状態に戻す
# (4) 共有リンクを止めてから、メモの保存を停止 → 再開しても、共有リンクは止まったまま
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
$P -f supabase/ops/043_enable_notes.sql >/dev/null 2>&1
check '独立: メモの保存を再開しても、共有リンクの停止は解除されない(アプリからのメモの保存だけ再開・アプリの状態取得は true)' "$(STATUS)|$(SHARE_ACL)|$(upsert_note $UA $A practice $SA $PA2 "'アプリから再開'")|$(NOTE_STATUS)" 't|f|f|get_shared_schedule:0000 save_shared_attendance:0000 save_shared_attendance_note:0000|アプリから再開|true'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '独立: 両方を再開すると、共有リンクからのメモの保存も再開する' "$(STATUS)|$(SHARE_ACL)|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA2', '再開後のメモ')->>'status'")|$(as_anon "select get_shared_schedule('$NEW_TOKEN', '$PA2')->'share'->>'notes'")" 'f|f|t|get_shared_schedule:0110 save_shared_attendance:0110 save_shared_attendance_note:0110|ok|true'
check '独立: メモの保存の停止・再開の設定は anon・authenticated から読み書きできない' "$(as_user $UA "update app_private.attendance_note_switch set saving_enabled = false" | grep -o 'permission denied' | head -1)|$(as_anon "select saving_enabled from app_private.attendance_note_switch" | grep -o 'permission denied' | head -1)|$($T -f supabase/checks/043_permissions_check.sql | cut -d'|' -f7,8)" 'permission denied|permission denied|attendance_note_saving_enabled:0000 event_attendance_validate:0000|t'

# --- 既存の共有リンク(043 の適用前に発行)のメモの公開範囲 ---
check '既存のリンク: メモの欄の対象外(notes_supported = false・notes = false)・メモを返さない・保存しない' \
  "$(as_anon "select get_shared_schedule('$PRE43_TOKEN', '$PA1')->'share'->>'notes_supported'")|$(as_anon "select get_shared_schedule('$PRE43_TOKEN', '$PA1')->'share'->>'notes'")|$(as_anon "select count(*) from jsonb_array_elements(get_shared_schedule('$PRE43_TOKEN', '$PA1')->'member'->'attendance') e where e->>'note' is not null")|$(as_anon "select save_shared_attendance_note('$PRE43_TOKEN', '$SA', '$PA1', '既存リンクから')->>'status'")" \
  'false|false|0|forbidden'
check '既存のリンク: 練習・公式戦・大会・出欠・参加可能時間の公開範囲は変わらない(scope 3 のリンクは大会を表示・出欠を返す・出欠を保存できる)' \
  "$(as_anon "select jsonb_path_query_array(get_shared_schedule('$PRE43_TOKEN', null)->'events', '\$[*].kind')")|$(as_anon "select jsonb_typeof(get_shared_schedule('$PRE43_TOKEN', '$PA1')->'member'->'availability')")|$(as_anon "select count(*) > 0 from jsonb_array_elements(get_shared_schedule('$PRE43_TOKEN', '$PA1')->'member'->'attendance') e where e->>'response' is not null")" \
  '["practice", "practice", "official", "tournament"]|array|t'
check 'Preview用: share.is_test_team(開発・テスト専用チームか)を返す' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', null)->'share'->>'is_test_team'")|$($P -c "insert into team_attributes(team_id, is_test_team) values ('$A', true) on conflict (team_id) do update set is_test_team = true"; as_anon "select get_shared_schedule('$NEW_TOKEN', null)->'share'->>'is_test_team'")" 'false|true'
$P -c "update team_attributes set is_test_team = false where team_id = '$A'"

# --- メモだけの変更の判定(識別情報・再確認待ち・同じメモの再送・削除・保存期間) ---
SN=aaaaaaaa-5555-0000-0000-0000000000e1
$P -c "insert into practice_sessions(id, team_id, session_date, location) values ('$SN', '$A', current_date + 1, '旧会場')"
KEY_SN_OLD=$($T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$SN'")
upsert_resp $UA practice $SN $PA1 "'yes'" "'$KEY_SN_OLD'" >/dev/null
upsert_note $UA $A practice $SN $PA1 "'最初のメモ'" >/dev/null
$P -c "update practice_sessions set location = '新会場' where id = '$SN'"
KEY_SN=$($T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$SN'")
row_sn() { $T -c "select coalesce(response, '-') || '|' || coalesce((schedule_key = '$KEY_SN_OLD')::text, 'null') || '|' || coalesce(note, '(null)') from event_attendance where event_id = '$SN' and player_id = '$1'"; }
check '判定: 再確認待ちの回答に、メモだけを変更できる(回答は再確認待ちのまま・schedule_key は変わらない)' "$(upsert_note $UA $A practice $SN $PA1 "'変更したメモ'")|$(row_sn $PA1)" '変更したメモ|yes|true|変更したメモ'
check '判定: 同じメモの再送(アプリ)はエラーにならず、再確認待ちの回答も変わらない' "$(upsert_note $UA $A practice $SN $PA1 "'変更したメモ'")|$(row_sn $PA1)" '変更したメモ|yes|true|変更したメモ'
check '判定: 同じメモの再送(共有リンク)もエラーにならず、再確認待ちの回答は変わらない' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SN', '$PA1', '変更したメモ')->>'status'")|$(row_sn $PA1)" 'ok|yes|true|変更したメモ'
check '判定: 回答を古い schedule_key で送り直すと、これまでどおり schedule_stale(回答の照合は迂回できない)' "$(upsert_resp $UA practice $SN $PA1 "'yes'" "'$KEY_SN_OLD'" | grep -o 'schedule_stale' | head -1)|$(row_sn $PA1)" 'schedule_stale|yes|true|変更したメモ'
check '判定: 識別情報(選手)とメモを同時に変える更新は、メモだけの変更として扱わない(回答の照合で schedule_stale)' "$($T -c "update event_attendance set player_id = '$PA2', note = '移したメモ' where event_id = '$SN' and player_id = '$PA1'" 2>&1 | grep -o 'schedule_stale' | head -1)|$(row_sn $PA1)" 'schedule_stale|yes|true|変更したメモ'
check '判定: 識別情報(チーム)とメモを同時に変える更新は、チームと予定の整合性の確認で拒否する' "$($T -c "update event_attendance set team_id = '$B', note = '移したメモ' where event_id = '$SN' and player_id = '$PA1'" 2>&1 | grep -o 'この予定には回答できません' | head -1)|$(row_sn $PA1)" 'この予定には回答できません|yes|true|変更したメモ'
check '判定: 識別情報(予定)とメモを同時に変える更新も拒否する(古い schedule_key のまま別の予定へ移せない)' "$($T -c "update event_attendance set event_id = '$SA', note = '移したメモ' where event_id = '$SN' and player_id = '$PA1'" 2>&1 | grep -oE 'schedule_stale|duplicate key' | head -1)|$(row_sn $PA1)" 'schedule_stale|yes|true|変更したメモ'
check '判定: メモの削除(null)ができ、再確認待ちの回答は変わらない' "$(upsert_note $UA $A practice $SN $PA1 "null")|$(row_sn $PA1)" '(null)|yes|true|(null)'
check '判定: 保存期間を過ぎた予定には、メモを登録できない' "$(upsert_note $UA $A practice $SOLD $PA1 "'期限切れのメモ'" | grep -o 'schedule_expired' | head -1)|$($T -c "select count(*) from event_attendance where event_id = '$SOLD' and note is not null")" 'schedule_expired|0'

# --- メモの保存の停止中の直接の削除 ---
upsert_note $UA $A practice $SN $PA1 "'削除させないメモ'" >/dev/null
upsert_resp $UA practice $SN $PA2 "'no'" "'$KEY_SN'" >/dev/null   # メモのない出欠
$P -f supabase/ops/043_disable_notes.sql >/dev/null 2>&1
check '停止中の削除: メモのある出欠の行は、アプリ(authenticated)から直接削除できない(メモは残る)' "$(as_user $UA "delete from event_attendance where event_id = '$SN' and player_id = '$PA1'" | grep -o 'attendance_note_disabled' | head -1)|$(row_sn $PA1)" 'attendance_note_disabled|yes|true|削除させないメモ'
check '停止中の削除: メモのない出欠の行は、これまでどおり削除できる' "$(as_user $UA "delete from event_attendance where event_id = '$SN' and player_id = '$PA2' returning response")|$($T -c "select count(*) from event_attendance where event_id = '$SN' and player_id = '$PA2'")" 'no|0'
check '停止中の削除: 出欠の回答の解除(response = null の保存)はでき、メモは残る' "$(upsert_resp $UA practice $SN $PA1 "null" "null")|$(row_sn $PA1)" '-|-|null|削除させないメモ'
check '停止中の削除: anon は出欠を直接削除できない(権限がない)' "$(as_anon "delete from event_attendance where event_id = '$SN'" | grep -o 'permission denied' | head -1)" 'permission denied'
check '停止中の削除: 運営者(postgres)の削除は止めない' "$($T -c "begin; delete from event_attendance where event_id = '$SN' and player_id = '$PA1'; select count(*) from event_attendance where event_id = '$SN' and player_id = '$PA1'; rollback;" | head -1)" '0'
check '停止中の削除: 予定の削除に伴う連鎖削除(アプリから予定を削除)は止めない' "$(as_user $UA "delete from practice_sessions where id = '$SN' returning 'deleted'")|$($T -c "select count(*) from event_attendance where event_id = '$SN'")" 'deleted|0'
SP2=aaaaaaaa-5555-0000-0000-0000000000e2
$P -c "insert into players(id, team_id, name, number) values ('aaaaaaaa-0000-0000-0000-0000000000a9', '$A', '削除する選手', 9); insert into practice_sessions(id, team_id, session_date) values ('$SP2', '$A', current_date + 2); alter table event_attendance disable trigger trg_event_attendance_validate; insert into event_attendance(team_id, event_kind, event_id, player_id, note) values ('$A', 'practice', '$SP2', 'aaaaaaaa-0000-0000-0000-0000000000a9', '選手のメモ'); alter table event_attendance enable trigger trg_event_attendance_validate" >/dev/null
check '停止中の削除: 選手の削除に伴う連鎖削除は止めない' "$(as_user $UA "delete from players where id = 'aaaaaaaa-0000-0000-0000-0000000000a9' returning 'deleted'")|$($T -c "select count(*) from event_attendance where event_id = '$SP2'")" 'deleted|0'
$P -c "alter table event_attendance disable trigger trg_event_attendance_validate; insert into event_attendance(team_id, event_kind, event_id, player_id, note) values ('$A', 'practice', '$SOLD', '$PA1', '期限切れのメモ(停止中)'); alter table event_attendance enable trigger trg_event_attendance_validate" >/dev/null
check '停止中の削除: 保存期間を過ぎたデータの削除処理は止めない' "$($T -c "select app_private.purge_expired_schedule_data()->>'status'")|$($T -c "select count(*) from event_attendance where event_id = '$SOLD'")" 'ok|0'
$P -c "insert into practice_sessions(id, team_id, session_date) values ('$SN', '$A', current_date + 1)" >/dev/null
$P -f supabase/ops/043_enable_notes.sql >/dev/null 2>&1
upsert_note $UA $A practice $SN $PA1 "'再開後に削除するメモ'" >/dev/null
check '再開後の削除: メモの保存を再開すると、メモのある出欠の行もこれまでどおり削除できる・権限は 043 の適用時と同じ' "$(as_user $UA "delete from event_attendance where event_id = '$SN' and player_id = '$PA1' returning 'deleted'")|$($T -f supabase/checks/043_permissions_check.sql | cut -d'|' -f5,16)" 'deleted|select=1 insert=1 update=1|authenticated=1 anon=0'

# --- 共有リンクのメモの保存: 予定の行のロックと、ロック後の最新の開催日・チーム・共有期間・保存期間の確認 ---
SC=aaaaaaaa-5555-0000-0000-0000000000c1; TC=aaaaaaaa-1111-0000-0000-0000000000c1
$P -c "insert into practice_sessions(id, team_id, session_date, location) values ('$SC', '$A', current_date + 2, '会場C'); insert into tournaments(id, team_id, name, game_date) values ('$TC', '$A', '大会C', current_date + 3)" >/dev/null
row_c() { $T -c "select coalesce(response, '-') || '|' || coalesce(schedule_key, '-') || '|' || coalesce(note, '(null)') from event_attendance where event_id = '$1' and player_id = '$PA1'"; }
check 'ロック: 共有期間内の練習・大会には、共有リンクからメモを保存できる' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SC', '$PA1', '期間内の練習')->>'status'")|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$TC', '$PA1', '期間内の大会')->>'status'")|$(row_c $SC)|$(row_c $TC)" 'ok|ok|-|-|期間内の練習|-|-|期間内の大会'
$P -c "update practice_sessions set session_date = current_date + 30 where id = '$SC'; update tournaments set game_date = current_date + 30 where id = '$TC'" >/dev/null
check 'ロック: 共有期間の外へ移動した練習・大会には保存しない(out_of_scope・メモは変わらない)' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SC', '$PA1', '期間外')->>'status'")|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$TC', '$PA1', '期間外')->>'status'")|$(row_c $SC)|$(row_c $TC)" 'out_of_scope|out_of_scope|-|-|期間内の練習|-|-|期間内の大会'
$P -c "update practice_sessions set session_date = current_date + 2 where id = '$SC'; update tournaments set game_date = current_date + 3 where id = '$TC'" >/dev/null
# 並行実行: 予定の日付を共有期間の外へ変える更新(未確定でロックを持ったまま2秒待つ)の途中でメモを保存する。
# メモの保存は予定の行のロックで待ち、更新の確定後の最新の開催日で確かめるため、共有期間の外へのメモの保存は成立しない
concurrent() { # $1 practice|tournament $2 event $3 commit|rollback
  local tbl col; if [ "$1" = practice ]; then tbl=practice_sessions; col=session_date; else tbl=tournaments; col=game_date; fi
  $T -c "begin; update $tbl set $col = current_date + 30 where id = '$2'; select pg_sleep(2); $3;" >/dev/null 2>&1 &
  local bg=$!
  sleep 0.5
  local t0=$(date +%s)
  local st=$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$2', '$PA1', '並行で保存したメモ')->>'status'")
  local waited=$(( $(date +%s) - t0 ))
  wait $bg
  echo "$st|$([ $waited -ge 1 ] && echo waited || echo nowait)"
}
check '並行実行(練習): 予定の変更の確定を待ってから確かめ、共有期間の外へのメモの保存は成立しない' "$(concurrent practice $SC commit)|$(row_c $SC)" 'out_of_scope|waited|-|-|期間内の練習'
check '並行実行(大会): 予定の変更の確定を待ってから確かめ、共有期間の外へのメモの保存は成立しない' "$(concurrent tournament $TC commit)|$(row_c $TC)" 'out_of_scope|waited|-|-|期間内の大会'
$P -c "update practice_sessions set session_date = current_date + 2 where id = '$SC'; update tournaments set game_date = current_date + 3 where id = '$TC'" >/dev/null
check '並行実行(練習): 予定の変更が取り消された(rollback)場合は、待った後に保存できる' "$(concurrent practice $SC rollback)|$(row_c $SC)" 'ok|waited|-|-|並行で保存したメモ'
check '並行実行(大会): 予定の変更が取り消された(rollback)場合は、待った後に保存できる' "$(concurrent tournament $TC rollback)|$(row_c $TC)" 'ok|waited|-|-|並行で保存したメモ'
# 保存期間: 共有期間に含まれていても、開催日から1年を過ぎた予定には保存しない(ロック後の開催日で確認)
OLD_SHARE_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '', null)")
$P -c "update schedule_shares set start_date = current_date - 410 where token_hash = encode(extensions.digest('$OLD_SHARE_TOKEN', 'sha256'), 'hex')" >/dev/null
check '保存期間: 共有期間に含まれていても、保存期間を過ぎた予定にはメモを保存しない' "$(as_anon "select save_shared_attendance_note('$OLD_SHARE_TOKEN', '$SOLD', '$PA1', '期限切れ')->>'status'")|$($T -c "select count(*) from event_attendance where event_id = '$SOLD' and note is not null")" 'out_of_scope|0'
# 再確認待ちの回答: 共有リンクからのメモだけの保存は従来どおり(日時・場所の変更だけを理由に拒否しない。回答は再確認待ちのまま)
KEY_SC=$($T -c "select app_private.practice_session_key(s) from practice_sessions s where id = '$SC'")
as_anon "select save_shared_attendance('$NEW_TOKEN', '$SC', '$PA1', 'yes', '$KEY_SC')" >/dev/null
$P -c "update practice_sessions set location = '会場Cの変更後' where id = '$SC'" >/dev/null
check '再確認待ち: 共有リンクからのメモだけの保存はでき、回答・schedule_key は変わらない(再確認待ちのまま)' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SC', '$PA1', '会場変更後のメモ')->>'status'")|$(row_c $SC)|$($T -c "select schedule_key <> app_private.practice_session_key(s) from event_attendance ea join practice_sessions s on s.id = ea.event_id where ea.event_id = '$SC' and ea.player_id = '$PA1'")" "ok|yes|$KEY_SC|会場変更後のメモ|t"
$P -c "delete from practice_sessions where id = '$SC'; delete from tournaments where id = '$TC'; delete from schedule_shares where token_hash = encode(extensions.digest('$OLD_SHARE_TOKEN', 'sha256'), 'hex')" >/dev/null   # 以降のテストに影響させない

# --- 039 の手順で共有リンクを再開した場合の、share.notes とメモの保存の関数の実行権限の一致 ---
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
$P -f supabase/ops/039_enable_share_links.sql >/dev/null 2>&1
check '039 の手順で再開: メモの保存の関数の実行権限は戻らず、share.notes = false(入力欄を出さない)・確認SQLで食い違いを検出' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', null)->'share'->>'notes'")|$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA1', 'x')" | grep -o 'permission denied' | head -1)|$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f15)" 'false|permission denied|t'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '039 の手順で再開した後: 043_enable_share_links.sql で直る(share.notes = true・食い違いなし)' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', null)->'share'->>'notes'")|$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f15)" 'true|f'
$P -f supabase/ops/043_disable_notes.sql >/dev/null 2>&1
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
$P -f supabase/ops/039_enable_share_links.sql >/dev/null 2>&1
check 'メモの保存の停止中に 039 の手順で共有リンクを再開: メモの保存は止まったまま・食い違いなし' "$(as_anon "select get_shared_schedule('$NEW_TOKEN', null)->'share'->>'notes'")|$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f10,15)" 'false|t|f'
$P -f supabase/ops/043_enable_notes.sql >/dev/null 2>&1
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
$P -c "delete from practice_sessions where id in ('$SN', '$SP2')" >/dev/null   # 以降のテストに影響させない

# --- 予定の削除・保存期間 ---
$P -c "insert into practice_sessions(id, team_id, session_date) values ('aaaaaaaa-5555-0000-0000-0000000000d1', '$A', current_date + 2)"
upsert_note $UA $A practice aaaaaaaa-5555-0000-0000-0000000000d1 $PA1 "'削除される予定'" >/dev/null
check '予定の削除: 出欠の行と一緒にメモも削除される' "$($P -c "delete from practice_sessions where id = 'aaaaaaaa-5555-0000-0000-0000000000d1'"; $T -c "select count(*) from event_attendance where event_id = 'aaaaaaaa-5555-0000-0000-0000000000d1'")" '0'
check '保存期間: 確認SQLの期待値(行ごと削除・削除処理は 043 で変えない・自動削除なし)' "$($T -f supabase/checks/043_retention_check.sql | cut -d'|' -f2,3,6)" 't|t|'
# 1年前の練習に、保存期間内だった時点のメモ(トリガーを通さずに入れる)を置き、削除処理(ローカルのみ)で消えることを確かめる
$P -c "alter table event_attendance disable trigger trg_event_attendance_validate; insert into event_attendance(team_id, event_kind, event_id, player_id, note) values ('$A', 'practice', '$SOLD', '$PA2', '昔のメモ'); alter table event_attendance enable trigger trg_event_attendance_validate"
check '保存期間: 開催日から1年を過ぎたメモは削除処理の対象(件数)' "$($T -f supabase/checks/043_retention_check.sql | cut -d'|' -f4)" '1'
check '保存期間: 削除処理(ローカルで実行)で期限切れのメモだけが削除され、ほかのメモは残る' "$($T -c "select app_private.purge_expired_schedule_data()->>'status'")|$($T -c "select count(*) from event_attendance where event_id = '$SOLD'")|$($T -c "select count(*) from event_attendance where note is not null")" 'ok|0|3'

check '無料開放・有料機能の設定は 043 で変わらない(テスト中の付け外しを戻した後)' "$($T -c "select count(*) from team_feature_grants where revoked_at is null and feature_key = 'schedule'")|$($T -c "select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x::text), '')) from (select * from paid_features) x")" "2|$(echo "$GRANTS0" | cut -d'|' -f2)"

# --- 切り戻しと再適用 ---
INTEGRITY_BEFORE_RB=$($T -f supabase/checks/043_integrity_snapshot.sql)
NOTE_ONLY=$($T -f supabase/checks/043_rollback_counts.sql | cut -d'|' -f2)
check '切り戻し: メモがあると、承認なしでは何も変更せずに中断する' "$($T -f supabase/rollbacks/043_attendance_notes_rollback.sql 2>&1 | grep -o 'メモがあるため中断しました' | head -1)|$($T -f supabase/checks/043_integrity_snapshot.sql | md5)|$($T -c "select count(*) from event_attendance where note is not null")" "メモがあるため中断しました|$(echo "$INTEGRITY_BEFORE_RB" | md5)|3"
$P -f supabase/ops/043_disable_notes.sql >/dev/null 2>&1   # 停止中に切り戻しても、テーブルの権限が 041 の状態に戻ること
sed "s/v_approve text := 'NO'/v_approve text := 'DELETE-043-NOTES'/" supabase/rollbacks/043_attendance_notes_rollback.sql | $P 2>&1 | grep -v NOTICE
AFTER_RB=$($T -f supabase/checks/043_integrity_snapshot.sql)
check '切り戻し: 確認SQL(043_rollback_verify)で、043 の追加物が残らず、変更した権限・関数が 041 の状態に戻っている' "$($T -f supabase/checks/043_rollback_verify.sql)" '|insert=1 update=1 delete=1|5|t|t|t|f'
check '切り戻し: event_attendance 以外の20項目は変わらない' "$(echo "$AFTER_RB" | cut -d'|' -f1-13,15-21)" "$(echo "$INTEGRITY_BEFORE_RB" | cut -d'|' -f1-13,15-21)"
check '切り戻し: event_attendance はメモだけの行の件数だけ減る' "$(( $(echo "$INTEGRITY_BEFORE_RB" | cut -d'|' -f14 | cut -d: -f1) - $(echo "$AFTER_RB" | cut -d'|' -f14 | cut -d: -f1) ))" "$NOTE_ONLY"
check '切り戻し: メモの保存の状態の取得の関数も削除' "$($T -c "select to_regprocedure('public.get_attendance_note_status()') is null")" 't'
check '切り戻し: 適用状況は未適用・メモの停止の設定も削除・共有リンクは稼働中のまま' "$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f2,7,8,9,10)" 'f|f|f|f|'
check '切り戻し: 出欠の回答は残る(練習・公式戦・大会)' "$($T -c "select string_agg(event_kind || ':' || response, ',' order by event_kind, player_id) from event_attendance where team_id = '$A' and response is not null")" 'official:maybe,practice:yes,practice:yes,tournament:yes'
check '切り戻し: テーブルの権限は 041 と同じ(テーブル単位の挿入・更新)・関数は 041 の定義・権限' "$($T -c "select has_table_privilege('authenticated', 'public.event_attendance', 'insert') and has_table_privilege('authenticated', 'public.event_attendance', 'update')")|$($T -f supabase/checks/041_042_permissions_check.sql | cut -d'|' -f6)" 't|create_schedule_share:0010 get_shared_schedule:0110 save_shared_attendance:0110'
check '切り戻し: 旧クライアント(041)の出欠の保存・共有リンクは動く' "$(upsert_resp $UA practice $SA $PA2 "'maybe'" "'$KEY_SA'")|$(as_anon "select save_shared_attendance('$NEW_TOKEN', '$SA', '$PA1', 'no', '$KEY_SA')->>'status'")|$(as_anon "select jsonb_array_length(get_shared_schedule('$NEW_TOKEN', null)->'events')")" 'maybe|ok|4'

# 緊急停止中に再適用すると、新しい関数にも実行権限を付けない(停止の状態を変えない)
$P -f supabase/ops/039_disable_share_links.sql >/dev/null 2>&1
$P -f supabase/migrations/043_attendance_notes.sql 2>&1 | grep -v NOTICE
check '再適用(緊急停止中): 適用でき、メモの保存の関数にも実行権限を付けない・メモの保存の設定は稼働' "$($T -f supabase/checks/043_applied_status.sql | cut -d'|' -f2,9,10)|$($T -f supabase/checks/043_postcheck.sql | cut -d'|' -f11-13)" 't|t|f|anon=0 authenticated=0|f|0'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '再適用: 切り戻し前に発行したリンクは、再適用後はメモに対応しない(既存のリンクと同じ扱い)' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA1', 'x')->>'status'")" 'forbidden'
NEW_TOKEN=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '', null)")
check '再適用: 共有リンクの再開後は、再適用後に発行したリンクでメモを登録・取得できる' "$(as_anon "select save_shared_attendance_note('$NEW_TOKEN', '$SA', '$PA1', '再適用後')->>'status'")|$(as_anon "select get_shared_schedule('$NEW_TOKEN', '$PA1')->'member'->'attendance'->0->>'note'")" 'ok|再適用後'

echo "----"
echo "合計 $total 件 / 失敗 $fail 件"
[ $fail -eq 0 ]
