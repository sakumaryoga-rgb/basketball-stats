#!/bin/bash
# 041 の構成不整合の修復SQL(supabase/ops/repair_041/)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start(127.0.0.1:55432)
#   照合順序 C で実行する場合: REPAIR_TEST_DB_OPTS="template template0 locale 'C'" REPAIR_TEST_SUFFIX=_c bash tests/db/test_repair_041.sh
#   流れ: 036〜040 → 既存の共有リンク(event_scope 1・2)・出欠 → 041〜045 → 本番と同じ不整合の再現(repro_prod_state.sql)
#         → 再現の確認(本番の診断の MD5 と一致)→ 中断の確認(大会の場所・異常の注入・ロックの待ち・本文の改変・正常なDB・修復済み)
#         → 修復 → 修復後の確認・公開範囲・大会の出欠とメモ・Unicode・他チーム・トークン・権限・自動削除・緊急停止 → 切り戻し
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=repair_041_test${REPAIR_TEST_SUFFIX:-}
REF=repair_041_ref${REPAIR_TEST_SUFFIX:-}
export PGTZ=Asia/Tokyo
export PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH
cd "$REPO"
TMPD=$(mktemp -d)
trap 'rm -rf "$TMPD"' EXIT
O=supabase/ops/repair_041
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA"
TR="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $REF -q -tA"
fail=0
total=0
check() { total=$((total+1)); if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=$((fail+1)); fi; }
as_user() { $T -c "set role authenticated; set request.jwt.claims = '{\"sub\":\"$1\"}'; $2" 2>&1; }
as_anon() { $T -c "set role anon; set request.jwt.claims = ''; $1" 2>&1; }
apply_migs() { # $1 = DB
  for f in "${@:2}"; do psql -h 127.0.0.1 -p $PGPORT -U postgres -d $1 -q -v ON_ERROR_STOP=1 -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE; done
}
M040="036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share 040_practice_sessions"
M045="041_tournament_schedule_attendance 042_pro_unlock_requests 043_attendance_notes 044_log_tables_least_privilege 045_log_insert_masking"

python3 tests/db/repair_041/gen_repair_041.py --check >/dev/null
check '生成: 修復SQL・確認SQL・再現SQLが生成スクリプトの出力と一致(手での編集がない)' "$?" '0'
check '修復SQL・確認SQL: ASCII 以外の空白文字・制御文字を含まない(貼り付けで欠落する文字がない)' "$(python3 - <<'EOF'
import glob, unicodedata
bad = 0
for p in glob.glob('supabase/ops/repair_041/0[13456]_*.sql') + glob.glob('supabase/ops/repair_041/08_*.sql'):
    s = open(p, encoding='utf-8').read()
    bad += sum(1 for c in s if (ord(c) > 127 and (unicodedata.category(c).startswith('Z') or unicodedata.category(c) in ('Cf', 'Cc'))) or (ord(c) < 32 and c != '\n'))
print(bad)
EOF
)" '0'
check 'Migration 036〜046 の原本を変更していない(git の作業ツリーで差分なし)' "$(git status --porcelain supabase/migrations | wc -l | tr -d ' ')" '0'

# ---------------------------------------------------------------------------------------------------------
# 準備: 036〜040 と既存のデータ
# ---------------------------------------------------------------------------------------------------------
DB_CREATE_OPTS="${REPAIR_TEST_DB_OPTS:-}" bash tests/db/load_base.sh $DB >/dev/null 2>&1
apply_migs $DB $M040
A=aaaaaaaa-0000-0000-0000-000000000000; B=bbbbbbbb-0000-0000-0000-000000000000
UA=00000000-0000-0000-0000-0000000000a1; UB=00000000-0000-0000-0000-0000000000b1
PA1=aaaaaaaa-0000-0000-0000-0000000000a1; PA2=aaaaaaaa-0000-0000-0000-0000000000a2; PB1=bbbbbbbb-0000-0000-0000-0000000000b1
SA=aaaaaaaa-5555-0000-0000-000000000000; SA2=aaaaaaaa-5555-0000-0000-000000000002; SB=bbbbbbbb-5555-0000-0000-000000000000
GAO=00000000-0000-0000-0000-00000000aa0f
TA=aaaaaaaa-1111-0000-0000-000000000000; TA2=aaaaaaaa-1111-0000-0000-000000000002; TB=bbbbbbbb-1111-0000-0000-000000000000
SCOPE1=$(printf 'scope1%037d' 0); EXPIRED=$(printf 'expired%036d' 0)   # 検証用の固定のトークン(base64url 43文字)
TU=aaaaaaaa-1111-0000-0000-0000000000ee   # 場所の前後に U+2028 がある大会(中断の確認用)
TN=aaaaaaaa-1111-0000-0000-0000000000f0   # 修復後に追加する、場所の前後に Unicode の空白がある大会
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B');
insert into auth.users(id) values ('$UA'), ('$UB');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UB');
insert into players(id, team_id, name, number) values ('$PA1', '$A', '佐藤', 1), ('$PA2', '$A', '田中', 2), ('$PB1', '$B', 'B1', 1);
update players set guest_game_id = null;
insert into practice_sessions(id, team_id, session_date, location) values ('$SA', '$A', current_date + 1, '体育館'), ('$SA2', '$A', current_date + 2, null),
  ('$SB', '$B', current_date + 1, null);
insert into tournaments(id, team_id, name, game_date, location) values ('$TA', '$A', '大会A', current_date + 3, '市民' || E'\u2028' || '体育館'),
  ('$TB', '$B', '大会B', current_date + 3, null);
insert into games(id, team_id, game_type, tournament_id, game_date, status) values ('$GAO', '$A', 'official', '$TA', current_date + 3, 'scheduled');
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test'), ('$B', 'schedule', 'developer', 'test');
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'practice', '$SA', '$PA2', 'no', app_private.practice_session_key(s) from practice_sessions s where s.id = '$SA';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$B', 'practice', '$SB', '$PB1', 'yes', app_private.practice_session_key(s) from practice_sessions s where s.id = '$SB';
-- 039 以前のリンク(event_scope = 1)・期限切れのリンク(トークンは検証用の固定の値)
insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, event_scope, expires_at)
  values ('$A', encode(extensions.digest('$SCOPE1', 'sha256'), 'hex'), array['availability','attendance'], current_date, current_date + 6, 1,
          ((current_date + 6 + 8)::timestamp at time zone 'Asia/Tokyo'));
insert into schedule_shares(team_id, token_hash, kinds, start_date, end_date, event_scope, expires_at, created_at)
  values ('$A', encode(extensions.digest('$EXPIRED', 'sha256'), 'hex'), array['attendance'], current_date - 12, current_date - 10, 2,
          ((current_date - 10 + 8)::timestamp at time zone 'Asia/Tokyo'), now() - interval '12 days');
SQL
# 040 の関数で発行したリンク(event_scope = 2)。期間内のすべて / 練習だけを選んだリンク / 無効化するリンク
OLD_ALL=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '期間内のすべて', null)")
OLD_SEL=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$SA']::uuid[], '練習だけ', null)")
OLD_REV=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '無効化', null)")
$T -c "update schedule_shares set revoked_at = now() where title = '無効化'" >/dev/null

apply_migs $DB $M045
$T -c "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key, note) select '$A', 'tournament', '$TA', '$PA1', 'yes', app_private.tournament_key(t), '大会のメモ' from tournaments t where t.id = '$TA'" >/dev/null

# ---------------------------------------------------------------------------------------------------------
# 本番と同じ不整合の再現
# ---------------------------------------------------------------------------------------------------------
$P -f tests/db/repair_041/repro_prod_state.sql 2>&1 | grep -v NOTICE
# 不整合の状態(040 の関数)で発行したリンク(本番の既存のリンクと同じ: event_scope = 2・notes_allowed = true)
BROKEN_NEW=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '不整合の間に発行', null)")
check '再現: 不整合の間は、大会を選んだ共有リンクを発行できない(Preview のアプリで大会を選ぶとエラー)' "$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$TA']::uuid[], '', null)" | grep -o '選んだ予定が共有する期間内にありません' | head -1)" '選んだ予定が共有する期間内にありません'
# 不整合の間に保存されたメモ(前後の U+2028 が取り除かれずに残る = 不具合の再現)
$T -c "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key, note) select '$A', 'practice', '$SA', '$PA1', 'yes', app_private.practice_session_key(s), E'\u2028メモ' from practice_sessions s where s.id = '$SA'" >/dev/null
CLASS_LS=$($T -c "select regexp_replace(E'\u2028x\u2029', '^[[:space:]]+|[[:space:]]+$', '', 'g') = 'x'")
echo "INFO | このDBの照合順序: $($T -c "select datcollate || '/' || datctype from pg_database where datname = current_database()")、[[:space:]] が U+2028・U+2029 を含む: $CLASS_LS"
if [ "$CLASS_LS" = t ]; then NOTE_KEPT=f; NOTE_EDGE=0; TU_CHANGE=0; else NOTE_KEPT=t; NOTE_EDGE=1; TU_CHANGE=1; fi
check "再現: 不整合の間のメモの前後の U+2028(照合順序が [[:space:]] に含めない場合は残る = 不具合。含める場合は取り除かれる)" "$($T -c "select note = E'\u2028メモ' from event_attendance where event_id = '$SA' and player_id = '$PA1'")" "$NOTE_KEPT"
NOTE_BEFORE=$($T -c "select md5(note) from event_attendance where event_id = '$SA' and player_id = '$PA1'")

check '再現: 共有リンクの数・event_scope・notes_allowed(1=1件、2=5件。notes_allowed は不整合の間に発行した1件だけ true)' "$($T -c "select string_agg(event_scope || ':' || notes_allowed, ',' order by event_scope, notes_allowed) from schedule_shares")" '1:false,2:false,2:false,2:false,2:false,2:true'
EXP_PROD="cnt=4592af2d13dbb07633692ddd716acde9 purge=c41ff7b1db1168b982ab1d99f031000b ebt=636dac86ab427ff9ad8312419c0bf6a2 gss=c956c6ed3a569192d6749dca9b0d13f2 ssan=4413d0aed5824f234a19af79b8559bf2 sse=efffedb48b8d54cdbd0abd07137536f7 css=82d745b7429c5d99eb4a0ec6dbc3407f ssa=dd1ecb1c423b85b760d2905f7d36631d tk=7bf5590487fecab5cde0dcea02aa4146 val=a312df8ce58a21e99a97e7b97b7ae8fa"
md5s() { $T -c "select string_agg(k || '=' || md5(p.prosrc), ' ' order by o) from (values
  (1,'cnt','app_private.count_expired_schedule_data(date)'),(2,'purge','app_private.purge_expired_schedule_data(date, text)'),
  (3,'ebt','app_private.event_belongs_to_team(uuid, text, uuid)'),(4,'gss','public.get_shared_schedule(text, uuid)'),
  (5,'ssan','public.save_shared_attendance_note(text, uuid, uuid, text)'),(6,'sse','app_private.schedule_share_events(public.schedule_shares)'),
  (7,'css','public.create_schedule_share(uuid, text[], date, date, uuid[], text, date)'),(8,'ssa','public.save_shared_attendance(text, uuid, uuid, text, text)'),
  (9,'tk','app_private.tournament_key(public.tournaments)'),(10,'val','app_private.event_attendance_validate()')) v(o, k, sig) join pg_proc p on p.oid = to_regprocedure(v.sig)"; }
check '再現: 10関数の MD5 が本番の診断結果と完全に一致' "$(md5s)" "$EXP_PROD"
check '再現: tournament_ids なし・event_scope の既定値 2・CHECK (1, 2)・大会の時刻/tournament_id/note/notes_allowed あり' \
  "$($T -f $O/01_修復前確認.sql | cut -d'|' -f2,3,4,7,8,9,10)" 'f|2|CHECK ((event_scope = ANY (ARRAY[1, 2])))|t|t|t|t'
check '01 修復前確認: state = A(修復の対象)' "$($T -f $O/01_修復前確認.sql | cut -d'|' -f1)" 'A: 修復の対象(報告された本番の不整合と一致)'
check '01 修復前確認: 想定外の event_scope 0・場所の前後の U+2028 の大会 0・前後に U+2028 が残るメモ 1(参考)・重複定義 0・自動削除ジョブなし' \
  "$($T -f $O/01_修復前確認.sql | cut -d'|' -f16,18,19,20,21)" "0|0|$NOTE_EDGE|0|f"

# ---------------------------------------------------------------------------------------------------------
# 中断の確認(どれも何も変更しない)
# ---------------------------------------------------------------------------------------------------------
snap() { echo "$($T -f $O/01_修復前確認.sql)#$($T -f $O/02_修復前データ整合性確認.sql)#$($T -f $O/06_関数ハッシュ・権限確認.sql)"; }
# (1) 場所の前後に U+2028 がある大会があると中断する
$T -c "insert into tournaments(id, team_id, name, game_date, location) values ('$TU', '$A', '大会U', current_date + 4, E'\u2028体育館')" >/dev/null
S0=$(snap)
check '中断(大会の場所): 01 の tournaments_key_change' "$($T -f $O/01_修復前確認.sql | cut -d'|' -f18)" "$TU_CHANGE"
if [ "$CLASS_LS" = f ]; then
check '中断(大会の場所): 修復SQLは「場所の前後に U+2028・U+2029 がある大会」で中断し、何も変更しない' "$($T -f $O/03_修復.sql 2>&1 | grep -o '場所の前後に U+2028・U+2029 がある大会が 1 件' | head -1)|$( [ "$(snap)" = "$S0" ] && echo same)" '場所の前後に U+2028・U+2029 がある大会が 1 件|same'
else
  echo "INFO | この照合順序では大会の場所の前後の U+2028 は修復の前から取り除かれ、識別子が変わらないため中断の条件に当たらない(照合順序 C の実行で確認)"
fi
$T -c "delete from tournaments where id = '$TU'" >/dev/null
BEFORE01=$($T -f $O/01_修復前確認.sql); BEFORE02=$($T -f $O/02_修復前データ整合性確認.sql); BEFORE06=$($T -f $O/06_関数ハッシュ・権限確認.sql)
S0=$(snap)
SHARES_EVENTS_BEFORE=$($T -c "select string_agg(s.title || ':' || e.kind || ':' || e.id, ',' order by s.title, e.kind, e.id) from schedule_shares s cross join lateral app_private.schedule_share_events(s) e")
# (2) 修復の途中で異常(コミットの直前でエラー)→ すべて取り消される
python3 - $O/03_修復.sql $TMPD/repair041_inject_$$.sql <<'EOF'
import sys
s = open(sys.argv[1], encoding='utf-8').read()
open(sys.argv[2], 'w', encoding='utf-8').write(s.replace("notify pgrst, 'reload schema';\n\ncommit;", "select 1 / 0;  -- 異常の注入(検証用)\nnotify pgrst, 'reload schema';\n\ncommit;", 1))
EOF
check '異常の注入: 検証用のファイルにエラーを1か所だけ入れた' "$(grep -c '異常の注入' $TMPD/repair041_inject_$$.sql)" '1'
check '異常の注入: 修復SQLがエラーになり、列・制約・既定値・関数・データ・権限がすべて修復前のまま(トランザクションのロールバック)' \
  "$($T -v ON_ERROR_STOP=1 -f $TMPD/repair041_inject_$$.sql 2>&1 | grep -o 'division by zero' | head -1)|$( [ "$(snap)" = "$S0" ] && echo same)" 'division by zero|same'
check '異常の注入: 関数の MD5 も本番の診断の値のまま' "$(md5s)" "$EXP_PROD"
# (3) ロックを取れない(共有リンクを読み取り中の別の処理)→ 5秒で中断
(psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -c "begin; lock table public.schedule_shares in access share mode; select pg_sleep(9); commit;" >/dev/null 2>&1 &)
sleep 1
START=$(date +%s)
LT=$($T -v ON_ERROR_STOP=1 -f $O/03_修復.sql 2>&1 | grep -o 'lock timeout' | head -1)
EL=$(( $(date +%s) - START ))
check 'ロックの待ち: lock_timeout(5秒)で中断し、何も変更しない' "$LT|$( [ $EL -le 8 ] && echo fast)|$( [ "$(snap)" = "$S0" ] && echo same)" 'lock timeout|fast|same'
sleep 9
# (4) 関数の本文が1文字でも変わっている(貼り付けでの欠落・改変)→ MD5 の照合で中断
sed 's/有効な共有リンクが多すぎます/有効な共有リンクが多すぎます!/' $O/03_修復.sql > $TMPD/repair041_tamper_$$.sql
check '本文の改変: 作成した関数の MD5 が期待値と違うため中断し、何も変更しない' "$($T -f $TMPD/repair041_tamper_$$.sql 2>&1 | grep -o '修復後の関数の MD5 が期待値と違う' | head -1)|$( [ "$(snap)" = "$S0" ] && echo same)" '修復後の関数の MD5 が期待値と違う|same'
python3 - "$O/03_修復.sql" $TMPD/repair041_strip_$$.sql <<'EOF'
import sys
s = open(sys.argv[1], encoding='utf-8').read()
i = s.index('create or replace function app_private.tournament_key')
open(sys.argv[2], 'w', encoding='utf-8').write(s[:i] + s[i:].replace('\\u2028\\u2029', '', 2))   # tournament_key の本文の正規表現から 2 か所の \\u2028\\u2029 を落とす(欠落の再発の模擬)
EOF
check '欠落の模擬: tournament_key の正規表現から U+2028・U+2029 が落ちた修復SQLは中断し、何も変更しない' "$($T -f $TMPD/repair041_strip_$$.sql 2>&1 | grep -o '修復後の関数の MD5 が期待値と違う' | head -1)|$( [ "$(snap)" = "$S0" ] && echo same)" '修復後の関数の MD5 が期待値と違う|same'
rm -f $TMPD/repair041_inject_$$.sql $TMPD/repair041_tamper_$$.sql $TMPD/repair041_strip_$$.sql
# (5) 正常に 041 が適用されているDB(036〜045 だけ)への誤適用
DB_CREATE_OPTS="${REPAIR_TEST_DB_OPTS:-}" bash tests/db/load_base.sh $REF >/dev/null 2>&1
apply_migs $REF $M040 $M045
REFS=$($TR -f $O/06_関数ハッシュ・権限確認.sql)
check '誤適用: 正常なDBでは 01 の state = B' "$($TR -f $O/01_修復前確認.sql | cut -d'|' -f1)" 'B: 正常(041 が正しく適用済み。修復SQLは適用しない)'
check '誤適用: 正常なDBでは修復SQLが中断し、何も変更しない' "$($TR -f $O/03_修復.sql 2>&1 | grep -o '041 は正しく適用されています' | head -1)|$( [ "$($TR -f $O/06_関数ハッシュ・権限確認.sql)" = "$REFS" ] && echo same)" '041 は正しく適用されています|same'
check '誤適用: 正常なDBでは切り戻しSQLも中断する' "$($TR -f $O/08_関数の切り戻し.sql 2>&1 | grep -o '修復済みの状態ではない' | head -1)" '修復済みの状態ではない'
check '切り戻し: 不整合の状態(修復前)では切り戻しSQLは中断する' "$($T -f $O/08_関数の切り戻し.sql 2>&1 | grep -o '修復済みの状態ではない' | head -1)|$( [ "$(snap)" = "$S0" ] && echo same)" '修復済みの状態ではない|same'

# ---------------------------------------------------------------------------------------------------------
# 修復
# ---------------------------------------------------------------------------------------------------------
OUT=$($P -f $O/03_修復.sql 2>&1)
check '修復: エラーなく完了し、結果の state = C' "$(echo "$OUT" | grep -c ERROR)|$($T -f $O/04_修復後確認.sql | cut -d'|' -f1)" '0|C: 修復済み(修復SQLは適用しない)'
POST=$($T -f $O/04_修復後確認.sql)
check '04: tournament_ids(uuid[]・null 可・既定値なし)・CHECK・event_scope の CHECK (1, 2, 3)・既定値 3' "$(echo "$POST" | cut -d'|' -f2-5)" 'uuid[]:nullable:no-default|CHECK (((tournament_ids IS NULL) OR ((cardinality(tournament_ids) >= 1) AND (cardinality(tournament_ids) <= 100))))|CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))|3'
check '04: 関数のラベル(旧関数3件は 041、Unicode の2件は修復版、ほかは最新のまま)' "$(echo "$POST" | cut -d'|' -f6)" 'tk=repaired val=repaired sse=041 css=041 ssa=041 gss=043 ssan=043 cnt=041 purge=041 ebt=041 psk=040'
check '04: 修復後の MD5(tk・val は新しい期待値、旧関数3件は 041 の原本と同じ)' "$(echo "$POST" | cut -d'|' -f7-11)" '96af4d42e78f9d8e1cbcfd2c02547ce4|1eff237071576e0f757d5ceeae8d01a6|af13e382776dabb0ef1f76a2f4f23820|0805d438c18c0784663e897f99533838|cf59b3a5ac23d6c641f988827a628a2f'
check '04: 自動削除の関数の MD5 が修復前と同じ(変更なし)' "$(echo "$POST" | cut -d'|' -f12)" 'cnt:4592af2d13dbb07633692ddd716acde9 purge:c41ff7b1db1168b982ab1d99f031000b'
check '04: SECURITY DEFINER・search_path(tournament_key は INVOKER のまま、ほかは DEFINER・search_path 固定)' "$(echo "$POST" | cut -d'|' -f13)" 'tk=f:t val=t:t sse=t:t css=t:t ssa=t:t'
check '04: event_scope・notes_allowed の内訳が修復前と同じ・scope 1・2 に大会なし・実行権限が修復前と同じ・ジョブなし・正規表現の自己テスト' \
  "$(echo "$POST" | cut -d'|' -f14,15,16,17,18,19,20)" "$(echo "$BEFORE01" | cut -d'|' -f15,17)|0|$(echo "$BEFORE01" | cut -d'|' -f22)|f|0|t"
AFTER05=$($T -f $O/05_修復後データ整合性確認.sql)
check '05: 22項目(全テーブルの件数・全列のハッシュ)・行ごとの共有リンク・出欠の内訳が修復前(02)と同じ' "$(echo "$AFTER05" | cut -d'|' -f1-23)" "$BEFORE02"
check '05: event_scope 1・2 のリンクに大会なし・大会付きのリンク 0' "$(echo "$AFTER05" | cut -d'|' -f24,25)" '0|0'
check '06: 関数・テーブル・列の権限、RLS のポリシー、トリガーのハッシュが修復前と同じ' "$($T -f $O/06_関数ハッシュ・権限確認.sql | tail -1 | cut -d'|' -f4)" "$(echo "$BEFORE06" | tail -1 | cut -d'|' -f4)"
check '06: 関数ごとの所有者・SECURITY DEFINER・search_path・実行権限が修復前と同じ' "$($T -f $O/06_関数ハッシュ・権限確認.sql | head -11 | cut -d'|' -f2,8-11)" "$(echo "$BEFORE06" | head -11 | cut -d'|' -f2,8-11)"
check '06: 修復後のラベルがすべて label_after と一致' "$($T -f $O/06_関数ハッシュ・権限確認.sql | head -11 | awk -F'|' '$5 != $7' | wc -l | tr -d ' ')" '0'
check '修復: 既存の共有リンクの対象の予定(公開範囲)が修復前と同じ' "$($T -c "select string_agg(s.title || ':' || e.kind || ':' || e.id, ',' order by s.title, e.kind, e.id) from schedule_shares s cross join lateral app_private.schedule_share_events(s) e")" "$SHARES_EVENTS_BEFORE"
check '修復: 不整合の間に保存したメモは変更しない(データの UPDATE なし)' "$($T -c "select md5(note) from event_attendance where event_id = '$SA' and player_id = '$PA1'")" "$NOTE_BEFORE"
# 正常に 041 を適用したDBと、構造が同じ(違いは tournament_ids の列の位置と、正規表現の表記だけ)
pg_dump -h 127.0.0.1 -p $PGPORT -U postgres -s --no-owner $DB > $TMPD/repair041_a_$$.sql
pg_dump -h 127.0.0.1 -p $PGPORT -U postgres -s --no-owner $REF > $TMPD/repair041_b_$$.sql
SCHEMA_DIFF=$(python3 - $TMPD/repair041_a_$$.sql $TMPD/repair041_b_$$.sql <<'EOF'
import sys
raw = '^[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'
esc = ''.join('\\u%04x' % ord(c) if ord(c) > 127 else c for c in raw)
a = open(sys.argv[1], encoding='utf-8').read()
b = open(sys.argv[2], encoding='utf-8').read()
n_esc = a.count(esc)
a = a.replace(esc, raw)
norm = lambda s: sorted(l.rstrip(',') for l in s.split('\n') if not l.startswith('--') and not l.startswith('\\restrict') and not l.startswith('\\unrestrict'))
print(f'escaped={n_esc} diff={sum(1 for x, y in zip(norm(a), norm(b)) if x != y) + abs(len(norm(a)) - len(norm(b)))}')
EOF
)
check '構造: 正常に 041 を適用したDBとスキーマが同じ(正規表現の表記2か所を原本の表記に戻し、列の順序を除いて比較)' "$SCHEMA_DIFF" 'escaped=2 diff=0'
rm -f $TMPD/repair041_a_$$.sql $TMPD/repair041_b_$$.sql
# 二重適用
S1=$(echo "$($T -f $O/04_修復後確認.sql)#$($T -f $O/05_修復後データ整合性確認.sql)#$($T -f $O/06_関数ハッシュ・権限確認.sql)")
check '二重適用: 修復済みのDBでは修復SQLが中断し、何も変更しない' "$($T -f $O/03_修復.sql 2>&1 | grep -o 'すでに修復済みです' | head -1)|$( [ "$(echo "$($T -f $O/04_修復後確認.sql)#$($T -f $O/05_修復後データ整合性確認.sql)#$($T -f $O/06_関数ハッシュ・権限確認.sql)")" = "$S1" ] && echo same)" 'すでに修復済みです|same'

# ---------------------------------------------------------------------------------------------------------
# 動作: 既存のリンク(event_scope 1・2)
# ---------------------------------------------------------------------------------------------------------
ev() { as_anon "select coalesce(string_agg(e->>'kind', ',' order by e->>'kind', e->>'id'), '-') from jsonb_array_elements((select get_shared_schedule('$1', null))->'events') e"; }
st() { as_anon "select ($1)->>'status'"; }
key_t() { $T -c "select app_private.tournament_key(t) from tournaments t where t.id = '$1'"; }
key_p() { $T -c "select app_private.practice_session_key(s) from practice_sessions s where s.id = '$1'"; }
check '既存(scope 2・期間内のすべて): 大会を含めない(練習2件・公式戦1件のまま)' "$(ev $OLD_ALL)" 'official,practice,practice'
check '既存(scope 2・練習だけ): 選んだ練習だけ' "$(ev $OLD_SEL)" 'practice'
check '既存(scope 2・不整合の間に発行): 大会を含めない' "$(ev $BROKEN_NEW)" 'official,practice,practice'
check '既存(scope 1): 予定の対象なし(変わらない)' "$(ev $SCOPE1)" '-'
check '既存(scope 2): 大会への出欠の保存は範囲外として拒否' "$(st "save_shared_attendance('$OLD_ALL', '$TA', '$PA2', 'yes', '$(key_t $TA)')")" 'out_of_scope'
check '既存(scope 2): 大会へのメモの保存も範囲外(不整合の間に発行したリンク)' "$(st "save_shared_attendance_note('$BROKEN_NEW', '$TA', '$PA2', 'メモ')")" 'out_of_scope'
check '既存: event_scope は修復前のまま(1=1件、2=5件)' "$($T -c "select string_agg(event_scope::text, ',' order by event_scope) from schedule_shares")" '1,2,2,2,2,2'
check '既存: メモの公開設定(notes_allowed)は修復前のまま(043 より前のリンクは false)' "$(as_anon "select ((select get_shared_schedule('$OLD_ALL', null))->'share'->>'notes')")|$(st "save_shared_attendance_note('$OLD_ALL', '$SA', '$PA2', 'メモ')")" 'false|forbidden'
check '既存: 不整合の間に発行したリンク(notes_allowed = true)は練習のメモを保存できる' "$(st "save_shared_attendance_note('$BROKEN_NEW', '$SA', '$PA2', '練習のメモ')")" 'ok'

# ---------------------------------------------------------------------------------------------------------
# 動作: 修復後に発行するリンク(event_scope = 3)
# ---------------------------------------------------------------------------------------------------------
NEW_ALL=$(as_user $UA "select token from create_schedule_share('$A', array['availability','attendance'], current_date, current_date + 6, null, '修復後・すべて', null)")
NEW_T=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$TA']::uuid[], '修復後・大会だけ', null)")
NEW_P=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$SA']::uuid[], '修復後・練習だけ', null)")
check '新規: 修復後に発行したリンクは event_scope = 3・notes_allowed = true・大会だけのリンクは tournament_ids に大会' \
  "$($T -c "select string_agg(event_scope || ':' || notes_allowed || ':' || coalesce(cardinality(tournament_ids), 0), ',' order by title) from schedule_shares where title like '修復後%'")" '3:true:0,3:true:1,3:true:0'
check '新規(期間内のすべて): 大会を含む' "$(ev $NEW_ALL)" 'official,practice,practice,tournament'
check '新規(大会だけ): 選んだ大会だけ(期間内のすべてにならない)' "$(ev $NEW_T)" 'tournament'
check '新規(練習だけ): 大会を含めない' "$(ev $NEW_P)" 'practice'
check '新規(大会だけ): 大会の出欠を保存できる' "$(st "save_shared_attendance('$NEW_T', '$TA', '$PA2', 'maybe', '$(key_t $TA)')")" 'ok'
check '新規(大会だけ): 大会のメモを保存できる' "$(st "save_shared_attendance_note('$NEW_T', '$TA', '$PA2', '午後から参加')")" 'ok'
check '新規(大会だけ): 保存した回答・メモを選手の表示で返す' "$(as_anon "select (select get_shared_schedule('$NEW_T', '$PA2'))->'member'->'attendance'->0->>'response' || ':' || ((select get_shared_schedule('$NEW_T', '$PA2'))->'member'->'attendance'->0->>'note')")" 'maybe:午後から参加'
check '新規(大会だけ): 範囲外の練習への保存は拒否' "$(st "save_shared_attendance('$NEW_T', '$SA', '$PA2', 'yes', '$(key_p $SA)')")|$(st "save_shared_attendance_note('$NEW_T', '$SA', '$PA2', 'x')")" 'out_of_scope|out_of_scope'
check '新規(練習だけ): 範囲外の大会への保存は拒否' "$(st "save_shared_attendance('$NEW_P', '$TA', '$PA2', 'yes', '$(key_t $TA)')")" 'out_of_scope'
check '新規: 古い識別子(場所の変更前)での保存は stale' "$(st "save_shared_attendance('$NEW_T', '$TA', '$PA2', 'yes', 'x')")" 'stale'

# ---------------------------------------------------------------------------------------------------------
# 他チーム・トークン
# ---------------------------------------------------------------------------------------------------------
check '他チーム: 別チームの大会を選んだリンクは発行できない' "$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$TB']::uuid[], '', null)" | grep -o '選んだ予定が共有する期間内にありません' | head -1)" '選んだ予定が共有する期間内にありません'
check '他チーム: 別チームのメンバーは A のリンクを発行できない' "$(as_user $UB "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '', null)" | grep -c 'ERROR')" '1'
check '他チーム: 別チームの選手で保存・メモ・選手の表示ができない' "$(st "save_shared_attendance('$NEW_ALL', '$TA', '$PB1', 'yes', '$(key_t $TA)')")|$(st "save_shared_attendance_note('$NEW_ALL', '$TA', '$PB1', 'x')")|$(as_anon "select (select get_shared_schedule('$NEW_ALL', '$PB1')) ? 'member'")" 'forbidden|forbidden|f'
check '他チーム: 別チームの大会・練習への保存は範囲外' "$(st "save_shared_attendance('$NEW_ALL', '$TB', '$PA2', 'yes', 'x')")|$(st "save_shared_attendance('$NEW_ALL', '$SB', '$PA2', 'yes', 'x')")" 'out_of_scope|out_of_scope'
check '他チーム: A のリンクの内容に B のデータ(大会B・B1)が含まれない' "$(as_anon "select (select get_shared_schedule('$NEW_ALL', null))::text ~ '(大会B|\"B1\")'")" 'f'
BAD="${NEW_T%?}x"; [ "$BAD" = "$NEW_T" ] && BAD="${NEW_T%?}y"
check 'トークン: 改ざんしたトークンは invalid(閲覧・出欠・メモ)' "$(st "get_shared_schedule('$BAD', null)")|$(st "save_shared_attendance('$BAD', '$TA', '$PA2', 'yes', 'x')")|$(st "save_shared_attendance_note('$BAD', '$TA', '$PA2', 'x')")" 'invalid|invalid|invalid'
check 'トークン: 期限切れのリンクは expired' "$(st "get_shared_schedule('$EXPIRED', null)")|$(st "save_shared_attendance('$EXPIRED', '$TA', '$PA2', 'yes', 'x')")" 'expired|expired'
check 'トークン: 無効化したリンクは revoked' "$(st "get_shared_schedule('$OLD_REV', null)")|$(st "save_shared_attendance_note('$OLD_REV', '$SA', '$PA2', 'x')")" 'revoked|revoked'
check 'トークン: 修復後に無効化した大会のリンクは revoked' "$(as_user $UA "select manage_schedule_share('$($T -c "select id from schedule_shares where title = '修復後・大会だけ'")', 'revoke')" >/dev/null; st "save_shared_attendance('$NEW_T', '$TA', '$PA2', 'yes', '$(key_t $TA)')")" 'revoked'

# ---------------------------------------------------------------------------------------------------------
# Unicode(場所・メモ)
# ---------------------------------------------------------------------------------------------------------
$T -c "insert into tournaments(id, team_id, name, game_date, location) values ('$TN', '$A', '大会N', current_date + 5, E'\u2028\u3000 第2' || E'\u2028' || '体育館' || E'\u00a0\ufeff\u2029\u205f')" >/dev/null
check 'Unicode(場所): 前後の U+2028・U+2029・U+3000・U+00A0・U+FEFF・U+205F を取り除き、間の U+2028 は残す' "$($T -c "select app_private.tournament_key(t) = (current_date + 5)::text || '|||第2' || E'\u2028' || '体育館' from tournaments t where t.id = '$TN'")" 't'
check 'Unicode(場所): 間の U+2028 は識別子に残る(既存の大会A)' "$($T -c "select app_private.tournament_key(t) = (current_date + 3)::text || '|||市民' || E'\u2028' || '体育館' from tournaments t where t.id = '$TA'")" 't'
NEW_N=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, array['$TN']::uuid[], 'Unicode', null)")
check 'Unicode(場所): 共有リンクの識別子で出欠を保存できる' "$(st "save_shared_attendance('$NEW_N', '$TN', '$PA1', 'yes', '$(key_t $TN)')")" 'ok'
check 'Unicode(場所): 前後の U+2028 を付けたままの識別子は stale' "$(st "save_shared_attendance('$NEW_N', '$TN', '$PA1', 'yes', E'$(key_t $TN)\u2028')")" 'stale'
as_anon "select save_shared_attendance_note('$NEW_N', '$TN', '$PA1', E'\u2029\u2028 メモ' || E'\u2028' || E'本文 \u3000\u00a0\ufeff\u202f')" >/dev/null
check 'Unicode(メモ): 前後の U+2028・U+2029・U+3000・U+00A0・U+FEFF・U+202F を取り除き、間の U+2028 は残す' "$($T -c "select note = 'メモ' || E'\u2028' || '本文' from event_attendance where event_id = '$TN' and player_id = '$PA1'")" 't'
check 'Unicode(メモ): Unicode の空白だけのメモは未設定(null)' "$(as_anon "select save_shared_attendance_note('$NEW_N', '$TN', '$PA1', E'\u2028\u2029\u3000\u1680\u200a')->>'status'" ; $T -c "select note is null from event_attendance where event_id = '$TN' and player_id = '$PA1'")" 'ok
t'
check 'Unicode(メモ): 通常の画面(メンバーの保存)でも前後の U+2028 を取り除く' "$(as_user $UA "update event_attendance set note = E'\u2028大会A\u2029' where event_id = '$TA' and player_id = '$PA1'" >/dev/null; $T -c "select note from event_attendance where event_id = '$TA' and player_id = '$PA1'")" '大会A'
check 'Unicode(練習): 練習の識別子は変わらない(practice_session_key は修復の対象外)' "$($T -c "select app_private.practice_session_key(s) = (current_date + 1)::text || '|||体育館' from practice_sessions s where s.id = '$SA'")" 't'

# ---------------------------------------------------------------------------------------------------------
# 権限・RLS・自動削除・メモ機能と共有リンクの緊急停止
# ---------------------------------------------------------------------------------------------------------
check '権限: anon は共有リンク・出欠のテーブルを直接読めない' "$(as_anon "select count(*) from schedule_shares" | grep -c 'permission denied')|$(as_anon "select count(*) from event_attendance" | grep -c 'permission denied')" '1|1'
check '権限: anon・authenticated は内部の関数(tournament_key・schedule_share_events)を実行できない' "$(as_anon "select app_private.tournament_key(t) from tournaments t limit 1" | grep -c 'permission denied')|$(as_user $UA "select count(*) from schedule_shares s, app_private.schedule_share_events(s)" | grep -c 'permission denied')" '1|1'
check '権限: authenticated も共有リンクのテーブルを直接読めない(一覧は list_schedule_shares 経由)' "$(as_user $UB "select count(*) from schedule_shares where team_id = '$A'" | grep -c 'permission denied')" '1'
check 'RPC: 別チームのメンバーは A の共有リンクの一覧を取得できない' "$(as_user $UB "select count(*) from list_schedule_shares('$A')" | grep -cE 'ERROR|^0$')" '1'
check 'RLS: 別チームのメンバーは A の大会の出欠を書けない' "$(as_user $UB "insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key) values ('$A', 'tournament', '$TA', '$PA2', 'yes', '$(key_t $TA)')" | grep -c 'ERROR')" '1'
check '自動削除: 件数の関数が実行でき、ジョブは登録されていない' "$($T -c "select (select count(*) from app_private.count_expired_schedule_data()) >= 1")|$($T -f $O/04_修復後確認.sql | cut -d'|' -f18)" 't|f'
$P -f supabase/ops/043_disable_notes.sql >/dev/null 2>&1
check '043 メモの停止: 停止中はメモを保存できない(出欠の保存はできる)' "$(st "save_shared_attendance_note('$NEW_ALL', '$SA', '$PA2', 'x')" | grep -c 'permission denied')|$(st "save_shared_attendance('$NEW_ALL', '$SA', '$PA2', 'yes', '$(key_p $SA)')")" '1|ok'
$P -f supabase/ops/043_enable_notes.sql >/dev/null 2>&1
check '043 メモの再開: メモを保存できる' "$(st "save_shared_attendance_note('$NEW_ALL', '$SA', '$PA2', 'x')")" 'ok'
$P -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
check '緊急停止(043): 修復後も、共有リンクの閲覧・保存・発行を止められる' "$(as_anon "select get_shared_schedule('$NEW_ALL', null)" | grep -c 'permission denied')|$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '', null)" | grep -c 'permission denied')" '1|1'
$P -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '緊急停止の解除: 再開すると閲覧できる' "$(st "get_shared_schedule('$NEW_ALL', null)")" 'ok'

# ---------------------------------------------------------------------------------------------------------
# 切り戻し(関数だけを戻す。公開範囲を広げない)
# ---------------------------------------------------------------------------------------------------------
EV_OLD_BEFORE="$(ev $OLD_ALL)|$(ev $OLD_SEL)|$(ev $BROKEN_NEW)|$(ev $SCOPE1)"
DATA_BEFORE_RB=$($T -f $O/05_修復後データ整合性確認.sql | cut -d'|' -f1-21)
RB=$($P -f $O/08_関数の切り戻し.sql 2>&1)
DATA_AFTER_RB=$($T -f $O/05_修復後データ整合性確認.sql | cut -d'|' -f1-21)
check '切り戻し: エラーなく完了し、旧関数3件が 040・Unicode の2件は修復版のまま・既定値 2' "$(echo "$RB" | grep -c ERROR)|$($T -f $O/04_修復後確認.sql | cut -d'|' -f5,6)" '0|2|tk=repaired val=repaired sse=040 css=040 ssa=040 gss=043 ssan=043 cnt=041 purge=041 ebt=041 psk=040'
check '切り戻し: 既存のリンク(scope 1・2)の対象は変わらない' "$(ev $OLD_ALL)|$(ev $OLD_SEL)|$(ev $BROKEN_NEW)|$(ev $SCOPE1)" "$EV_OLD_BEFORE"
check '切り戻し: 修復後に発行したリンク(scope 3)は対象がなくなる(大会だけのリンクも「期間内のすべて」にならない)' "$(ev $NEW_ALL)|$(ev $NEW_N)|$(ev $NEW_P)" '-|-|-'
check '切り戻し: tournament_ids の列・CHECK (1, 2, 3) は残り、データは変わらない' "$($T -f $O/04_修復後確認.sql | cut -d'|' -f2,4)|$( [ "$DATA_AFTER_RB" = "$DATA_BEFORE_RB" ] && echo same)" 'uuid[]:nullable:no-default|CHECK ((event_scope = ANY (ARRAY[1, 2, 3])))|same'
RB_NEW=$(as_user $UA "select token from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, '切り戻し後', null)")
check '切り戻し: 切り戻しの後に発行するリンクは event_scope = 2(大会を含めない)' "$($T -c "select event_scope from schedule_shares where title = '切り戻し後'")|$(ev $RB_NEW)" '2|official,practice,practice'
check '切り戻し: 実行権限・RLS は変わらない' "$($T -f $O/06_関数ハッシュ・権限確認.sql | tail -1 | cut -d'|' -f4)" "$(echo "$BEFORE06" | tail -1 | cut -d'|' -f4)"
check '切り戻しの後: 修復SQLは想定外の状態として中断する(再修復は別途レビュー)' "$($T -f $O/03_修復.sql 2>&1 | grep -o '想定外の状態のため中断します' | head -1)" '想定外の状態のため中断します'
check '切り戻しの二重実行: 中断する' "$($T -f $O/08_関数の切り戻し.sql 2>&1 | grep -o '修復済みの状態ではない' | head -1)" '修復済みの状態ではない'

# ---------------------------------------------------------------------------------------------------------
# 緊急停止中の本番に修復を適用した場合(停止の状態を維持する)
# ---------------------------------------------------------------------------------------------------------
psql -h 127.0.0.1 -p $PGPORT -U postgres -d $REF -q -v ON_ERROR_STOP=1 -f tests/db/repair_041/repro_prod_state.sql 2>&1 | grep -v NOTICE
psql -h 127.0.0.1 -p $PGPORT -U postgres -d $REF -q -f supabase/ops/043_disable_share_links.sql >/dev/null 2>&1
ACL_STOP=$($TR -f $O/01_修復前確認.sql | cut -d'|' -f22)
check '緊急停止中: 01 の share_acl がすべて 0000' "$ACL_STOP" 'create_schedule_share:0000 get_shared_schedule:0000 list_schedule_shares:0000 manage_schedule_share:0000 save_shared_attendance:0000 save_shared_attendance_note:0000 save_shared_availability:0000'
psql -h 127.0.0.1 -p $PGPORT -U postgres -d $REF -q -v ON_ERROR_STOP=1 -f $O/03_修復.sql >/dev/null 2>&1
check '緊急停止中: 修復後も停止したまま(実行権限を戻さない)・state = C' "$($TR -f $O/04_修復後確認.sql | cut -d'|' -f1,17)" "C: 修復済み(修復SQLは適用しない)|$ACL_STOP"
psql -h 127.0.0.1 -p $PGPORT -U postgres -d $REF -q -f supabase/ops/043_enable_share_links.sql >/dev/null 2>&1
check '緊急停止の解除(修復後): 稼働中の実行権限に戻る' "$($TR -f $O/04_修復後確認.sql | cut -d'|' -f17)" 'create_schedule_share:0010 get_shared_schedule:0110 list_schedule_shares:0010 manage_schedule_share:0010 save_shared_attendance:0110 save_shared_attendance_note:0110 save_shared_availability:0110'

# ---------------------------------------------------------------------------------------------------------
# 正規表現の表記の変更で意味が変わらないこと(すべての Unicode の文字。このDBの照合順序と COLLATE "C" の両方)
# ---------------------------------------------------------------------------------------------------------
EQ=$(python3 - <<'PY'
raw = '^[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'
esc = ''.join('\\u%04x' % ord(c) if ord(c) > 127 else c for c in raw)
for coll in ('', ' collate "C"'):
    print(f"select count(*) filter (where regexp_replace(s{coll}, '{raw}', '', 'g') is distinct from regexp_replace(s{coll}, '{esc}', '', 'g')) from "
          "(select chr(c) || 'x' || chr(c) || chr(c) || 'y' || chr(c) as s from generate_series(1, 1114111) c where c not between 55296 and 57343) q;")
PY
)
check '正規表現: 原本(Unicode の文字)と修復版(\uXXXX)の結果が、全 1,112,063 字で同じ(DBの照合順序・COLLATE "C")' "$(echo "$EQ" | $T | tr '\n' ' ')" '0 0 '
echo "TOTAL $total / FAIL $fail"
[ $fail -eq 0 ]
