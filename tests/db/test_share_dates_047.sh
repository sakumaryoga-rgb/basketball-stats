#!/bin/bash
# Migration 047(共有リンクの日付の個別選択)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start(127.0.0.1:55432)
#   使い方: bash tests/db/test_share_dates_047.sh [normal|repaired] [with046]
#     normal   … 036〜045 を順に適用した状態(既定)
#     repaired … 036〜045 → 本番と同じ不整合の再現(repro_prod_state.sql)→ 041 の修復(本番と同じ状態)
#     with046  … 047 の前に 046(お知らせのいいね)も適用する(046 と 047 を両方適用した状態の確認)
REPO=$(cd "$(dirname "$0")/../.." && pwd)
MODE=${1:-normal}
WITH046=${2:-}
PGPORT=${PGPORT:-55432}
DB=share047_test_$MODE
export PGTZ=Asia/Tokyo
export PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH
cd "$REPO"
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA"
fail=0
total=0
check() { total=$((total+1)); if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=$((fail+1)); fi; }
as_user() { $T -c "set role authenticated; set request.jwt.claims = '{\"sub\":\"$1\"}'; $2" 2>&1; }
as_anon() { $T -c "set role anon; set request.jwt.claims = ''; $1" 2>&1; }
key() { $T -c "select app_private.practice_session_key(s) from practice_sessions s where s.id = '$1'"; }
err() { grep -o "$1" | head -1; }

check 'Migration 036〜046 の原本を変更していない(git の作業ツリーで差分なし)' "$(git status --porcelain supabase/migrations | grep -v '047_' | wc -l | tr -d ' ')" '0'

bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in 036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share 040_practice_sessions; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
A=aaaaaaaa-0000-0000-0000-000000000000; B=bbbbbbbb-0000-0000-0000-000000000000
UA=00000000-0000-0000-0000-0000000000a1; UB=00000000-0000-0000-0000-0000000000b1
PA1=aaaaaaaa-0000-0000-0000-0000000000a1; PB1=bbbbbbbb-0000-0000-0000-0000000000b1
S1=aaaaaaaa-5555-0000-0000-000000000001; S2=aaaaaaaa-5555-0000-0000-000000000002; S3=aaaaaaaa-5555-0000-0000-000000000003
SB=bbbbbbbb-5555-0000-0000-000000000000; TA=aaaaaaaa-1111-0000-0000-000000000000; GO=aaaaaaaa-2222-0000-0000-000000000000
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B');
insert into auth.users(id) values ('$UA'), ('$UB');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UB');
insert into players(id, team_id, name, number) values ('$PA1', '$A', '佐藤', 1), ('$PB1', '$B', 'B1', 1);
update players set guest_game_id = null;
-- 予定: +1 に練習2件(S1・S2)、+3 に練習(S3)、+3 に公式戦(GO)、+8 は予定なし、他チームの練習(+1)
insert into practice_sessions(id, team_id, session_date, location) values ('$S1', '$A', current_date + 1, '体育館'), ('$S2', '$A', current_date + 1, '公園'),
  ('$S3', '$A', current_date + 3, null), ('$SB', '$B', current_date + 1, null);
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
SQL
OLD040=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '040のリンク', null)")
for f in 041_tournament_schedule_attendance 042_pro_unlock_requests 043_attendance_notes 044_log_tables_least_privilege 045_log_insert_masking; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
$T -c "insert into tournaments(id, team_id, name, game_date) values ('$TA', '$A', '大会', current_date + 3)" >/dev/null
$T -c "insert into games(id, team_id, game_type, tournament_id, game_date, status, opponent_name) values ('$GO', '$A', 'official', '$TA', current_date + 3, 'scheduled', '相手')" >/dev/null
if [ "$MODE" = repaired ]; then
  $P -f tests/db/repair_041/repro_prod_state.sql 2>&1 | grep -v NOTICE
  check '本番と同じ状態: 修復前確認 = A' "$($T -f supabase/ops/repair_041/01_修復前確認.sql | cut -d'|' -f1)" 'A: 修復の対象(報告された本番の不整合と一致)'
  $P -f supabase/ops/repair_041/03_修復.sql 2>&1 | grep -v NOTICE >/dev/null
  check '本番と同じ状態: 041 の修復後確認の state = C(修復済み)' "$($T -f supabase/ops/repair_041/04_修復後確認.sql | cut -d'|' -f1 | cut -c1-2)" 'C:'
fi
OLD_ALL=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '期間内のすべて', null)")
OLD_SEL=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$S1']::uuid[], 'S1だけ', null)")
if [ "$WITH046" = with046 ]; then
  $P -f supabase/migrations/046_announcement_likes.sql 2>&1 | grep -v NOTICE
  check '046 を先に適用(046 の適用後確認の1列目)' "$($T -f supabase/checks/046_postcheck.sql | cut -d'|' -f1)" 't'
fi

fnmd5() { $T -c "select string_agg(md5(pg_get_functiondef(to_regprocedure(s))), ',' order by s) from unnest(array[
  'app_private.schedule_share_events(public.schedule_shares)', 'public.get_shared_schedule(text, uuid)', 'public.save_shared_availability(text, uuid, jsonb)',
  'public.save_shared_attendance(text, uuid, uuid, text, text)', 'public.save_shared_attendance_note(text, uuid, uuid, text)',
  'public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)']) s"; }
acl() { $T -c "select string_agg(p.proname || ':' || coalesce(p.proacl::text, ''), ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('get_shared_schedule', 'save_shared_availability', 'save_shared_attendance', 'save_shared_attendance_note', 'create_schedule_share', 'list_schedule_shares', 'manage_schedule_share')"; }
evs() { as_anon "select string_agg(e->>'kind' || ':' || (e->>'id'), ',' order by e->>'id') from jsonb_array_elements(get_shared_schedule('$1')->'events') e"; }

check '適用前確認(047_precheck)' "$($T -f supabase/checks/047_precheck.sql)" 't|t|t|t|f|f|t'
FN_BEFORE=$(fnmd5); ACL_BEFORE=$(acl); H06_BEFORE=$($T -f supabase/ops/repair_041/06_関数ハッシュ・権限確認.sql)
SNAP_BEFORE=$($T -f supabase/checks/047_integrity_snapshot.sql)
EV_OLD_ALL=$(evs $OLD_ALL); EV_OLD_SEL=$(evs $OLD_SEL); EV_OLD040=$(evs $OLD040)

# ---------------------------------------------------------------------------------------------------------
# 適用
# ---------------------------------------------------------------------------------------------------------
check '047 を適用できる' "$($P -f supabase/migrations/047_schedule_share_dates.sql 2>&1 | grep -c ERROR)" '0'
check '適用後確認(047_postcheck)' "$($T -f supabase/checks/047_postcheck.sql)" 't|t|t|t|t|t|f|f|f|t|t|0'
check '再実行は「すでに適用」で中断し、何も変更しない' "$($P -f supabase/migrations/047_schedule_share_dates.sql 2>&1 | err '047 はすでに適用されている')" '047 はすでに適用されている'
check 'データ整合性: 既存の行・既存のリンクの予定の範囲・回答の件数が適用前と同じ' "$($T -f supabase/checks/047_integrity_snapshot.sql)" "$SNAP_BEFORE"
check '既存のリンク(期間内のすべて)の予定が適用前と同じ' "$(evs $OLD_ALL)" "$EV_OLD_ALL"
check '既存のリンク(予定を選んだ)の予定が適用前と同じ' "$(evs $OLD_SEL)" "$EV_OLD_SEL"
check '040 のリンク(event_scope 2。大会を含まない)の予定が適用前と同じ' "$(evs $OLD040)" "$EV_OLD040"
check '既存のリンクの share.selected_dates・availability_dates は null' "$(as_anon "select (get_shared_schedule('$OLD_ALL')->'share'->'selected_dates') = 'null'::jsonb and (get_shared_schedule('$OLD_ALL')->'share'->'availability_dates') = 'null'::jsonb")" 't'
check '既存のリンク: 期間内の任意の日の参加可能時間を従来どおり保存できる' "$(as_anon "select save_shared_availability('$OLD_ALL', '$PA1', ('[{\"date\":\"'||(current_date+2)||'\",\"hour_mask\":3}]')::jsonb)->>'status'")" 'ok'
check '実行権限: 置き換えた関数・既存の関数の権限が適用前と同じ' "$(acl)" "$ACL_BEFORE"

# ---------------------------------------------------------------------------------------------------------
# 連続しない日付(日曜日だけ等): 参加可能時間だけ
# ---------------------------------------------------------------------------------------------------------
NC=$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8, current_date + 15, current_date + 22, current_date + 8], array[current_date + 8, current_date + 15, current_date + 22], null, '日曜日', null)")
check '連続しない日付: 発行できる(トークン 43文字)' "${#NC}" '43'
check '連続しない日付: 保存した日付は選んだ3日だけ(重複は1つ)・開始日/終了日は最初と最後・kinds = availability・予定の列は null' \
  "$($T -c "select selected_dates = array[current_date + 8, current_date + 15, current_date + 22] and availability_dates = selected_dates and start_date = current_date + 8 and end_date = current_date + 22 and kinds = array['availability'] and event_ids is null and official_game_ids is null and tournament_ids is null and event_scope = 3 and notes_allowed from schedule_shares where title = '日曜日'")" 't'
check '連続しない日付: 選んだ日の参加可能時間は保存できる' "$(as_anon "select save_shared_availability('$NC', '$PA1', ('[{\"date\":\"'||(current_date+15)||'\",\"hour_mask\":7}]')::jsonb)->>'status'")" 'ok'
check '連続しない日付: 間の日(期間内・選んでいない)は out_of_scope で保存しない' "$(as_anon "select save_shared_availability('$NC', '$PA1', ('[{\"date\":\"'||(current_date+9)||'\",\"hour_mask\":7}]')::jsonb)->>'status'")" 'out_of_scope'
check '連続しない日付: 選んだ日と選んでいない日を混ぜた保存は全体を拒否(何も保存しない)' "$(as_anon "select save_shared_availability('$NC', '$PA1', ('[{\"date\":\"'||(current_date+22)||'\",\"hour_mask\":1},{\"date\":\"'||(current_date+10)||'\",\"hour_mask\":1}]')::jsonb)->>'status'")|$($T -c "select count(*) from player_availability where player_id = '$PA1' and date in (current_date + 22, current_date + 10)")" 'out_of_scope|0'
$T -c "insert into player_availability(team_id, player_id, date, hour_mask) values ('$A', '$PA1', current_date + 9, 5) on conflict (player_id, date) do update set hour_mask = 5" >/dev/null
check '連続しない日付: 選んだ選手の参加可能時間は、選んだ日だけ返す(間の日の登録は返さない)' "$(as_anon "select string_agg((a->>'date')::date - current_date || '', ',') from jsonb_array_elements(get_shared_schedule('$NC', '$PA1')->'member'->'availability') a")" '15'
check '連続しない日付: 予定は返さない(参加可能時間だけのリンク)' "$(as_anon "select jsonb_array_length(get_shared_schedule('$NC')->'events')")" '0'
check '連続しない日付: share に selected_dates・availability_dates が届く' "$(as_anon "select jsonb_array_length(get_shared_schedule('$NC')->'share'->'selected_dates') || ':' || jsonb_array_length(get_shared_schedule('$NC')->'share'->'availability_dates')")" '3:3'
check '連続しない日付: 出欠は保存できない(forbidden)' "$(as_anon "select save_shared_attendance('$NC', '$S1', '$PA1', 'yes', 'x')->>'status'")" 'forbidden'

# ---------------------------------------------------------------------------------------------------------
# 混在: +1 は練習 S1 だけ(S2 は選ばない)、+8 は参加可能時間。月をまたぐ日付を含む
# ---------------------------------------------------------------------------------------------------------
MX=$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 1, current_date + 8, current_date + 40], array[current_date + 8, current_date + 40], array['$S1']::uuid[], '混在', current_date + 2)")
check '混在: 発行できる' "${#MX}" '43'
check '混在: kinds = attendance・availability、予定は選んだ S1 だけ(公式戦・大会の列は null)、期限・期間(40日先まで=月をまたぐ)' \
  "$($T -c "select kinds = array['attendance','availability'] and event_ids = array['$S1']::uuid[] and official_game_ids is null and tournament_ids is null and availability_dates = array[current_date + 8, current_date + 40] and deadline = current_date + 2 and end_date = current_date + 40 from schedule_shares where title = '混在'")" 't'
check '混在: 返す予定は S1 だけ(同じ日の S2・他の日の予定・他チームの予定は返さない)' "$(evs $MX)" "practice:$S1"
check '混在: S1 の出欠を保存できる' "$(as_anon "select save_shared_attendance('$MX', '$S1', '$PA1', 'yes', '$(key $S1)')->>'status'")" 'ok'
check '混在: 選んでいない同じ日の S2 の出欠は out_of_scope' "$(as_anon "select save_shared_attendance('$MX', '$S2', '$PA1', 'yes', '$(key $S2)')->>'status'")" 'out_of_scope'
check '混在: 選んでいない S2 のメモは out_of_scope' "$(as_anon "select save_shared_attendance_note('$MX', '$S2', '$PA1', 'メモ')->>'status'")" 'out_of_scope'
check '混在: S1 のメモは保存できる(notes_allowed を維持)' "$(as_anon "select save_shared_attendance_note('$MX', '$S1', '$PA1', 'メモ')->>'status'")|$(as_anon "select get_shared_schedule('$MX')->'share'->>'notes_supported'")" 'ok|true'
check '混在: 予定の日(+1)の参加可能時間は保存しない(参加可能時間を聞く日ではない)' "$(as_anon "select save_shared_availability('$MX', '$PA1', ('[{\"date\":\"'||(current_date+1)||'\",\"hour_mask\":1}]')::jsonb)->>'status'")" 'out_of_scope'
check '混在: 参加可能時間の日(+40)は保存できる' "$(as_anon "select save_shared_availability('$MX', '$PA1', ('[{\"date\":\"'||(current_date+40)||'\",\"hour_mask\":1}]')::jsonb)->>'status'")" 'ok'
# 発行後の予定の追加・変更・削除で範囲が広がらない
NEW1=aaaaaaaa-5555-0000-0000-0000000000f1; NEW8=aaaaaaaa-5555-0000-0000-0000000000f8
$T -c "insert into practice_sessions(id, team_id, session_date) values ('$NEW1', '$A', current_date + 1), ('$NEW8', '$A', current_date + 8)" >/dev/null
check '発行後に追加した予定(選んだ日・参加可能時間の日)は返さない' "$(evs $MX)" "practice:$S1"
check '発行後に追加した予定の出欠は out_of_scope' "$(as_anon "select save_shared_attendance('$MX', '$NEW8', '$PA1', 'yes', '$(key $NEW8)')->>'status'")" 'out_of_scope'
check '参加可能時間だけのリンクも、発行後に追加した予定を返さない' "$(as_anon "select jsonb_array_length(get_shared_schedule('$NC')->'events')")" '0'
$T -c "update practice_sessions set session_date = current_date + 5 where id = '$S1'" >/dev/null
check '選んだ予定を選んでいない日(期間内)へ移動すると返さない' "$(evs $MX)" ''
check '移動後は出欠を保存しない(out_of_scope)' "$(as_anon "select save_shared_attendance('$MX', '$S1', '$PA1', 'no', '$(key $S1)')->>'status'")" 'out_of_scope'
$T -c "update practice_sessions set session_date = current_date + 1 where id = '$S1'" >/dev/null
check '選んだ日へ戻すと再び返す' "$(evs $MX)" "practice:$S1"
check 'リンクを開いてもチームのメンバーにはならない(team_members の件数が変わらない)' "$($T -c "select count(*) from team_members")" '2'

# 公式戦・大会を選ぶ(+3)
TG=$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 3], null, array['$GO', '$TA']::uuid[], '公式戦と大会', null)")
check '公式戦・大会だけを選んだリンク: 練習 S3(同じ日)は返さない' "$(evs $TG | tr ',' '\n' | cut -d: -f1 | sort | tr '\n' ',')" 'official,tournament,'

# ---------------------------------------------------------------------------------------------------------
# 発行の検証(拒否)
# ---------------------------------------------------------------------------------------------------------
check '拒否: 参加可能時間の日の予定を出欠に選ぶ' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 1], array[current_date + 1], array['$S1']::uuid[], '', null)" | err '選んだ予定が共有する日付にありません')" '選んだ予定が共有する日付にありません'
check '拒否: 予定のある日で予定を1つも選ばない(何も聞かない日)' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 1, current_date + 8], array[current_date + 8], null, '', null)" | err '予定がある日は')" '予定がある日は'
check '拒否: 選んでいない日の予定' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8], null, array['$S1']::uuid[], '', null)" | err '選んだ予定が共有する日付にありません')" '選んだ予定が共有する日付にありません'
check '拒否: 他チームの予定' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 1], null, array['$SB']::uuid[], '', null)" | err '選んだ予定が共有する日付にありません')" '選んだ予定が共有する日付にありません'
check '拒否: 共有する日付に含まれない参加可能時間の日' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8], array[current_date + 9], null, '', null)" | err '共有する日付に含まれていません')" '共有する日付に含まれていません'
check '拒否: 最初と最後が62日を超える' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8, current_date + 70], array[current_date + 8, current_date + 70], null, '', null)" | err '62日までです')" '62日までです'
check '拒否: 63日以上' "$(as_user $UA "select token from create_schedule_share_dates('$A', (select array_agg(current_date + i) from generate_series(1, 63) i), null, null, '', null)" | err '62日まで')" '62日まで'
check '拒否: 日付に null' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8, null], array[current_date + 8], null, '', null)" | err '共有する日付を選んでください')" '共有する日付を選んでください'
check '拒否: 日付なし' "$(as_user $UA "select token from create_schedule_share_dates('$A', '{}'::date[], null, null, '', null)" | err '共有する日付を選んでください')" '共有する日付を選んでください'
check '拒否: チームのメンバーでない(他チームのユーザー)' "$(as_user $UB "select token from create_schedule_share_dates('$A', array[current_date + 8], array[current_date + 8], null, '', null)" | err 'このチームではスケジュールを共有できません')" 'このチームではスケジュールを共有できません'
check '拒否: anon は実行できない' "$(as_anon "select token from create_schedule_share_dates('$A', array[current_date + 8], array[current_date + 8], null, '', null)" | err 'permission denied')" 'permission denied'
check '拒否: 過去の回答期限' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8], array[current_date + 8], null, '', current_date - 1)" | err '回答期限は今日以降')" '回答期限は今日以降'
check 'トークンは平文で保存しない(ハッシュだけ)' "$($T -c "select count(*) from schedule_shares where token_hash = '$NC' or token_hash !~ '^[0-9a-f]{64}$'")" '0'
check '直接の書き込み: authenticated は schedule_shares を更新できない(selected_dates を広げられない)' "$(as_user $UA "update schedule_shares set selected_dates = null where title = '日曜日'" | err 'permission denied')" 'permission denied'
check 'DBの制約: availability_dates が selected_dates の外なら保存できない' "$($T -c "update schedule_shares set availability_dates = array[current_date + 9] where title = '日曜日'" 2>&1 | err 'schedule_shares_availability_dates_check')" 'schedule_shares_availability_dates_check'

# ---------------------------------------------------------------------------------------------------------
# 無効化・期限切れ・緊急停止
# ---------------------------------------------------------------------------------------------------------
as_user $UA "select manage_schedule_share('$($T -c "select id from schedule_shares where title = '日曜日'")', 'revoke')" >/dev/null
check '無効化した 047 のリンクは revoked' "$(as_anon "select get_shared_schedule('$NC')->>'status'")" 'revoked'
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
check '共有リンク全体の緊急停止(043 の手順)で 047 の発行も止まる' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8], array[current_date + 8], null, '', null)" | err '現在、共有リンクを発行できません\|permission denied')" '現在、共有リンクを発行できません'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '043 の手順で再開すると 047 の発行も再開' "$(as_user $UA "select length(token) from create_schedule_share_dates('$A', array[current_date + 8], array[current_date + 8], null, '', null)")" '43'
$P -f supabase/ops/047_disable_share_dates.sql >/dev/null 2>&1
check '047 の発行だけの停止: 新規発行を拒否' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 8], array[current_date + 8], null, '', null)" | err 'permission denied')" 'permission denied'
check '047 の発行だけの停止: 発行済みのリンクの閲覧・回答は続く' "$(as_anon "select get_shared_schedule('$MX')->>'status'")" 'ok'
$P -f supabase/ops/047_enable_share_dates.sql >/dev/null 2>&1
check '047 の発行の再開' "$($T -f supabase/checks/047_postcheck.sql | cut -d'|' -f6)" 't'

# ---------------------------------------------------------------------------------------------------------
# 自動削除(既存の処理)に 047 のリンクも含まれる
# ---------------------------------------------------------------------------------------------------------
check '自動削除の件数の関数が 047 の列の追加後も動く' "$($T -c "select (app_private.count_expired_schedule_data(current_date + 200)) is not null")" 't'

# ---------------------------------------------------------------------------------------------------------
# 切り戻し
# ---------------------------------------------------------------------------------------------------------
$T -c "delete from practice_sessions where id in ('$NEW1', '$NEW8')" >/dev/null   # 予定の追加の確認で足した練習を消す(既存のリンクの比較のため)
ACTIVE047=$($T -c "select count(*) from schedule_shares where selected_dates is not null and revoked_at is null")
check '切り戻し: 実行できる・確認SQLの期待値' "$($P -f supabase/rollbacks/047_schedule_share_dates_rollback.sql 2>&1 | grep -c ERROR)|$($T -c "$(sed -n '/^select$/,$p' supabase/rollbacks/047_schedule_share_dates_rollback.sql)")" '0|f|f|f'
check '切り戻し: 047 で発行した有効なリンク(切り戻しの前に '"$ACTIVE047"' 件)は無効になり、範囲が広がらない' "$(as_anon "select get_shared_schedule('$MX')->>'status'")" 'revoked'
check '切り戻し: 置き換えた関数の定義が適用前と完全に同じ' "$(fnmd5)" "$FN_BEFORE"
check '切り戻し: 実行権限が適用前と同じ' "$(acl)" "$ACL_BEFORE"
check '切り戻し: 既存のリンクの予定が適用前と同じ' "$(evs $OLD_ALL)|$(evs $OLD_SEL)" "$EV_OLD_ALL|$EV_OLD_SEL"
check '切り戻し後の適用前確認(再適用できる状態)' "$($T -f supabase/checks/047_precheck.sql)" 't|t|t|t|f|f|t'
if [ "$MODE" = repaired ]; then
  check '切り戻し後も 041 の修復後確認の state は C(修復済み)' "$($T -f supabase/ops/repair_041/04_修復後確認.sql | cut -d'|' -f1 | cut -c1-2)" 'C:'
  check '切り戻し後の 041 の関数ハッシュ・権限確認(06)が 047 の適用前と同じ' "$($T -f supabase/ops/repair_041/06_関数ハッシュ・権限確認.sql)" "$H06_BEFORE"
fi
check '切り戻しの再実行(冪等)' "$($P -f supabase/rollbacks/047_schedule_share_dates_rollback.sql 2>&1 | grep -c ERROR)" '0'
check '再適用できる' "$($P -f supabase/migrations/047_schedule_share_dates.sql 2>&1 | grep -c ERROR)|$($T -f supabase/checks/047_postcheck.sql | cut -d'|' -f1-6)" '0|t|t|t|t|t|t'
if [ "$WITH046" = with046 ]; then
  check '046 は 047 の適用・切り戻しの影響を受けない(046 の適用後確認の1列目)' "$($T -f supabase/checks/046_postcheck.sql | cut -d'|' -f1)" 't'
fi

echo "---- $MODE ${WITH046:-} 合計 $total 件 / 失敗 $fail 件"
[ $fail -eq 0 ]
