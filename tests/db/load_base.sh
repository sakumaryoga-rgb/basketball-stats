#!/bin/bash
# Supabase相当の権限構成 + 既存スキーマ(schema.sql + 035までのmigration)をデータベース $1 に作る。
# 036以降(検証対象)は適用しない。
REPO=$(cd "$(dirname "$0")/../.." && pwd)
DB=${1:-app}
PGPORT=${PGPORT:-55432}
P="psql -h 127.0.0.1 -p $PGPORT -U postgres -v ON_ERROR_STOP=0 -q"
# DB_CREATE_OPTS: 任意(例: "template template0 locale 'C'")。未指定なら従来どおり
$P -c "drop database if exists $DB" -c "create database $DB ${DB_CREATE_OPTS:-}" >/dev/null
$P -d $DB -f "$REPO/tests/db/supabase_base.sql" 2>&1 | grep ERROR
cd "$REPO"
# schema.sqlは最新の全体像のため、既存オブジェクトの再作成エラーは想定内(表示しない)
$P -d $DB -f supabase/schema.sql >/dev/null 2>&1
for f in supabase/migrations/0[0-9][0-9]_*.sql; do
  n=$(basename "$f" | cut -c1-3)
  [ "$((10#$n))" -ge 36 ] && continue
  # 本番DBには032(admin_distinct_user_count_range・admin_distinct_team_count_range・admin_daily_games_by_type)が適用されていない
  [ "${BASE_VARIANT:-prod}" = "prod" ] && [ "$n" = "032" ] && continue
  $P -d $DB -f "$f" >/dev/null 2>&1
done
# BASE_VARIANT=prod(既定): 本番DBと同じく、032を適用していない状態(2026-12-05に本番で確認。032の3関数はどれも無い)
# BASE_VARIANT=full: 032〜035をすべてそのまま適用した状態
$P -d $DB -tA -c "select 'base tables: ' || count(*) from pg_tables where schemaname='public'"
