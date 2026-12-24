#!/usr/bin/env bash
# LOCAL-RUN-01: stop the app and the database.
. "$(cd "$(dirname "$0")" && pwd)/common.sh"
pids="$(lsof -ti "tcp:$YC_WEB_PORT" -sTCP:LISTEN 2>/dev/null || true)"; [ -n "$pids" ] && kill $pids || true
pg_running && "$PG_BIN/pg_ctl" -D "$YC_PGDATA" -m fast stop >/dev/null || true
echo "stopped"
