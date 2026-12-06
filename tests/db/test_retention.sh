#!/bin/bash
# migration 038(スケジュール関連データの保存期間1年)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   確認: 削除対象(参加できる日時・出欠)と対象外(練習・試合の記録、スタッツ、選手など)、1年の境界・うるう年、
#         冪等性、一般ユーザーから実行できないこと、実行記録(成功・失敗)
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=retention
cd "$REPO"
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -tA -v ON_ERROR_STOP=1"
bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in supabase/migrations/036_practice_schedule.sql supabase/migrations/037_paid_features.sql supabase/migrations/038_schedule_retention.sql; do
  $P -f $f 2>&1 | grep -v NOTICE
done
# WITH_039=1: 039(共有リンク)で置き換えた削除処理でも、参加可能時間・出欠の削除が038と同じになることを確認する
[ "${WITH_039:-0}" = "1" ] || [ "${WITH_040:-0}" = "1" ] && $P -f supabase/migrations/039_schedule_share.sql 2>&1 | grep -v NOTICE
# WITH_040=1: 040(練習(親)・練習単位の出欠)で置き換えた削除処理でも、参加可能時間・出欠の削除が同じになることを確認する
[ "${WITH_040:-0}" = "1" ] && $P -f supabase/migrations/040_practice_sessions.sql 2>&1 | grep -v NOTICE
fail=0
check() { if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=1; fi; }

# テスト用データ: チームA。練習予定(games)を日付別に作り、出欠と参加可能日時を入れる
$P <<'SQL'
insert into teams(id, name) values ('aaaaaaaa-0000-0000-0000-000000000000', 'TEAM A');
insert into tournaments(id, team_id, name) values ('aaaaaaaa-1111-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000000', '大会');
insert into players(id, team_id, name) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000000', 'A');
-- 練習予定: 日付は基準日の前後(実行日 2027-03-01 → 基準日 2026-03-01)
insert into games(id, team_id, game_type, tournament_id, game_date, status) values
 ('00000000-0000-0000-0000-00000000aa01', 'aaaaaaaa-0000-0000-0000-000000000000', 'practice', null, '2026-02-28', 'final'),   -- 削除対象(出欠のみ)
 ('00000000-0000-0000-0000-00000000aa02', 'aaaaaaaa-0000-0000-0000-000000000000', 'practice', null, '2026-03-01', 'scheduled'), -- 境界: 残す
 ('00000000-0000-0000-0000-00000000aa03', 'aaaaaaaa-0000-0000-0000-000000000000', 'shooting', null, '2028-01-01', 'scheduled'), -- 未来: 残す
 ('00000000-0000-0000-0000-00000000aa04', 'aaaaaaaa-0000-0000-0000-000000000000', 'official', 'aaaaaaaa-1111-0000-0000-000000000000', '2024-05-01', 'final'); -- 古い公式戦
insert into stat_events(game_id, player_id, stat_key, quarter) values
 ('00000000-0000-0000-0000-00000000aa01', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'fg2_make', 1),
 ('00000000-0000-0000-0000-00000000aa04', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'fg3_make', 1);
insert into shooting_entries(game_id, player_id, zone, attempts, makes) values ('00000000-0000-0000-0000-00000000aa01', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'paint', 5, 3);
insert into practice_attendance(team_id, game_id, player_id, response, schedule_key) values
 ('aaaaaaaa-0000-0000-0000-000000000000', '00000000-0000-0000-0000-00000000aa01', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'yes', 'k'),
 ('aaaaaaaa-0000-0000-0000-000000000000', '00000000-0000-0000-0000-00000000aa02', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'no', 'k'),
 ('aaaaaaaa-0000-0000-0000-000000000000', '00000000-0000-0000-0000-00000000aa03', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'maybe', 'k');
-- 参加可能日時: 2024-02-29(うるう日)、2026-02-28、2026-03-01(境界)、2027-03-01(当日)、2027-12-31(未来)。更新日時はすべて古くする(更新日時では判定しないことの確認)
insert into player_availability(team_id, player_id, date, hour_mask, updated_at) values
 ('aaaaaaaa-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-0000000000a1', '2024-02-29', 3, '2020-01-01'),
 ('aaaaaaaa-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-0000000000a1', '2026-02-28', 3, '2020-01-01'),
 ('aaaaaaaa-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-0000000000a1', '2026-03-01', 3, '2020-01-01'),
 ('aaaaaaaa-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-0000000000a1', '2027-03-01', 3, '2020-01-01'),
 ('aaaaaaaa-0000-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-0000000000a1', '2027-12-31', 3, '2020-01-01');
SQL

check "基準日: 2027-03-01の1年前 = 2026-03-01" "$($T -c "select app_private.schedule_retention_cutoff('2027-03-01')")" "2026-03-01"
check "基準日(うるう日): 2028-02-29の1年前 = 2027-02-28" "$($T -c "select app_private.schedule_retention_cutoff('2028-02-29')")" "2027-02-28"
check "基準日: 2025-02-28の1年前 = 2024-02-28(2024-02-29はまだ残す)" "$($T -c "select app_private.schedule_retention_cutoff('2025-02-28')")" "2024-02-28"
check "うるう日の参加可能日時(2024-02-29)は 2025-02-28 の実行では残す" "$($T -c "select count(*) from app_private.count_expired_schedule_data('2025-02-28') c where c.availability_rows = 0")" "1"
check "うるう日の参加可能日時(2024-02-29)は 2025-03-01 の実行で削除対象になる" "$($T -c "select availability_rows from app_private.count_expired_schedule_data('2025-03-01')")" "1"
check "日本時間の日付境界: UTC 2027-02-28 15:30 は日本時間 2027-03-01(実行日の既定値と同じ変換)" "$($T -c "select ('2027-02-28 15:30:00+00'::timestamptz at time zone 'Asia/Tokyo')::date")" "2027-03-01"
check "実行日の既定値は日本時間の今日" "$($T -c "select (select cutoff_date from app_private.count_expired_schedule_data()) = ((now() at time zone 'Asia/Tokyo')::date - interval '1 year')::date")" "t"
check "削除前の件数確認(読み取りのみ): 2027-03-01基準で 参加可能日時2件・出欠1件" "$($T -c "select availability_rows || '/' || attendance_rows from app_private.count_expired_schedule_data('2027-03-01')")" "2/1"
check "件数確認では削除しない" "$($T -c "select (select count(*) from player_availability) || '/' || (select count(*) from practice_attendance)")" "5/3"

before_games=$($T -c "select md5(string_agg(g::text, ',' order by g.id)) from games g")
before_stats=$($T -c "select (select md5(string_agg(s::text, ',' order by s.id)) from stat_events s) || (select md5(string_agg(e::text, ',' order by e.id)) from shooting_entries e) || (select md5(string_agg(p::text, ',' order by p.id)) from players p) || (select md5(string_agg(t::text, ',' order by t.id)) from teams t)")

# 一般ユーザーは実行できない
anon=$($T -c "set role anon; select app_private.purge_expired_schedule_data('2027-03-01')" 2>&1 | grep -o "permission denied" | head -1)
check "anonは削除処理を実行できない" "$anon" "permission denied"
authd=$($T -c "set role authenticated; select app_private.purge_expired_schedule_data('2027-03-01')" 2>&1 | grep -o "permission denied" | head -1)
check "authenticatedは削除処理を実行できない" "$authd" "permission denied"
authc=$($T -c "set role authenticated; select * from app_private.count_expired_schedule_data('2027-03-01')" 2>&1 | grep -o "permission denied" | head -1)
check "authenticatedは件数確認も実行できない" "$authc" "permission denied"
runs_read=$($T -c "set role authenticated; select count(*) from public.schedule_retention_runs" 2>&1 | grep -o "permission denied" | head -1)
check "authenticatedは実行記録を読めない" "$runs_read" "permission denied"

r1=$($T -c "select app_private.purge_expired_schedule_data('2027-03-01', 'test')")
check "削除の実行(2027-03-01): 参加可能日時2件・出欠1件を削除" "$(echo "$r1" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], d["availability_deleted"], d["attendance_deleted"], d["cutoff_date"])')" "ok 2 1 2026-03-01"
check "残った参加可能日時は基準日以降(境界の当日・未来を含む)" "$($T -c "select string_agg(date::text, ',' order by date) from player_availability")" "2026-03-01,2027-03-01,2027-12-31"
check "残った出欠は基準日以降の練習予定の分(境界の当日・未来を含む)" "$($T -c "select string_agg(g.game_date::text, ',' order by g.game_date) from practice_attendance pa join games g on g.id = pa.game_id")" "2026-03-01,2028-01-01"
check "練習・試合の記録(開催日・時刻・場所を含む)は変わらない" "$($T -c "select md5(string_agg(g::text, ',' order by g.id)) from games g")" "$before_games"
check "スタッツ・シューティング記録・選手・チームは変わらない" "$($T -c "select (select md5(string_agg(s::text, ',' order by s.id)) from stat_events s) || (select md5(string_agg(e::text, ',' order by e.id)) from shooting_entries e) || (select md5(string_agg(p::text, ',' order by p.id)) from players p) || (select md5(string_agg(t::text, ',' order by t.id)) from teams t)")" "$before_stats"

r2=$($T -c "select app_private.purge_expired_schedule_data('2027-03-01', 'test')")
check "再実行しても追加の削除はない(冪等)" "$(echo "$r2" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], d["availability_deleted"], d["attendance_deleted"])')" "ok 0 0"
check "実行記録に成功2件(削除件数つき)" "$($T -c "select string_agg(availability_deleted || '+' || attendance_deleted, ',' order by ran_at) from schedule_retention_runs where status = 'ok'")" "2+1,0+0"

# 失敗時: 削除を取り消し、失敗の記録だけを残す(テスト用に削除を拒否するトリガーを一時的に付ける)
$P -c "create function public._deny() returns trigger language plpgsql as \$\$ begin raise exception 'テスト用の失敗'; end \$\$; create trigger _deny before delete on player_availability for each row execute function public._deny();"
r3=$($T -c "select app_private.purge_expired_schedule_data('2028-12-31', 'test')")
check "失敗時: status=error を返す" "$(echo "$r3" | python3 -c 'import json,sys; print(json.load(sys.stdin)["status"])')" "error"
check "失敗時: 削除は取り消される(出欠も残る)" "$($T -c "select (select count(*) from player_availability) || '/' || (select count(*) from practice_attendance)")" "3/2"
check "失敗時: 実行記録にエラーコードとメッセージが残る" "$($T -c "select status || ' ' || error_code || ' ' || (error_message like '%テスト用の失敗%') from schedule_retention_runs order by ran_at desc limit 1")" "error P0001 true"
$P -c "drop trigger _deny on player_availability; drop function public._deny();"

[ $fail = 0 ] && echo "RETENTION: すべてPASS" || echo "RETENTION: FAILあり"
