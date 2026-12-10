#!/bin/bash
# migration 046(お知らせのいいね)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   確認: 適用前・適用後の確認SQL、テーブルへの直接の読み書きの拒否、関数の実行権限、いいねの登録・取り消し・重複の防止、
#         複数の利用者の集計、他の利用者のいいね・user_id を取得・変更できないこと、チーム未所属の利用者、不正な記事ID・公開前・受付停止、
#         Preview(Origin)からの変更の拒否、同時の操作の整合性、匿名アカウントの削除、既存の関数・権限への影響、緊急停止、切り戻しと再適用
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=announcement_likes_test
export PGTZ=Asia/Tokyo
cd "$REPO"
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA"
bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in 036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share 040_practice_sessions \
         041_tournament_schedule_attendance 042_pro_unlock_requests 043_attendance_notes 044_log_tables_least_privilege 045_log_insert_masking; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
fail=0
total=0
check() { total=$((total+1)); if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=$((fail+1)); fi; }
contains() { total=$((total+1)); if printf '%s' "$2" | grep -q -- "$3"; then echo "PASS | $1"; else echo "FAIL | $1 | 期待(含む): $3 | 結果: $2"; fail=$((fail+1)); fi; }
# PostgREST と同じく、ロール・JWT のクレーム・リクエストヘッダーを設定して実行する
as_user() { $T -c "set role authenticated; set request.jwt.claims = '{\"sub\":\"$1\",\"role\":\"authenticated\"}'; set request.headers = '{\"origin\":\"${ORIGIN:-https://basketball-stats-mu.vercel.app}\"}'; $2" 2>&1; }
as_anon() { $T -c "set role anon; set request.jwt.claims = '{\"role\":\"anon\"}'; set request.headers = '{\"origin\":\"https://basketball-stats-mu.vercel.app\"}'; $1" 2>&1; }
AID=2026-12-08-update
A=aaaaaaaa-0000-0000-0000-000000000000; B=bbbbbbbb-0000-0000-0000-000000000000
UA=00000000-0000-0000-0000-0000000000a1; UA2=00000000-0000-0000-0000-0000000000a2; UB=00000000-0000-0000-0000-0000000000b1
UN=00000000-0000-0000-0000-0000000000e1   # チーム未所属の匿名アカウント
UC=00000000-0000-0000-0000-0000000000c1; UO=00000000-0000-0000-0000-0000000000c2   # 同意なし・古い版だけに同意(046 の適用後に同意の記録を作る)
$P <<SQL
insert into teams(id, name) values ('$A', 'TEAM A'), ('$B', 'TEAM B');
insert into auth.users(id) values ('$UA'), ('$UA2'), ('$UB'), ('$UN'), ('$UC'), ('$UO');
insert into team_members(team_id, user_id) values ('$A', '$UA'), ('$B', '$UA'), ('$A', '$UA2'), ('$B', '$UB');
SQL
for i in $(seq 1 30); do printf "insert into auth.users(id) values ('00000000-0000-0000-0000-%012d');\n" $((900000 + i)); done | $P

# 適用前の確認SQL・既存の関数と権限のスナップショット
PRE=$($T -f supabase/checks/046_precheck.sql)
check '適用前の確認SQL: 045 適用済み・046 のオブジェクトなし・同意の記録の表あり' "$PRE" 't|f|f|f|f|t|f|t|f'
SNAP_SQL="select md5(string_agg(x, E'\n' order by x)) from (
  select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' || coalesce(p.proacl::text, '') || md5(pg_get_functiondef(p.oid)) as x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'
      and p.proname not in ('get_announcement_like', 'get_announcement_likes', 'set_announcement_like')
  union all select table_schema || '.' || table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants
   where table_schema = 'public' and table_name not in ('announcement_like_targets', 'announcement_likes', 'announcement_like_settings', 'announcement_like_calls')
  union all select schemaname || '.' || tablename || ':' || policyname || ':' || coalesce(qual, '') || coalesce(with_check, '') from pg_policies where schemaname = 'public'
  union all select 'pub:' || tablename from pg_publication_tables) s"
SNAP0=$($T -c "$SNAP_SQL")
DATA0=$($T -c "select (select count(*) from teams) || '|' || (select count(*) from team_members) || '|' || (select count(*) from auth.users)")

$P -f supabase/migrations/046_announcement_likes.sql 2>&1 | grep -v NOTICE
POST=$($T -f supabase/checks/046_postcheck.sql)
# 同意の記録(要求する版。アプリの同意で user_consents に追記される行と同じ)。UC = 同意なし、UO = 古い版だけに同意
$P -c "insert into user_consents(user_id, terms_version, privacy_version) select id, '2026-12-07', '2026-12-07-3' from auth.users where id not in ('$UC', '$UO')" \
   -c "insert into user_consents(user_id, terms_version, privacy_version) values ('$UO', '2026-01-01', '2026-01-01')"
check '適用後の確認SQL: RLS 有効・テーブルの権限なし・関数の実行権限・SECURITY DEFINER・記事1件・いいね0件・Realtime なし' "$POST" 't|t|t|t|0|t|t|f|f|t|f|f|f|2|1|0|f|t|t|f|f|t|t|f|2026-12-07/2026-12-07-3|30|0|t|t'
check '既存の関数・テーブルの権限・RLS ポリシー・Realtime の対象は 046 の前後で変わらない' "$($T -c "$SNAP_SQL")" "$SNAP0"
check '既存のデータ(チーム・所属・匿名アカウント)は変わらない' "$($T -c "select (select count(*) from teams) || '|' || (select count(*) from team_members) || '|' || (select count(*) from auth.users)")" "$DATA0"
check '046 の再実行は止まる(二重適用しない)' "$($P -f supabase/migrations/046_announcement_likes.sql 2>&1 | grep -c 'すでに適用')" '1'

# 適用直後は受付を停止(writes_enabled の既定値 false)。アプリの設定にかかわらず、サーバーで登録・取り消しを拒否する
check '適用直後: いいねできない(受付の停止中。status = stopped)' "$(as_user $UA "select status from set_announcement_like('$AID', true)")" 'stopped'
check '適用直後: 取り消しもできない' "$(as_user $UA "select status from set_announcement_like('$AID', false)")" 'stopped'
check '適用直後: 行・回数の記録は増えない(受付の停止中は何も書き込まない)' "$($T -c "select count(*) from announcement_likes")|$($T -c "select count(*) from announcement_like_calls")" '0|0'
check '適用直後: いいね数の取得はできる' "$(as_user $UA "select like_count || ',' || liked from get_announcement_like('$AID')")" '0,false'
contains '受付の開始の手順(046_resume_like_writes.sql)は、要求する版が 2026-12-07-3(いいねの記載なし)のままなら中断する' "$($P -f supabase/ops/046_resume_like_writes.sql 2>&1)" '2026-12-07-3(いいねの記載なし)のまま'
check '中断した受付の開始の手順は何も変更しない' "$($T -c "select writes_enabled from announcement_like_settings")" 'f'
contains '要求する版の更新の手順は、YYYY のままなら中断する' "$($P -f supabase/ops/046_set_required_consent.sql 2>&1)" 'YYYY-MM-DD のまま'
check '中断した版の更新の手順は何も変更しない' "$($T -c "select required_terms_version || '/' || required_privacy_version from announcement_like_settings")" '2026-12-07/2026-12-07-3'
# 以降は受付中(新版の施行・版の設定・運営者の承認の後の状態)として確認する
$P -c "update announcement_like_settings set writes_enabled = true"

# テーブルへの直接の読み書き(anon・authenticated とも不可)
contains 'anon: announcement_likes を直接読めない' "$(as_anon "select * from announcement_likes")" 'permission denied'
contains 'authenticated: announcement_likes を直接読めない(他の利用者の user_id を取得できない)' "$(as_user $UA "select user_id from announcement_likes")" 'permission denied'
contains 'authenticated: announcement_likes に直接登録できない(他の利用者の user_id で登録できない)' "$(as_user $UA "insert into announcement_likes values ('$AID', '$UB')")" 'permission denied'
contains 'authenticated: announcement_likes を直接削除できない' "$(as_user $UA "delete from announcement_likes")" 'permission denied'
contains 'authenticated: いいねを受け付ける記事を追加できない(任意の記事IDを登録できない)' "$(as_user $UA "insert into announcement_like_targets(announcement_id, published_at) values ('spam-1', now())")" 'permission denied'
contains 'authenticated: 記事の受付状態を変更できない' "$(as_user $UA "update announcement_like_targets set accepting = false")" 'permission denied'
check '関数の戻り値は、いいね数と自分の状態(と拒否の理由)だけ(user_id などを返さない)' "$($T -c "select pg_get_function_result('get_announcement_like(text)'::regprocedure) || ' / ' || pg_get_function_result('set_announcement_like(text, boolean)'::regprocedure)")" 'TABLE(like_count bigint, liked boolean) / TABLE(like_count bigint, liked boolean, status text)'

# 取得・登録・取り消し
check 'anon: いいね数を取得できる(0件のとき 0・未いいね)' "$(as_anon "select like_count || ',' || liked from get_announcement_like('$AID')")" '0,false'
contains 'anon: いいねできない(ログインが必要)' "$(as_anon "select * from set_announcement_like('$AID', true)")" 'permission denied'
check '初回のいいね: 1件・いいね済み' "$(as_user $UA "select like_count || ',' || liked from set_announcement_like('$AID', true)")" '1,true'
check '同じ利用者の2回目のいいね: 重複せず 1件のまま' "$(as_user $UA "select like_count || ',' || liked from set_announcement_like('$AID', true)")" '1,true'
check '別の利用者(同じチーム)のいいね: 2件' "$(as_user $UA2 "select like_count || ',' || liked from set_announcement_like('$AID', true)")" '2,true'
check 'チーム未所属の利用者のいいね: 3件' "$(as_user $UN "select like_count || ',' || liked from set_announcement_like('$AID', true)")" '3,true'
check '他のチームの利用者から見ても合計は同じ・自分は未いいね' "$(as_user $UB "select like_count || ',' || liked from get_announcement_like('$AID')")" '3,false'
check '複数のチームに所属する利用者: チームに関係なく同じ状態(チームの切り替えで変わらない)' "$(as_user $UA "select like_count || ',' || liked from get_announcement_like('$AID')")" '3,true'
check 'いいねの取り消し: 2件・未いいね' "$(as_user $UA "select like_count || ',' || liked from set_announcement_like('$AID', false)")" '2,false'
check '2回目の取り消し: 減りすぎない(2件のまま)' "$(as_user $UA "select like_count || ',' || liked from set_announcement_like('$AID', false)")" '2,false'
check '未いいねの利用者の取り消しは、他の利用者のいいねを消さない' "$(as_user $UB "select like_count || ',' || liked from set_announcement_like('$AID', false)")" '2,false'
check 'テーブルの行数と関数のいいね数が一致する' "$($T -c "select count(*) from announcement_likes where announcement_id = '$AID'")" '2'
check '保存される情報は記事ID・匿名アカウントID・登録日時だけ' "$($T -c "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'announcement_likes'")" 'announcement_id,user_id,created_at'

# 不正な記事ID・公開前・受付停止
check '登録されていない記事IDにはいいねできない' "$(as_user $UA "select status from set_announcement_like('no-such-article', true)")" 'unavailable'
check '登録されていない記事IDの取得は何も返さない' "$(as_user $UA "select count(*) from get_announcement_like('no-such-article')")" '0'
check '形式の不正な記事ID(SQL・長い文字列)は登録されない' "$(as_user $UA "select status from set_announcement_like(''' or 1=1 --', true)")" 'unavailable'
check 'NULL の記事ID・状態は拒否' "$(as_user $UA "select status from set_announcement_like(null, true)")" 'invalid'
check 'NULL の状態は拒否' "$(as_user $UA "select status from set_announcement_like('$AID', null)")" 'invalid'
$P -c "insert into announcement_like_targets(announcement_id, published_at) values ('2099-01-01-future', '2099-01-01T00:00:00+09:00'), ('2026-01-01-closed', '2026-01-01T00:00:00+09:00')"
$P -c "update announcement_like_targets set accepting = false where announcement_id = '2026-01-01-closed'"
check '公開前の記事にはいいねできない' "$(as_user $UA "select status from set_announcement_like('2099-01-01-future', true)")" 'unavailable'
check '公開前の記事のいいね数は取得できない' "$(as_user $UA "select count(*) from get_announcement_like('2099-01-01-future')")" '0'
check '受付を止めた記事にはいいねできない' "$(as_user $UA "select status from set_announcement_like('2026-01-01-closed', true)")" 'unavailable'
check '受付を止めた記事のいいね数は表示できる' "$(as_user $UA "select like_count || ',' || liked from get_announcement_like('2026-01-01-closed')")" '0,false'
check '不正な記事IDの操作で行は増えない' "$($T -c "select count(*) from announcement_likes")" '2'
check '一覧用: 複数の記事を1回で取得(登録済み・公開済みだけ。未登録・公開前は返さない)' "$(as_user $UA "select string_agg(announcement_id || ':' || like_count || ':' || liked, ',' order by announcement_id) from get_announcement_likes(array['$AID', '2026-01-01-closed', '2099-01-01-future', 'no-such-article'])")" "2026-01-01-closed:0:false,$AID:$(as_user $UA "select like_count || ':' || liked from get_announcement_like('$AID')")"
check '一覧用: 1件ずつの取得(get_announcement_like)と同じ値・anon は liked = false' "$(as_anon "select like_count || ',' || liked from get_announcement_likes(array['$AID'])")" "$(as_anon "select like_count || ',' || liked from get_announcement_like('$AID')")"
check '一覧用: 51件以上・null・空の指定は何も返さない' "$(as_anon "select count(*) from get_announcement_likes((select array_agg('$AID'::text) from generate_series(1, 51)))")|$(as_anon "select count(*) from get_announcement_likes(null)")|$(as_anon "select count(*) from get_announcement_likes('{}')")" '0|0|0'
check '一覧用: 戻り値は記事ID・いいね数・自分の状態だけ(user_id を返さない)' "$($T -c "select pg_get_function_result('get_announcement_likes(text[])'::regprocedure)")" 'TABLE(announcement_id text, like_count bigint, liked boolean)'
contains '記事IDの形式の検査(大文字・記号は登録できない)' "$($P -c "insert into announcement_like_targets(announcement_id, published_at) values ('Bad_ID', now())" 2>&1)" 'violates check constraint'

# Preview(Origin)からの変更
check 'Preview の URL からはいいねできない(誤操作の防止。Origin は偽装できるため環境の分離ではない)' "$(ORIGIN=https://basketball-stats-abc123xyz-sakumaryoga-rgbs-projects.vercel.app as_user $UB "select status from set_announcement_like('$AID', true)")" 'preview'
check 'Preview の URL からは取り消しもできない' "$(ORIGIN=https://basketball-stats-git-feature-practice-schedule-sakumaryoga-rgbs-projects.vercel.app as_user $UA2 "select status from set_announcement_like('$AID', false)")" 'preview'
check 'Preview からの操作でデータは変わらない' "$($T -c "select count(*) from announcement_likes")" '2'
check 'Preview でもいいね数の取得はできる(読み取りのみ)' "$(ORIGIN=https://basketball-stats-abc123xyz-sakumaryoga-rgbs-projects.vercel.app as_user $UA2 "select like_count || ',' || liked from get_announcement_like('$AID')")" '2,true'
check '本番のURL(main の別名を含む)からはいいねできる' "$(ORIGIN=https://basketball-stats-git-main-sakumaryoga-rgbs-projects.vercel.app as_user $UB "select like_count from set_announcement_like('$AID', true)")" '3'
as_user $UB "select * from set_announcement_like('$AID', false)" >/dev/null

# 同時の操作・連打
for i in $(seq 1 30); do
  u=$(printf '00000000-0000-0000-0000-%012d' $((900000 + i)))
  as_user $u "select * from set_announcement_like('$AID', true)" >/dev/null &
  as_user $u "select * from set_announcement_like('$AID', true)" >/dev/null &
done
wait
check '30人が同時に2回ずつ(連打)いいね: 30件増えて 32件・重複なし' "$($T -c "select count(*) || ',' || count(distinct user_id) from announcement_likes where announcement_id = '$AID'")" '32,32'
for i in $(seq 1 30); do
  u=$(printf '00000000-0000-0000-0000-%012d' $((900000 + i)))
  as_user $u "select * from set_announcement_like('$AID', $([ $((i % 2)) = 0 ] && echo true || echo false))" >/dev/null &
  as_user $u "select * from set_announcement_like('$AID', false)" >/dev/null &
  as_user $u "select * from set_announcement_like('$AID', $([ $((i % 2)) = 0 ] && echo true || echo false))" >/dev/null &
done
wait
check '登録と取り消しを同時に送っても、件数と行が一致し重複しない' "$($T -c "select (select count(*) from announcement_likes where announcement_id = '$AID') = (select count(distinct user_id) from announcement_likes where announcement_id = '$AID')")" 't'
check '同時の操作後: 関数のいいね数 = 行数' "$(as_anon "select like_count from get_announcement_like('$AID')")" "$($T -c "select count(*) from announcement_likes where announcement_id = '$AID'")"
$P -c "delete from announcement_likes where user_id::text like '00000000-0000-0000-0000-0000009%'"

# 匿名アカウントの削除
$P -c "delete from auth.users where id = '$UN'"
check '匿名アカウントを削除すると、そのアカウントのいいねも削除される' "$($T -c "select count(*) from announcement_likes where user_id = '$UN'") $(as_anon "select like_count from get_announcement_like('$AID')")" '0 1'

# サーバー側の同意の確認(端末の保存内容・アプリの表示に依存しない)
check '同意の記録がない匿名アカウントはいいねできない' "$(as_user $UC "select status from set_announcement_like('$AID', true)")" 'consent_required'
check '古い版だけに同意した匿名アカウントはいいねできない' "$(as_user $UO "select status from set_announcement_like('$AID', true)")" 'consent_required'
check '未同意の匿名アカウントもいいね数は取得できる(読み取りのみ)' "$(as_user $UC "select count(*) from get_announcement_like('$AID')")" '1'
check '未同意の操作でデータは変わらない' "$($T -c "select count(*) from announcement_likes where user_id in ('$UC', '$UO')")" '0'
sed "s/'YYYY-MM-DD',/'2026-12-20',/; s/'YYYY-MM-DD-N',/'2026-12-20-1',/" supabase/ops/046_set_required_consent.sql | $P >/dev/null
check '要求する版を更新すると、旧版に同意した匿名アカウントはいいねできない' "$(as_user $UA2 "select status from set_announcement_like('$AID', false)")" 'consent_required'
$P -c "insert into user_consents(user_id, terms_version, privacy_version) values ('$UA2', '2026-12-20', '2026-12-20-1')"
check '新しい版に同意すると、いいねできる' "$(as_user $UA2 "select liked from set_announcement_like('$AID', true)")" 't'
sed "s/'YYYY-MM-DD',/'2026-12-07',/; s/'YYYY-MM-DD-N',/'2026-12-07-3',/" supabase/ops/046_set_required_consent.sql | $P >/dev/null
contains '設定の表は authenticated から読めない' "$(as_user $UA "select * from announcement_like_settings")" 'permission denied'
contains '設定の表は authenticated から変更できない(受付の再開・版の変更をできない)' "$(as_user $UA "update announcement_like_settings set writes_enabled = true")" 'permission denied'
contains '回数の表は authenticated から変更できない(回数を戻せない)' "$(as_user $UA "delete from announcement_like_calls")" 'permission denied'

# 呼び出しの回数の上限(テストのため上限を5回にする)
#   数える対象: 受付中の、ログイン済みの呼び出しすべて(無効な記事ID・不正なパラメータ・同意なし・Preview の Origin を含む)。
#   拒否の理由は戻り値で返すため、拒否した呼び出しの回数も取り消されない
$P -c "update announcement_like_settings set max_calls_per_window = 5"
U5=00000000-0000-0000-0000-000000900005; U6=00000000-0000-0000-0000-000000900006; U7=00000000-0000-0000-0000-000000900007
calls() { $T -c "select coalesce((select calls from announcement_like_calls where user_id = '$1'), 0)"; }
$P -c "delete from announcement_like_calls where user_id in ('$U5', '$U6', '$U7', '$UC', '$UA')"
# (1) 無効な操作の繰り返し
R=""; for i in 1 2 3 4 5; do R="$R$(as_user $U5 "select status from set_announcement_like('no-such-article-$i', true)"),"; done
check '無効な記事IDの繰り返し: 5回とも unavailable で、回数は 5 まで数える(失敗した呼び出しも取り消されない)' "$R$(calls $U5)" 'unavailable,unavailable,unavailable,unavailable,unavailable,5'
check '無効な操作で上限に達すると、正しい操作も拒否する(6回目。status = rate_limited)' "$(as_user $U5 "select status from set_announcement_like('$AID', true)")" 'rate_limited'
check '上限に達した後の呼び出しは回数を増やさない(5 のまま)・データは変わらない' "$(calls $U5)|$($T -c "select count(*) from announcement_likes where user_id = '$U5'")" '5|0'
X0=$($T -c "select xmin from announcement_like_calls where user_id = '$U5'")
for i in 1 2 3; do as_user $U5 "select status from set_announcement_like('$AID', true)" >/dev/null; done
check '上限に達した後の呼び出しは、回数の行を書き換えない(行のバージョン xmin が変わらない = 書き込みの負荷を増やさない)' "$($T -c "select xmin from announcement_like_calls where user_id = '$U5'")" "$X0"
check '不正なパラメータ(NULL)も数える(上限後は rate_limited)' "$(as_user $U5 "select status from set_announcement_like(null, true)")" 'rate_limited'
# (2) 正常な操作と無効な操作の混在
R=""; for a in "'$AID', true" "null, true" "'no-such-article', true" "'$AID', null" "'$AID', false" "'$AID', true"; do R="$R$(as_user $U6 "select status from set_announcement_like($a)"),"; done
check '正常・無効の混在: 5回目までは各理由を返し、6回目は rate_limited' "$R" 'ok,invalid,unavailable,invalid,ok,rate_limited,'
check '混在: データは正常な操作の結果だけ(登録→取り消し = 0件)・回数は 5' "$($T -c "select count(*) from announcement_likes where user_id = '$U6'")|$(calls $U6)" '0|5'
check '同意のない匿名アカウントの呼び出しも数える' "$(as_user $UC "select status from set_announcement_like('$AID', true)")|$(calls $UC)" 'consent_required|1'
check 'Preview の Origin からの呼び出しも数える' "$(ORIGIN=https://basketball-stats-abc123xyz-sakumaryoga-rgbs-projects.vercel.app as_user $U7 "select status from set_announcement_like('$AID', true)")|$(calls $U7)" 'preview|1'
check '他の匿名アカウントの回数・いいねは影響を受けない' "$(as_user $UA "select status || ',' || liked from set_announcement_like('$AID', true)")|$(calls $U5)|$(calls $U6)" 'ok,true|5|5'
contains '他の利用者の回数を変更できない(回数の表を直接更新できない)' "$(as_user $U5 "update announcement_like_calls set calls = 0 where user_id = '$U5'")" 'permission denied'
contains '回数の表を直接読めない' "$(as_user $U5 "select * from announcement_like_calls")" 'permission denied'
# (3) 制限時間の経過後の再開
$P -c "update announcement_like_calls set window_start = now() - interval '11 minutes' where user_id = '$U5'"
check '10分たつと再び操作できる(回数は 1 から数え直す)' "$(as_user $U5 "select status || ',' || liked from set_announcement_like('$AID', true)")|$(calls $U5)" 'ok,true|1'
$P -c "update announcement_like_calls set window_start = now() - interval '9 minutes' where user_id = '$U6'"
check '10分たつ前は拒否のまま' "$(as_user $U6 "select status from set_announcement_like('$AID', true)")" 'rate_limited'
check '回数の記録は匿名アカウントごとに1行・保存するのは区切りの開始時刻と回数だけ' "$($T -c "select count(*) from announcement_like_calls where user_id = '$U5'")|$($T -c "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'announcement_like_calls'")" '1|user_id,window_start,calls'
# (4) 同時の操作で上限を超えない(同じ匿名アカウントから20回を同時に送る)
U8=00000000-0000-0000-0000-000000900008
$P -c "delete from announcement_like_calls where user_id = '$U8'"
OUT=$(mktemp -d)
for i in $(seq 1 20); do as_user $U8 "select status from set_announcement_like('$AID', $([ $((i % 2)) = 0 ] && echo true || echo false))" > $OUT/$i & done
wait
check '同時に20回: 受け付けたのは上限の5回だけ・残り15回は rate_limited・回数は 5' "$(cat $OUT/* | grep -c '^ok$')|$(cat $OUT/* | grep -c '^rate_limited$')|$(calls $U8)" '5|15|5'
check '同時の操作の後も、いいねの行は1つまで(重複しない)' "$([ "$($T -c "select count(*) from announcement_likes where user_id = '$U8'")" -le 1 ] && echo ok)" 'ok'
rm -rf $OUT
$P -c "update announcement_like_settings set max_calls_per_window = 30" -c "delete from announcement_like_calls" -c "delete from announcement_likes where user_id in ('$U5', '$U6', '$U7', '$U8')"
as_user $UA "select * from set_announcement_like('$AID', false)" >/dev/null

# サーバー側の受付スイッチ(関数の実行権限・アプリの設定と独立)
$P -f supabase/ops/046_stop_like_writes.sql >/dev/null
check '受付の停止中: いいねできない' "$(as_user $UA "select status from set_announcement_like('$AID', true)")" 'stopped'
check '受付の停止中: いいね数は表示できる' "$(as_user $UA2 "select like_count || ',' || liked from get_announcement_like('$AID')")" '1,true'
sed "s/'YYYY-MM-DD',/'2026-12-21',/; s/'YYYY-MM-DD-N',/'2026-12-21-1',/" supabase/ops/046_set_required_consent.sql | $P >/dev/null
OUTR=$($P -f supabase/ops/046_resume_like_writes.sql 2>&1)
check '受付の開始の手順: 要求する版への同意の記録がまだない(新版の公開・同意の確認の前)と中断し、受付は停止のまま' "$(echo "$OUTR" | grep -c '同意の記録がまだありません')|$($T -c "select writes_enabled from announcement_like_settings")" '1|f'
sed "s/'YYYY-MM-DD',/'2026-12-20',/; s/'YYYY-MM-DD-N',/'2026-12-20-1',/" supabase/ops/046_set_required_consent.sql | $P >/dev/null
check '受付の開始の手順: 要求する版を新版にした後は有効にできる' "$($P -f supabase/ops/046_resume_like_writes.sql 2>&1 | grep -c ERROR)|$($T -c "select writes_enabled from announcement_like_settings")" '0|t'
sed "s/'YYYY-MM-DD',/'2026-12-07',/; s/'YYYY-MM-DD-N',/'2026-12-07-3',/" supabase/ops/046_set_required_consent.sql | $P >/dev/null
check '受付の再開後: 状態を指定して変更できる' "$(as_user $UA "select liked from set_announcement_like('$AID', false)")" 'f'

# 緊急停止・再開
$P -f supabase/ops/046_disable_likes.sql >/dev/null
contains '緊急停止中: いいねできない' "$(as_user $UA "select * from set_announcement_like('$AID', true)")" 'permission denied'
check '緊急停止中: いいね数は表示できる・データは残る' "$(as_user $UA2 "select like_count || ',' || liked from get_announcement_like('$AID')")" '1,true'
$P -f supabase/ops/046_enable_likes.sql >/dev/null
check '再開後: いいねできる' "$(as_user $UA "select like_count from set_announcement_like('$AID', true)")" '2'

# 記事の登録の手順(テンプレートの ID を置き換えて実行)
sed "s/YYYY-MM-DD-xxxx/2026-12-20-next/; s/YYYY-MM-DDTHH:MM:00+09:00/2026-12-01T10:00:00+09:00/" supabase/ops/046_register_announcement.sql | $P >/dev/null
check '記事の登録の手順: 新しい記事にいいねできる' "$(as_user $UA "select like_count || ',' || liked from set_announcement_like('2026-12-20-next', true)")" '1,true'
check '記事の登録の手順の再実行は何も変えない' "$(sed "s/YYYY-MM-DD-xxxx/2026-12-20-next/; s/YYYY-MM-DDTHH:MM:00+09:00/2026-12-01T10:00:00+09:00/" supabase/ops/046_register_announcement.sql | $P 2>&1 | grep -c ERROR) $($T -c "select count(*) from announcement_likes")" '0 3'
check '件数の確認SQL(記事ごとの件数のみ)' "$($T -f supabase/checks/046_like_counts.sql | grep -c '|')" '4'

# 記事の非公開・削除
sed "s/YYYY-MM-DD-xxxx/2026-12-20-next/" supabase/ops/046_unpublish_announcement.sql | $P >/dev/null
check '非公開の記事: いいね数・自分の状態を返さない(一覧用も)' "$(as_user $UA "select count(*) from get_announcement_like('2026-12-20-next')")|$(as_user $UA "select count(*) from get_announcement_likes(array['2026-12-20-next'])")" '0|0'
check '非公開の記事: いいね・取り消しできない' "$(as_user $UA "select status from set_announcement_like('2026-12-20-next', false)")" 'unavailable'
check '非公開にしてもデータは残る' "$($T -c "select count(*) from announcement_likes where announcement_id = '2026-12-20-next'")" '1'
$P -c "update announcement_like_targets set visible = true where announcement_id = '2026-12-20-next'"
check '再公開: 元のいいね数に戻る' "$(as_user $UA "select like_count || ',' || liked from get_announcement_like('2026-12-20-next')")" '1,true'
$P -c "delete from announcement_like_targets where announcement_id = '2026-12-20-next'"
check '記事の削除(登録の削除): その記事のいいねも削除される' "$($T -c "select count(*) from announcement_likes where announcement_id = '2026-12-20-next'")" '0'

# 切り戻しと再適用
RB=$($T -f supabase/rollbacks/046_announcement_likes_rollback.sql | tail -1)
check '切り戻し: 関数・テーブル(設定・回数の表を含む)が残らない' "$RB" 'f|f|f|f|f|f'
check '切り戻し後: 既存の関数・権限・ポリシーは適用前と同じ' "$($T -c "$SNAP_SQL")" "$SNAP0"
check '切り戻し後の適用前の確認SQL' "$($T -f supabase/checks/046_precheck.sql)" 't|f|f|f|f|t|f|t|f'
$P -f supabase/migrations/046_announcement_likes.sql 2>&1 | grep -v NOTICE
check '再適用: 適用後の確認SQLが期待値どおり' "$($T -f supabase/checks/046_postcheck.sql)" 't|t|t|t|0|t|t|f|f|t|f|f|f|2|1|0|f|t|t|f|f|t|t|f|2026-12-07/2026-12-07-3|30|0|t|t'

echo "TOTAL $total / FAIL $fail"
[ $fail = 0 ]
