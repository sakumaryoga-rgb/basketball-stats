#!/bin/bash
# migration 036・037・038の連続適用と、038 → 037 → 036の順のロールバックを、本番相当の既存データ入りで検証する。
#   BASE_VARIANT=prod(本番と同じく032が未適用)/ full(032〜035をそのまま適用)の両方で実行する。
#   確認すること:
#   ・事前確認・本体・事後確認のSQLがエラーなく実行できる
#   ・既存データ(036適用前からあるテーブルの全行・auth.users)が、適用後もロールバック後も変わらない
#   ・管理ダッシュボードの集計関数がすべて実行でき、予定だけの練習が036適用中だけ集計から外れる
#   ・admin_daily_games_by_typeの有無・定義が変わらない
#   ・ロールバック後のスキーマ(テーブル・列・関数・RLS・権限・制約・トリガー・publication)が適用前と一致する
#   前提: bash tests/db/cluster.sh start
REPO=$(cd "$(dirname "$0")/../.." && pwd)
PGPORT=${PGPORT:-55432}
cd "$REPO"
fail=0
for VARIANT in prod full; do
  WORK=$(mktemp -d)
  DB=roundtrip_$VARIANT
  P="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -q -v ON_ERROR_STOP=1"
  T="psql -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -tA -v ON_ERROR_STOP=1"
  BASE_VARIANT=$VARIANT bash tests/db/load_base.sh $DB >/dev/null 2>&1
  $P -f tests/db/seed_base.sql >/dev/null

  # 既存データの指紋(036適用前の列だけで計算する)と、管理用集計関数の呼び出しを、適用前の状態から生成しておく
  $T > $WORK/fingerprint.sql <<'SQL'
select format('select %L || '' '' || count(*) || '' '' || md5(coalesce(string_agg(r, '','' order by r), '''')) from (select row(%s)::text as r from %I.%I) s;',
              table_schema || '.' || table_name, string_agg(quote_ident(column_name), ', ' order by ordinal_position), table_schema, table_name)
  from information_schema.columns
 where (table_schema = 'public' and table_name in (select tablename from pg_tables where schemaname = 'public'))
    or (table_schema = 'auth' and table_name = 'users')
 group by table_schema, table_name order by table_schema, table_name;
SQL
  $T > $WORK/admin_calls.sql <<'SQL'
select format('select %L || '' ok rows='' || count(*) from public.%I(%s);', p.proname, p.proname,
              coalesce((select string_agg(case t::regtype::text
                                            when 'timestamp with time zone' then case when i = 1 then 'now() - interval ''1 year''' else 'now()' end
                                            when 'text' then '''month''' when 'integer' then '30' when 'boolean' then 'false' when 'uuid' then 'null::uuid'
                                            else 'null::' || t::regtype::text end, ', ' order by i)
                          from unnest(p.proargtypes::oid[]) with ordinality as a(t, i)), ''))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname like 'admin\_%' and p.prokind = 'f'
 order by p.proname;
SQL
  admin_fn() { $T -c "select coalesce((select md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_daily_games_by_type'), 'なし')"; }
  excluded() { $T -c "select coalesce(sum(count), 0) from public.admin_games_series(now() - interval '5 years', 'quarter') where game_type in ('practice', 'shooting')"; }
  calls() { $T -c "set role service_role" -f $WORK/admin_calls.sql 2>&1; }

  $T -f $WORK/fingerprint.sql > $WORK/data_before.txt
  pg_dump -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -s --no-owner | grep -v -e '^--' -e '^\\' -e '^$' > $WORK/schema_before.sql
  fn_before=$(admin_fn); pc_before=$(excluded); calls > $WORK/calls_before.txt

  $P -f supabase/checks/036_precheck.sql > $WORK/036_pre.txt 2>&1 || { echo "[$VARIANT] FAIL 036事前確認"; fail=1; }
  $P -f supabase/migrations/036_practice_schedule.sql 2>&1 | grep -v NOTICE
  $P -f supabase/checks/036_postcheck.sql > $WORK/036_post.txt 2>&1 || { echo "[$VARIANT] FAIL 036事後確認"; fail=1; }
  $P -f supabase/checks/037_precheck.sql > $WORK/037_pre.txt 2>&1 || { echo "[$VARIANT] FAIL 037事前確認"; fail=1; }
  $P -f supabase/migrations/037_paid_features.sql 2>&1 | grep -v NOTICE
  $P -f supabase/checks/037_postcheck.sql > $WORK/037_post.txt 2>&1 || { echo "[$VARIANT] FAIL 037事後確認"; fail=1; }
  $P -f supabase/checks/038_precheck.sql > $WORK/038_pre.txt 2>&1 || { echo "[$VARIANT] FAIL 038事前確認"; fail=1; }
  $P -f supabase/migrations/038_schedule_retention.sql 2>&1 | grep -v NOTICE
  $P -f supabase/checks/038_postcheck.sql > $WORK/038_post.txt 2>&1 || { echo "[$VARIANT] FAIL 038事後確認"; fail=1; }
  $T -f $WORK/fingerprint.sql > $WORK/data_applied.txt
  fn_applied=$(admin_fn); pc_applied=$(excluded); calls > $WORK/calls_applied.txt
  prev_applied=$($T -c "select (m->>'mauPrev') is not null and (m->>'activeTeams30dPrev') is not null from public.admin_usage_metrics(true, now() - interval '1 day', now() - interval '7 days', now() - interval '30 days', now() - interval '60 days', date_trunc('month', now()), date_trunc('month', now()) - interval '1 month', date_trunc('month', now())) as m")
  range_fns=$($T -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('admin_distinct_user_count_range', 'admin_distinct_team_count_range', 'admin_daily_games_by_type')")

  $P -f supabase/rollbacks/038_schedule_retention_rollback.sql 2>&1 | grep -v NOTICE
  $P -f supabase/rollbacks/037_paid_features_rollback.sql 2>&1 | grep -v NOTICE
  $P -f supabase/rollbacks/036_practice_schedule_rollback.sql 2>&1 | grep -v NOTICE
  $T -f $WORK/fingerprint.sql > $WORK/data_after.txt
  pg_dump -h 127.0.0.1 -p $PGPORT -U postgres -d $DB -s --no-owner | grep -v -e '^--' -e '^\\' -e '^$' > $WORK/schema_after.sql
  fn_after=$(admin_fn); pc_after=$(excluded); calls > $WORK/calls_after.txt

  check() { if [ "$2" = "1" ]; then echo "PASS | [$VARIANT] $1"; else echo "FAIL | [$VARIANT] $1 $3"; fail=1; fi; }
  check "事前確認・本体・事後確認のSQLがエラーなく実行できる(036・037・038)" $([ -s $WORK/036_post.txt ] && [ -s $WORK/037_post.txt ] && [ -s $WORK/038_post.txt ] && ! grep -q ERROR $WORK/03*_*.txt && echo 1)
  check "036事前確認: 名前の衝突なし(すべてnull/false)・前提オブジェクトがすべて存在(すべてtrue)" $([ "$(grep -A2 '^ availability_table' $WORK/036_pre.txt | tail -1 | tr -d ' |')" = "fff" ] && [ "$(grep -A2 '^ is_team_member' $WORK/036_pre.txt | tail -1 | tr -d ' |')" = "ttttt" ] && echo 1)
  check "既存データ: 適用後も変わらない($(wc -l < $WORK/data_before.txt | tr -d ' ')テーブル)" $(diff -q $WORK/data_before.txt $WORK/data_applied.txt >/dev/null && echo 1) "($WORK)"
  check "既存データ: ロールバック後も変わらない" $(diff -q $WORK/data_before.txt $WORK/data_after.txt >/dev/null && echo 1) "($WORK)"
  check "管理用集計関数: 適用前・適用後・ロールバック後のすべてで実行できる($(wc -l < $WORK/calls_after.txt | tr -d ' ')関数)" $(! grep -q -i "error" $WORK/calls_before.txt $WORK/calls_applied.txt $WORK/calls_after.txt && echo 1) "($WORK)"
  check "予定だけの練習・シューティングは036適用中だけ集計から外れる(練習+シューティング: 適用前$pc_before → 適用中$pc_applied → ロールバック後$pc_after)" $([ "$pc_before" = "4" ] && [ "$pc_applied" = "2" ] && [ "$pc_after" = "4" ] && echo 1)
  check "admin_daily_games_by_typeの有無・定義が変わらない(適用前: ${fn_before:0:8} / 適用中: ${fn_applied:0:8} / ロールバック後: ${fn_after:0:8})" $([ "$fn_before" = "$fn_applied" ] && [ "$fn_before" = "$fn_after" ] && echo 1)
  check "管理ダッシュボードの前月比・前30日比(MAU・アクティブチーム数)は、037の集計関数で032の関数なしでも算出できる(032の3関数: $range_fns 個)" $([ "$prev_applied" = "t" ] && echo 1)
  check "スキーマ(テーブル・列・関数・RLS・権限・制約・トリガー・publication)がロールバック後に適用前と一致" $(diff -q $WORK/schema_before.sql $WORK/schema_after.sql >/dev/null && echo 1) "($WORK)"
  echo "    構造の内訳(適用前 → ロールバック後): テーブル $(grep -c '^CREATE TABLE' $WORK/schema_before.sql) → $(grep -c '^CREATE TABLE' $WORK/schema_after.sql)、関数 $(grep -c '^CREATE FUNCTION' $WORK/schema_before.sql) → $(grep -c '^CREATE FUNCTION' $WORK/schema_after.sql)、RLSポリシー $(grep -c '^CREATE POLICY' $WORK/schema_before.sql) → $(grep -c '^CREATE POLICY' $WORK/schema_after.sql)、権限 $(grep -c '^GRANT\|^REVOKE' $WORK/schema_before.sql) → $(grep -c '^GRANT\|^REVOKE' $WORK/schema_after.sql)、制約 $(grep -c 'ADD CONSTRAINT' $WORK/schema_before.sql) → $(grep -c 'ADD CONSTRAINT' $WORK/schema_after.sql)、トリガー $(grep -c '^CREATE TRIGGER' $WORK/schema_before.sql) → $(grep -c '^CREATE TRIGGER' $WORK/schema_after.sql)、RLS有効化 $(grep -c 'ENABLE ROW LEVEL SECURITY' $WORK/schema_before.sql) → $(grep -c 'ENABLE ROW LEVEL SECURITY' $WORK/schema_after.sql)"
  echo "    作業ファイル: $WORK"
done
[ $fail = 0 ] && echo "ROUNDTRIP: すべてPASS" || echo "ROUNDTRIP: FAILあり"
