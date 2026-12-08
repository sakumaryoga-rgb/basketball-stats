#!/bin/bash
# migration 036 → 037 の段階ごとのアクセス制御(RLS・権限・期限・集計)を、Supabase相当の権限で検証し、
# 037 → 036 のロールバック後にスキーマが適用前と一致することを確認する。
#   前提: bash tests/db/cluster.sh start
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
WORK=$(mktemp -d)
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -q -v ON_ERROR_STOP=1"
Q="psql -h 127.0.0.1 -p $PGPORT -U postgres -q"
D="pg_dump -h 127.0.0.1 -p $PGPORT -U postgres -s --no-owner"
cd "$REPO"
bash tests/db/load_base.sh app >/dev/null 2>&1
$D app > $WORK/schema_before.sql
apply() { $P -d app -f "$1" 2>&1 | grep -v NOTICE; }
run() { python3 tests/db/gen_billing_tests.py $1 > $WORK/p_$1.sql; $Q -d app -f $WORK/p_$1.sql 2>&1 | grep -v NOTICE; }
apply supabase/migrations/036_practice_schedule.sql
$P -d app -f tests/db/seed.sql
$P -d app -c "create table results(phase text, label text, expected text, actual text); grant insert on results to anon, authenticated, service_role;"
run 036
apply supabase/migrations/037_paid_features.sql && echo "037 applied"
run 037_nogrant
$P -d app -c "insert into team_feature_grants(team_id, feature_key, grant_type, reason) values ('aaaaaaaa-0000-0000-0000-000000000000','schedule','developer','開発者チーム(テスト)')"
run granted
run attributes
python3 tests/db/gen_schedule_rls_tests.py \
  | sed 's/create temp table if not exists results(label text, expected text, actual text);//; s/grant insert on results to anon, authenticated;//; s/insert into results values (\$l\$/insert into results values ($p$036-48$p$, $l$/' \
  | grep -v "^select case\|^select 'TOTAL" | python3 tests/db/adjust_schedule_tests.py > $WORK/p_48.sql
$Q -d app -f $WORK/p_48.sql 2>&1 | grep -v NOTICE
run patterns
$Q -d app -tA -c "select case when actual like expected || '%' then 'PASS' else 'FAIL' end || ' | ' || phase || ' | ' || label || ' | 期待: ' || expected || ' | 結果: ' || actual from results" > $WORK/results.txt
grep FAIL $WORK/results.txt
$Q -d app -tA -c "select 'TOTAL ' || count(*) || ' / FAIL ' || count(*) filter (where actual not like expected || '%') from results"
apply supabase/rollbacks/037_paid_features_rollback.sql && echo "037 rolled back"
$Q -d app -tA -c "select 'after 037 rollback: team_has_feature(A)=' || app_private.team_has_feature('aaaaaaaa-0000-0000-0000-000000000000','schedule') || ', schedule rows kept=' || (select count(*) from player_availability)"
apply supabase/rollbacks/036_practice_schedule_rollback.sql && echo "036 rolled back"
$P -d app -c "drop table results; drop schema rls_test cascade" 2>/dev/null
$D app > $WORK/schema_after.sql
diff <(grep -v -e '^--' -e '^\\' $WORK/schema_before.sql | grep -v '^$') <(grep -v -e '^--' -e '^\\' $WORK/schema_after.sql | grep -v '^$') > /dev/null \
  && echo "SCHEMA: 適用前とロールバック後で差分なし" || echo "SCHEMA: 差分あり ($WORK)"
echo "results: $WORK/results.txt"
