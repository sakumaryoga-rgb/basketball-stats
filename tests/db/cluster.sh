#!/bin/bash
# ローカル検証用のPostgreSQLクラスタを起動/停止する(TCPのみ・ポート $PGPORT、既定 55432)。
#   bash tests/db/cluster.sh start | stop
set -e
PGPORT=${PGPORT:-55432}
DATA=${PG_TEST_DATA:-${TMPDIR:-/tmp}/basketball-stats-pg}
case "$1" in
  start)
    if [ ! -d "$DATA" ]; then initdb -D "$DATA" -U postgres --auth=trust >/dev/null; fi
    pg_ctl -D "$DATA" -o "-p $PGPORT -k ''" -l "$DATA/log.txt" start >/dev/null
    for i in $(seq 1 20); do psql -h 127.0.0.1 -p $PGPORT -U postgres -tAc 'select 1' >/dev/null 2>&1 && break; sleep 0.3; done
    echo "postgres started on $PGPORT ($DATA)" ;;
  stop) pg_ctl -D "$DATA" stop -m fast >/dev/null && echo stopped ;;
  *) echo "usage: $0 start|stop"; exit 1 ;;
esac
