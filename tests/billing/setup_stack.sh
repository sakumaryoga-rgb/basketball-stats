#!/bin/bash
# サーバーAPIの結合テスト用スタック: PostgreSQL(036〜040適用、テスト用データ、entitlement_mode=test) + PostgREST(ポート3901)
#   前提: bash tests/db/cluster.sh start / brew install postgrest
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
WORK=${TMPDIR:-/tmp}/basketball-stats-postgrest
mkdir -p $WORK
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -q -v ON_ERROR_STOP=1"
cd "$REPO"
pkill -f "postgrest $WORK/postgrest.conf" 2>/dev/null
bash tests/db/load_base.sh stack >/dev/null 2>&1
$P -d stack -f supabase/migrations/036_practice_schedule.sql 2>&1 | grep -v NOTICE
$P -d stack -f supabase/migrations/037_paid_features.sql 2>&1 | grep -v NOTICE
$P -d stack -f supabase/migrations/038_schedule_retention.sql 2>&1 | grep -v NOTICE
$P -d stack -f supabase/migrations/039_schedule_share.sql 2>&1 | grep -v NOTICE
$P -d stack -f supabase/migrations/040_practice_sessions.sql 2>&1 | grep -v NOTICE
$P -d stack -f tests/db/seed.sql 2>&1 | grep -v NOTICE
$P -d stack -c "update billing_settings set entitlement_mode = 'test'"
$P -d stack -c "insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000d4') on conflict do nothing"
cat > $WORK/postgrest.conf <<CONF
db-uri = "postgres://authenticator@127.0.0.1:$PGPORT/stack"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "local-test-jwt-secret-0123456789abcdef0123456789"
server-port = 3901
server-host = "127.0.0.1"
CONF
(postgrest $WORK/postgrest.conf > $WORK/postgrest.log 2>&1 &)
for i in $(seq 1 20); do curl -s -o /dev/null http://127.0.0.1:3901/ && break; sleep 0.3; done
curl -s -o /dev/null -w "postgrest %{http_code}\n" http://127.0.0.1:3901/
