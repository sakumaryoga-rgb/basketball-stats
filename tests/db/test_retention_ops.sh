#!/bin/bash
# 自動削除(保存期間)の運用SQL一式(supabase/ops/retention/R01〜R11)の検証。ローカルのPostgreSQLで実行する(本番には接続しない)。
#   前提: bash tests/db/cluster.sh start
#   本番と同じく Migration 036〜045 だけを適用した DB で、確認SQLの期待値・dry_run が何も変更しないこと・dry_run の件数と実際の削除の一致・
#   削除対象外(チーム・選手・試合・大会・練習予定・スタッツ等)が変わらないこと・ジョブの有効化/確認/停止/実行履歴のSQLを確かめる。
#   pg_cron はローカルに無いため、cron.job・cron.schedule・cron.unschedule の同じ形の代用(スタブ)で、有効化・停止のSQLの動作を確かめる。
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
DB=retention_ops_test
export PGTZ=Asia/Tokyo
cd "$REPO"
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -tA -v ON_ERROR_STOP=1"
R=supabase/ops/retention
bash tests/db/load_base.sh $DB >/dev/null 2>&1
for f in 036_practice_schedule 037_paid_features 038_schedule_retention 039_schedule_share 040_practice_sessions \
         041_tournament_schedule_attendance 042_pro_unlock_requests 043_attendance_notes 044_log_tables_least_privilege 045_log_insert_masking; do
  $P -f supabase/migrations/$f.sql 2>&1 | grep -v NOTICE
done
fail=0; total=0
check() { total=$((total+1)); if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | 期待: $3 | 結果: $2"; fail=$((fail+1)); fi; }
col() { $T -c "select $2 from ($(sed -e '/^--/d' -e 's/;[[:space:]]*$//' "$1")) x"; }

A=aaaaaaaa-0000-0000-0000-000000000000; UA=00000000-0000-0000-0000-0000000000a1
PA=aaaaaaaa-0000-0000-0000-0000000000a1; PB=aaaaaaaa-0000-0000-0000-0000000000a2
GOLD=00000000-0000-0000-0000-00000000aa01; GNEW=00000000-0000-0000-0000-00000000aa02; GPOLD=00000000-0000-0000-0000-00000000aa03
TOLD=aaaaaaaa-1111-0000-0000-000000000001; TNEW=aaaaaaaa-1111-0000-0000-000000000002
SOLD=aaaaaaaa-5555-0000-0000-000000000001; SNEW=aaaaaaaa-5555-0000-0000-000000000002
$P <<SQL
-- 期限切れの予定への回答は検証のトリガーで拒否されるため、「予定が未来だった時に入力され、その後1年が経過した」状態を、トリガーを止めて再現する
set session_replication_role = replica;
insert into teams(id, name) values ('$A', 'TEAM A');
insert into auth.users(id) values ('$UA');
insert into team_members(team_id, user_id) values ('$A', '$UA');
insert into players(id, team_id, name, number) values ('$PA', '$A', '佐藤', 1), ('$PB', '$A', '田中', 2);
insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('$A', 'schedule', 'developer', 'test');
insert into tournaments(id, team_id, name, game_date) values ('$TOLD', '$A', '古い大会', current_date - 400), ('$TNEW', '$A', '次の大会', current_date + 10);
insert into games(id, team_id, game_type, tournament_id, game_date, status) values
  ('$GOLD', '$A', 'official', '$TOLD', current_date - 400, 'final'),
  ('$GNEW', '$A', 'official', '$TNEW', current_date + 10, 'scheduled'),
  ('$GPOLD', '$A', 'practice', null, current_date - 500, 'final');
insert into stat_events(game_id, player_id, stat_key, quarter) values ('$GOLD', '$PA', 'fg2_make', 1), ('$GPOLD', '$PB', 'fg3_make', 2);
insert into shooting_entries(game_id, player_id, zone, attempts, makes) values ('$GPOLD', '$PA', 'paint', 5, 3);
insert into practice_sessions(id, team_id, session_date, location) values ('$SOLD', '$A', current_date - 380, '旧体育館'), ('$SNEW', '$A', current_date + 3, '体育館');
insert into practice_attendance(team_id, game_id, player_id, response, schedule_key) values ('$A', '$GPOLD', '$PA', 'yes', 'k');
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key, note)
  select '$A', 'practice', '$SOLD', '$PA', 'yes', app_private.practice_session_key(s), '遅れます' from practice_sessions s where s.id = '$SOLD';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'practice', '$SNEW', '$PA', 'no', app_private.practice_session_key(s) from practice_sessions s where s.id = '$SNEW';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'official', '$GOLD', '$PB', 'maybe', app_private.schedule_key_of(g) from games g where g.id = '$GOLD';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key, note)
  select '$A', 'tournament', '$TOLD', '$PB', 'yes', app_private.tournament_key(t), '午後から' from tournaments t where t.id = '$TOLD';
insert into event_attendance(team_id, event_kind, event_id, player_id, response, schedule_key)
  select '$A', 'tournament', '$TNEW', '$PA', 'yes', app_private.tournament_key(t) from tournaments t where t.id = '$TNEW';
insert into player_availability(team_id, player_id, date, hour_mask) values
  ('$A', '$PA', current_date - 370, 3), ('$A', '$PB', current_date - 366, 1), ('$A', '$PA', current_date + 2, 7);
set session_replication_role = origin;
SQL
# 共有リンク: 3件発行し、有効期限切れ(40日前)・無効化(35日前)・有効 にする
for i in 1 2 3; do $T -c "set role authenticated; set request.jwt.claims = '{\"sub\":\"$UA\"}'; select 1 from create_schedule_share('$A', array['attendance'], current_date, current_date + 6, null, 'リンク$i', null)" >/dev/null; done
$P <<SQL | grep -v '^$'
-- 1件目: 対象期間を48日前までにして有効期限切れ(期限 = 終了日 + 8日 = 40日前)、2件目: 35日前に無効化、3件目: 有効のまま
with s as (select id, row_number() over (order by created_at, id) n from schedule_shares)
update schedule_shares x set created_at = now() - interval '70 days', start_date = current_date - 54, end_date = current_date - 48, deadline = null,
       expires_at = ((current_date - 48 + 8)::timestamp at time zone 'Asia/Tokyo')
  from s where s.id = x.id and s.n = 1;
with s as (select id, row_number() over (order by created_at, id) n from schedule_shares)
update schedule_shares x set revoked_at = now() - interval '35 days' from s where s.id = x.id and s.n = 2;
SQL
check '前提: 共有リンク3件' "$($T -c "select count(*) from schedule_shares")" '3'

# R01: 適用状態
check 'R01: 036〜045 がすべて適用済み・046 は未適用' "$($T -f $R/R01_applied_status_final.sql)" 't|t|t|t|t|t|t|t|t|t|f'
# 041 の適用後確認・043 の保存期間確認(既存のSQLの原本)
check '041 適用後確認SQL(041_postcheck.sql): 大会の時刻の列2つ・出欠の種類の制約・外部キー' "$(col supabase/checks/041_postcheck.sql "tournament_time_columns || '|' || kind_constraint_ok || '|' || tournament_fk_cascade")" '2|true|true'
check '041 保存期間確認SQL: 大会の出欠も対象・削除は予定のデータだけ・ジョブなし' "$(col supabase/checks/041_retention_check.sql "count_includes_tournament || '|' || purge_includes_tournament || '|' || purge_deletes_only_schedule_data || '|' || coalesce(retention_job_count::text, 'null')")" 'true|true|true|null'
check '043 保存期間確認SQL: 出欠の行ごと削除(メモも削除)・043 で削除処理を変えていない・期限切れのメモ2件' "$(col supabase/checks/043_retention_check.sql "purge_deletes_event_attendance_rows || '|' || purge_unchanged_by_043 || '|' || expired_notes")" 'true|true|2'
# R04: 関数・権限・cron
check 'R04: 削除関数の定義(md5)が 041 のまま' "$(col $R/R04_function_privilege_cron_status.sql "purge_src_md5 || '|' || count_src_md5 || '|' || cutoff_src_md5")" 'c41ff7b1db1168b982ab1d99f031000b|4592af2d13dbb07633692ddd716acde9|629f9636d44579061ff9ebc1cdb94a02'
check 'R04: SECURITY DEFINER・search_path 固定・アプリ(PUBLIC・anon・authenticated・service_role)から実行できない・実行記録は読めない' "$(col $R/R04_function_privilege_cron_status.sql "purge_definer || '|' || purge_search_path_empty || '|' || purge_exec_public || '|' || purge_exec_anon || '|' || purge_exec_authenticated || '|' || purge_exec_service_role || '|' || runs_select_anon || '|' || runs_select_authenticated")" 'true|true|false|false|false|false|false|false'
check 'R04: pg_cron が無くてもエラーにならない(ジョブ数 null)' "$(col $R/R04_function_privilege_cron_status.sql "cron_installed || '|' || coalesce(retention_job_count::text, 'null')")" 'false|null'
# R05・R06: 件数
R05=$(col $R/R05_expired_counts_readonly.sql "expired_availability || '|' || expired_attendance || '|' || expired_shares")
check 'R05: 削除対象 参加できる日時2件・出欠4件(練習1・公式戦1・大会1・旧練習1)・共有リンク2件' "$R05" '2|4|2'
R06=$(col $R/R06_dry_run.sql "availability_rows || '|' || (legacy_attendance_rows + event_attendance_rows) || '|' || shares_rows")
check 'R06 dry_run: 件数が R05 と一致する' "$R06" "$R05"
check 'R06 dry_run: 内訳(旧出欠1・出欠3・メモ2)と、削除しない予定・試合・大会の数' "$(col $R/R06_dry_run.sql "legacy_attendance_rows || '|' || event_attendance_rows || '|' || notes_in_targets || '|' || protected_practice_sessions || '|' || protected_games || '|' || protected_tournaments || '|' || purge_targets_only_schedule_tables")" '1|3|2|1|2|1|true'
# R07: dry_run の前後で何も変わらない
BEFORE=$($T -f $R/R07_integrity_snapshot.sql)
$T -f $R/R06_dry_run.sql >/dev/null; $T -f $R/R05_expired_counts_readonly.sql >/dev/null
AFTER=$($T -f $R/R07_integrity_snapshot.sql)
check 'R07: dry_run(R05・R06)の前後でデータ・実行記録が完全に一致する(削除しない・記録も残さない)' "$AFTER" "$BEFORE"
check 'R07: 実行記録は0件のまま' "$(col $R/R07_integrity_snapshot.sql retention_runs)" '0'

# (ローカルだけ)実際の削除を1回実行し、dry_run の件数と一致すること・削除対象外が変わらないことを確かめる
RES=$($T -c "select (r->>'availability_deleted') || '|' || (r->>'attendance_deleted') || '|' || (r->>'shares_deleted') from app_private.purge_expired_schedule_data() r")
check '(ローカル)削除の件数は dry_run と一致する' "$RES" "$R06"
POST=$($T -f $R/R07_integrity_snapshot.sql)
check '(ローカル)削除対象外(チーム・メンバー・選手・試合・大会・練習予定・スタッツ・シュート・出場・失点・無料開放)は変わらない' "$(echo "$POST" | cut -d'|' -f1-11)" "$(echo "$BEFORE" | cut -d'|' -f1-11)"
check '(ローカル)削除対象の4テーブルは削除件数の分だけ減り、実行記録が1件' "$(echo "$POST" | cut -d'|' -f12-16)" '1|2|0|1|1'
check '(ローカル)将来の予定の出欠・参加できる日時・有効な共有リンクは残る' "$($T -c "select (select count(*) from event_attendance where tournament_id = '$TNEW' or session_id = '$SNEW') || '|' || (select count(*) from player_availability where date > current_date) || '|' || (select count(*) from schedule_shares)")" '2|1|1'
check '(ローカル)削除後の R05 はすべて0' "$(col $R/R05_expired_counts_readonly.sql "expired_availability || '|' || expired_attendance || '|' || expired_shares")" '0|0|0'

# R08a: 登録直前の確認(施行前に初回の実行が起きないこと・cron のタイムゾーン)
G=$(col $R/R08a_pre_enable_guard.sql "after_effective || '|' || cron_timezone_ok || '|' || job_already_registered || '|' || first_run_after_effective")
EXP_AFTER=$($T -c "select (now() >= timestamptz '2026-12-09 00:00+09')::text")
check 'R08a: 施行日時との比較(現在時刻どおり)・cron のタイムゾーン既定(GMT)・未登録・初回の実行は施行日時より後' "$G" "$EXP_AFTER|true|false|true"
check 'R08a: 初回の実行日時は、登録後の最初の 03:30(日本時間。24時間以内)' "$(col $R/R08a_pre_enable_guard.sql "(first_run_jst like '% 03:30') || '|' || (to_timestamp(first_run_jst, 'YYYY-MM-DD HH24:MI') at time zone 'Asia/Tokyo' > now() - interval '1 minute') || '|' || (to_timestamp(first_run_jst, 'YYYY-MM-DD HH24:MI') at time zone 'Asia/Tokyo' <= now() + interval '24 hours')" | tr -d ' ')" 'true|true|true'
check 'R08a: cron のタイムゾーンが日本時間に変えられている場合は false(登録しない)' "$(PGOPTIONS='-c cron.timezone=Asia/Tokyo' col $R/R08a_pre_enable_guard.sql "cron_timezone_ok::text")" 'false'

# ジョブの有効化・確認・停止・実行履歴(pg_cron の代用)
$P <<'SQL'
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
create table cron.job_run_details (jobid bigint, start_time timestamptz, status text, return_message text);
create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as $$
  insert into cron.job(jobname, schedule, command) values (p_name, p_schedule, p_command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create function cron.unschedule(p_jobid bigint) returns boolean language sql as $$ delete from cron.job where jobid = p_jobid returning true $$;
SQL
check 'R04: 有効化前のジョブ数 0' "$(col $R/R04_function_privilege_cron_status.sql "retention_job_count")" '0'
ENABLE=$(sed '/create extension/d' supabase/ops/038_enable_retention_job.sql)   # ローカルに pg_cron の拡張は無いため、拡張の作成の行だけ除く
echo "$ENABLE" | $P >/dev/null
echo "$ENABLE" | $P >/dev/null
check 'R08 有効化(2回実行)→ R09: ジョブ1件・有効・毎日 18:30 UTC(03:30 JST)・削除関数を実行' "$(col $R/R09_post_enable_check.sql "job_count || '|' || job_active || '|' || job_schedule || '|' || job_command || '|' || purge_exec_anon || '|' || purge_exec_authenticated")" '1|true|30 18 * * *|select app_private.purge_expired_schedule_data()|false|false'
$P -c "insert into cron.job_run_details select jobid, now(), 'succeeded', '1 row' from cron.job where jobname = 'purge-expired-schedule-data'"
check 'R08a: 登録後は job_already_registered = true(二重登録の確認)' "$(col $R/R08a_pre_enable_guard.sql "job_already_registered::text")" 'true'
check 'R09: 実行後の状態(最後の実行記録 ok・cron succeeded)' "$(col $R/R09_post_enable_check.sql "last_run_status || '|' || last_cron_status")" 'ok|succeeded'
check 'R11 実行履歴(038_retention_status.sql)がエラーなく実行できる' "$($T -f supabase/ops/038_retention_status.sql 2>&1 | grep -c ERROR)" '0'
check 'R11 状況確認(040_retention_status.sql)' "$($T -f supabase/ops/040_retention_status.sql | cut -d'|' -f2-3,6)" '1|succeeded|ok'
check 'R10 停止(038_disable_retention_job.sql)→ ジョブ0件' "$($T -f supabase/ops/038_disable_retention_job.sql | tail -1)" '0'
check 'R10 停止後: 関数・実行記録は残る' "$($T -c "select (to_regprocedure('app_private.purge_expired_schedule_data(date, text)') is not null) || '|' || (select count(*) from schedule_retention_runs)")" 'true|1'

echo "TOTAL $total / FAIL $fail"
[ $fail = 0 ]
