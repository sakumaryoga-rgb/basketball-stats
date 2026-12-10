#!/bin/bash
# Migration 048(未定の回答の保存・共有リンクの表示形式)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start(127.0.0.1:55432)
#   使い方: bash tests/db/test_availability_undecided_048.sh
#   確認: 適用前後の確認SQL・データの整合性(既存の行・共有範囲が変わらない)/ 未定の保存・変更・未回答との区別 /
#         旧バージョン(v23.4.0・048 の適用前のアプリ)の保存・集計との互換性 / RLS・実行権限 / 共有範囲(047)の維持 /
#         表示形式の保存と範囲への非影響 / 保存期間の自動削除 / 切り戻し(未定を参加不可・参加可能にしない)/ 再適用
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=undecided048_test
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

# 046・047 は本番適用済み(main には未マージ)。v23.4.1 の候補のコミット(55924e8)と比べる
check 'Migration 036〜047 の原本を変更していない(main・55924e8 との差分なし)' "$(git diff --name-only origin/main -- supabase/migrations | grep -v -e '046_' -e '047_' -e '048_' | wc -l | tr -d ' ')|$(git diff --name-only 55924e8 -- supabase/migrations | grep -v '048_' | wc -l | tr -d ' ')" '0|0'

bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in 036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share 040_practice_sessions 041_tournament_schedule_attendance \
         042_pro_unlock_requests 043_attendance_notes 044_log_tables_least_privilege 045_log_insert_masking 046_announcement_likes 047_schedule_share_dates; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
A=aaaaaaaa-0000-0000-0000-000000000000; B=bbbbbbbb-0000-0000-0000-000000000000
UA=00000000-0000-0000-0000-0000000000a1; UB=00000000-0000-0000-0000-0000000000b1
PA1=aaaaaaaa-0000-0000-0000-0000000000a1; PA2=aaaaaaaa-0000-0000-0000-0000000000a2; PB1=bbbbbbbb-0000-0000-0000-0000000000b1
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B');
insert into auth.users(id) values ('$UA'), ('$UB');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UB');
insert into players(id, team_id, name, number) values ('$PA1', '$A', '佐藤', 1), ('$PA2', '$A', '鈴木', 2), ('$PB1', '$B', 'B1', 1);
update players set guest_game_id = null;
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
-- 既存の回答(参加可能・終日NG・null(未回答)・終日OK)。048 の適用で変わらないこと
insert into player_availability(team_id, player_id, date, hour_mask) values
  ('$A', '$PA1', current_date + 1, 3), ('$A', '$PA1', current_date + 2, 0), ('$A', '$PA1', current_date + 3, null), ('$A', '$PA2', current_date + 1, 16777215),
  ('$A', '$PA1', current_date - 400, 5);
SQL
# 048 の適用前に発行したリンク(047 の関数): 選んだ日 +1・+3(間の +2 は選んでいない)
LEGACY=$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 1, current_date + 3], array[current_date + 1, current_date + 3], null, '047のリンク', null)")

check '適用前確認(048_precheck = 047 の定義のまま・稼働中)' "$($T -f supabase/checks/048_precheck.sql)" 't|f|f|f|f|running'
SNAP_BEFORE=$($T -f supabase/checks/048_integrity_snapshot.sql | head -1)
POL_BEFORE=$($T -c "select string_agg(policyname || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' order by policyname) from pg_policies where tablename = 'player_availability'")
GRANT_BEFORE=$($T -c "select string_agg(grantee || ':' || privilege_type, ',' order by grantee, privilege_type) from information_schema.role_table_grants where table_name = 'player_availability'")

$P -f supabase/migrations/048_availability_undecided.sql 2>&1 | grep -v NOTICE
check '適用後確認(048_postcheck)' "$($T -f supabase/checks/048_postcheck.sql)" 't|t|t|t|t|t|t|t|running'
check 'データの整合性: 既存の参加可能時間(件数・状態別・全列のハッシュ)と共有リンクの範囲が適用の前後で同じ' "$($T -f supabase/checks/048_integrity_snapshot.sql | head -1 | cut -d'|' -f1-5)" "$(echo "$SNAP_BEFORE" | cut -d'|' -f1-5)"
check 'RLS のポリシー・テーブルの権限は変わらない' "$($T -c "select string_agg(policyname || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, ''), '|' order by policyname) from pg_policies where tablename = 'player_availability'")|$($T -c "select string_agg(grantee || ':' || privilege_type, ',' order by grantee, privilege_type) from information_schema.role_table_grants where table_name = 'player_availability'")" "$POL_BEFORE|$GRANT_BEFORE"
check '既存の null(未回答)を未定にしない(過去の未定を推測しない)' "$($T -c "select count(*) filter (where undecided), count(*) filter (where hour_mask is null) from player_availability")" '0|1'
check '既存のリンクの表示形式は null(従来どおりカレンダー)' "$(as_anon "select coalesce(get_shared_schedule('$LEGACY')->'share'->>'display_type', 'null')")" 'null'
check '二重の適用は中断する(何も変更しない)' "$($P -f supabase/migrations/048_availability_undecided.sql 2>&1 | grep -c '048 はすでに適用')" '1'

# ---- アプリ(メンバー)からの保存: 未定・参加可能・終日NG・未回答 ----
mask_of() { $T -c "select coalesce(hour_mask::text, 'null') || ':' || undecided from player_availability where player_id = '$1' and date = current_date + $2"; }
as_user $UA "insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('$A', '$PA1', current_date + 5, null, true)" >/dev/null
check 'メンバー: 未定を保存できる(hour_mask = null・undecided = true)' "$(mask_of $PA1 5)" 'null:true'
as_user $UA "update player_availability set hour_mask = 0, undecided = true where player_id = '$PA1' and date = current_date + 5" >/dev/null
check 'メンバー: 終日NG(0)と未定を同時に送ると、終日NGだけを保存する(0 で未定にしない)' "$(mask_of $PA1 5)" '0:false'
$T -c "alter table player_availability disable trigger trg_player_availability_clear_undecided" >/dev/null
check 'CHECK: トリガーがなくても、未定と時間帯(0 を含む)は同時に保存できない' "$(as_user $UA "update player_availability set hour_mask = 0, undecided = true where player_id = '$PA1' and date = current_date + 5" | grep -o 'player_availability_undecided_check' | head -1)" 'player_availability_undecided_check'
$T -c "alter table player_availability enable trigger trg_player_availability_clear_undecided" >/dev/null
as_user $UA "update player_availability set hour_mask = 4095 where player_id = '$PA1' and date = current_date + 5" >/dev/null
check '未定 → 参加可能: 時間帯の保存で未定が外れる(旧バージョンのように undecided を送らなくても)' "$(mask_of $PA1 5)" '4095:false'
as_user $UA "insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('$A', '$PA1', current_date + 5, null, true) on conflict (player_id, date) do update set hour_mask = excluded.hour_mask, undecided = excluded.undecided" >/dev/null
check '参加可能 → 未定: 以前の時間帯を残さない' "$(mask_of $PA1 5)" 'null:true'
as_user $UA "insert into player_availability(team_id, player_id, date, hour_mask) values ('$A', '$PA1', current_date + 5, 0) on conflict (player_id, date) do update set hour_mask = excluded.hour_mask" >/dev/null
check '未定 → 終日NG(旧バージョンの送り方): 0 になり未定は外れる' "$(mask_of $PA1 5)" '0:false'
as_user $UA "insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('$A', '$PA1', current_date + 5, null, false) on conflict (player_id, date) do update set hour_mask = excluded.hour_mask, undecided = excluded.undecided" >/dev/null
check '回答の取り消し(未回答)は未定と区別する(null・false)' "$(mask_of $PA1 5)" 'null:false'
as_user $UA "insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('$A', '$PA1', current_date + 5, null, true) on conflict (player_id, date) do update set hour_mask = excluded.hour_mask, undecided = excluded.undecided" >/dev/null
check '旧バージョンの集計の取得(hour_mask が null 以外)に未定は含まれない(参加可能・終日NGとして数えない)' "$(as_user $UA "select count(*) from player_availability where team_id = '$A' and date = current_date + 5 and hour_mask is not null")" '0'
check '旧バージョンの未回答の取り消し(hour_mask = null だけを送る)は未定を残す(未定の日は旧バージョンでは未回答に見えるため、取り消しの操作は起きない)' "$(as_user $UA "insert into player_availability(team_id, player_id, date, hour_mask) values ('$A', '$PA1', current_date + 5, null) on conflict (player_id, date) do update set hour_mask = excluded.hour_mask" >/dev/null; mask_of $PA1 5)" 'null:true'
check 'RLS: 他チームの選手の未定は書き込めない' "$(as_user $UB "insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('$A', '$PA2', current_date + 6, null, true)" | grep -o 'row-level security' | head -1)" 'row-level security'
check 'RLS: 他チームの未定は読めない' "$(as_user $UB "select count(*) from player_availability where undecided")" '0'
check '匿名(anon)はテーブルを直接読み書きできない' "$(as_anon "select count(*) from player_availability" | grep -o 'permission denied' | head -1)" 'permission denied'

# ---- 共有リンクの保存(save_shared_availability) ----
save() { as_anon "select save_shared_availability('$1', '$2', '$3'::jsonb)->>'status'"; }
# 送る内容: el 日付 hour_mask [undecided の JSON の値(省略 = キーなし)]。pl 要素... = 配列
el() { if [ -n "$3" ]; then printf '{"date":"%s","hour_mask":%s,"undecided":%s}' "$1" "$2" "$3"; else printf '{"date":"%s","hour_mask":%s}' "$1" "$2"; fi; }
pl() { local IFS=,; printf '[%s]' "$*"; }
D() { $T -c "select (current_date + $1)::text"; }
D1=$(D 1); D2=$(D 2); D3=$(D 3); D40=$(D 40)
check '共有: 未定を保存できる' "$(save $LEGACY $PA2 "$(pl "$(el $D3 null true)")")|$(mask_of $PA2 3)" 'ok|null:true'
check '共有: 未定は get_shared_schedule の undecided_dates で返る(availability には含めない)' "$(as_anon "select (get_shared_schedule('$LEGACY', '$PA2')->'member'->'undecided_dates')::text || '|' || jsonb_array_length(get_shared_schedule('$LEGACY', '$PA2')->'member'->'availability')")" "[\"$D3\"]|1"
check '共有: 未定のサーバーであることを返す(undecided_supported)' "$(as_anon "select get_shared_schedule('$LEGACY')->'share'->>'undecided_supported'")" 'true'
check '共有: 未定 → 参加可能(undecided を送らない旧バージョンの送り方でも未定が外れる)' "$(save $LEGACY $PA2 "$(pl "$(el $D3 3)")")|$(mask_of $PA2 3)" 'ok|3:false'
check '共有: 参加可能 → 未定(以前の時間帯を残さない)' "$(save $LEGACY $PA2 "$(pl "$(el $D3 null true)")")|$(mask_of $PA2 3)" 'ok|null:true'
check '共有: 未定 → 未回答(undecided = false)' "$(save $LEGACY $PA2 "$(pl "$(el $D3 null false)")")|$(mask_of $PA2 3)" 'ok|null:false'
check '共有: 未定と時間帯を同時に送ると拒否(invalid_request・書き込まない)' "$(save $LEGACY $PA2 "$(pl "$(el $D3 0 true)")")|$(mask_of $PA2 3)" 'invalid_request|null:false'
check '共有: undecided が真偽値でないと拒否' "$(save $LEGACY $PA2 "$(pl "$(el $D3 null '"yes"')")")" 'invalid_request'
check '共有: 知らないキーは引き続き拒否' "$(save $LEGACY $PA2 '[{"date":"'$D3'","hour_mask":null,"status":"x"}]')" 'invalid_request'
check '共有の範囲(047): 選んでいない間の日の未定は書き込まない(選んだ日がなければ out_of_scope)' "$(save $LEGACY $PA2 "$(pl "$(el $D2 null true)")")|$($T -c "select count(*) from player_availability where player_id = '$PA2' and date = current_date + 2")" 'out_of_scope|0'
check '共有の範囲(047): 選んだ日と混ぜても、選んでいない日は書き込まない' "$(save $LEGACY $PA2 "$(pl "$(el $D1 null true)" "$(el $D2 null true)")")|$(mask_of $PA2 1)|$($T -c "select count(*) from player_availability where player_id = '$PA2' and date = current_date + 2")" 'ok|null:true|0'
check '共有の範囲: 共有期間外の日は拒否' "$(save $LEGACY $PA2 "$(pl "$(el $D40 null true)")")" 'out_of_scope'
check '共有: 他チームの選手には保存できない' "$(save $LEGACY $PB1 "$(pl "$(el $D1 null true)")")" 'forbidden'
check '共有: 旧バージョンの送り方(date・hour_mask だけ)は今までどおり保存できる' "$(save $LEGACY $PA2 "$(pl "$(el $D1 16777215)")")|$(mask_of $PA2 1)" 'ok|16777215:false'

# ---- 表示形式(create_schedule_share_typed) ----
typed() { as_user $UA "select token from create_schedule_share_typed('$A', array[current_date + 1, current_date + 3], array[current_date + 1, current_date + 3], null, '', null, $1)"; }
TB=$(typed "'block'"); TC=$(typed "'calendar'")
check '表示形式: ブロック・カレンダーを保存し、共有リンクで返す(端末に依存しない)' "$(as_anon "select (get_shared_schedule('$TB')->'share'->>'display_type') || ',' || (get_shared_schedule('$TC')->'share'->>'display_type')")" 'block,calendar'
check '表示形式: 共有範囲は 047 の発行と同じ(選んだ日付・参加可能時間を聞く日付が同じ)' "$($T -c "select count(distinct (selected_dates, availability_dates, kinds, start_date, end_date)) from schedule_shares where title in ('047のリンク') or display_type is not null")" '1'
check '表示形式: 不正な値は拒否(リンクを作らない)' "$(typed "'list'" | grep -o '表示形式を選んでください' | head -1)|$($T -c "select count(*) from schedule_shares")" '表示形式を選んでください|3'
check '表示形式: null は拒否' "$(typed "null" | grep -o '表示形式を選んでください' | head -1)" '表示形式を選んでください'
check '表示形式: 他チームのリンクは発行できない(047 の確認のまま)' "$(as_user $UB "select token from create_schedule_share_typed('$A', array[current_date + 1], array[current_date + 1], null, '', null, 'block')" | grep -o 'このチームではスケジュールを共有できません' | head -1)" 'このチームではスケジュールを共有できません'
check '表示形式: 過去の日だけ(1か月以上前)は発行できない(047 の確認のまま)' "$(as_user $UA "select token from create_schedule_share_typed('$A', array[current_date - 40], array[current_date - 40], null, '', null, 'block')" | grep -o '共有できません' | head -1)" '共有できません'
check '表示形式: 匿名(anon)は実行できない' "$(as_anon "select create_schedule_share_typed('$A', array[current_date + 1], array[current_date + 1], null, '', null, 'block')" | grep -o 'permission denied' | head -1)" 'permission denied'
check '表示形式: 047 の関数(旧バージョン・048 の適用前のアプリ)からの発行は表示形式 null のまま動く' "$(as_user $UA "select token from create_schedule_share_dates('$A', array[current_date + 4], array[current_date + 4], null, '', null)" | grep -c '^[A-Za-z0-9_-]\{43\}$')|$($T -c "select count(*) from schedule_shares where display_type is null and start_date = current_date + 4")" '1|1'
check '表示形式はリンクの範囲を変えない: ブロックのリンクでも選んでいない日は書き込まない' "$(save $TB $PA1 "$(pl "$(el $D2 3)")")" 'out_of_scope'
$P -f supabase/ops/047_disable_share_dates.sql >/dev/null 2>&1
check '047 の発行の停止中は、表示形式を指定した発行もできない' "$(typed "'block'" | grep -o '現在、共有リンクを発行できません' | head -1)" '現在、共有リンクを発行できません'
$P -f supabase/ops/047_enable_share_dates.sql >/dev/null 2>&1
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
check '共有リンクの緊急停止中(043)は、表示形式を指定した発行もできない' "$(typed "'block'" | grep -c '^[A-Za-z0-9_-]\{43\}$')" '0'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
$P -f supabase/ops/047_enable_share_dates.sql >/dev/null 2>&1
check '緊急停止の解除後は発行できる' "$(typed "'block'" | grep -c '^[A-Za-z0-9_-]\{43\}$')" '1'

# ---- 保存期間(038 の自動削除) ----
$T -c "insert into player_availability(team_id, player_id, date, hour_mask, undecided) values ('$A', '$PA2', current_date - 400, null, true)" >/dev/null
$T -c "select app_private.purge_expired_schedule_data((now() at time zone 'Asia/Tokyo')::date, 'test')" >/dev/null
check '保存期間: 1年を経過した行は、未定も含めて自動削除される(1年以内は残る)' "$($T -c "select count(*) from player_availability where date < current_date - 365")|$($T -c "select count(*) from player_availability where undecided")" '0|1'

# ---- 切り戻し ----
UNDEC=$($T -c "select count(*) from player_availability where undecided")
ROWS=$($T -c "select count(*) from player_availability")
$P -f supabase/rollbacks/048_availability_undecided_rollback.sql >/dev/null 2>&1
check '切り戻し: 047 の状態に戻る(列・関数・トリガーがなく、2つの関数は 047 の本文)' "$($T -c "select
  exists (select 1 from information_schema.columns where table_name = 'player_availability' and column_name = 'undecided'),
  exists (select 1 from information_schema.columns where table_name = 'schedule_shares' and column_name = 'display_type'),
  to_regprocedure('public.create_schedule_share_typed(uuid, date[], date[], uuid[], text, date, text)') is not null,
  (select md5(prosrc) from pg_proc where oid = 'public.get_shared_schedule(text, uuid)'::regprocedure) = '2e5a7508b0d4affe5836ce37764720f7',
  (select md5(prosrc) from pg_proc where oid = 'public.save_shared_availability(text, uuid, jsonb)'::regprocedure) = 'e460af0a6ae57c03476c3e0515029362'")" 'f|f|f|t|t'
check '切り戻し: 未定だった行は削除せず未回答(null)になる。参加不可(0)・参加可能にしない' "$($T -c "select count(*) from player_availability")|$UNDEC|$($T -c "select coalesce(hour_mask::text, 'null') from player_availability where player_id = '$PA1' and date = current_date + 5")" "$ROWS|1|null"
check '切り戻し後: 適用前確認が 047 の状態に戻る(再適用できる)' "$($T -f supabase/checks/048_precheck.sql)" 't|f|f|f|f|running'
check '切り戻し後: 表示形式を指定して発行したリンクも開ける(範囲は変わらない)' "$(as_anon "select get_shared_schedule('$TB')->>'status'")" 'ok'
$P -f supabase/migrations/048_availability_undecided.sql 2>&1 | grep -v NOTICE
check '切り戻しの後に再適用できる(適用後確認)' "$($T -f supabase/checks/048_postcheck.sql | cut -d'|' -f1-4,7-9)" 't|t|t|t|t|t|running'
check '切り戻しの前に未定だった行は、再適用で未定に戻らない(推測しない)' "$($T -c "select count(*) from player_availability where undecided")" '0'

echo "---- 合計 $total 件 / 失敗 $fail 件"
[ $fail -eq 0 ]
