#!/usr/bin/env bash
# Local Postgres 16 cluster for development and tests (synthetic data only).
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)/.pgdata"
BIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
PORT="${PGPORT_LOCAL:-5433}"
# initdb refuses to run as root; use the postgres OS user in that case.
AS=""
if [ "$(id -u)" = "0" ]; then AS="runuser -u postgres --"; mkdir -p "$DIR"; chown postgres "$DIR"; fi
case "${1:-start}" in
  start)
    if [ ! -f "$DIR/PG_VERSION" ]; then
      $AS "$BIN/initdb" -D "$DIR" -U postgres --auth=trust >/dev/null
    fi
    if ! $AS "$BIN/pg_ctl" -D "$DIR" status >/dev/null 2>&1; then
      $AS "$BIN/pg_ctl" -D "$DIR" -o "-p $PORT -k /tmp" -l "$DIR/log" start >/dev/null
    fi
    psql -h localhost -p "$PORT" -U postgres -tc "SELECT 1 FROM pg_roles WHERE rolname='yc'" | grep -q 1 || \
      psql -h localhost -p "$PORT" -U postgres -c "CREATE ROLE yc LOGIN PASSWORD 'yc' CREATEDB" >/dev/null
    psql -h localhost -p "$PORT" -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='yc'" | grep -q 1 || \
      psql -h localhost -p "$PORT" -U postgres -c "CREATE DATABASE yc OWNER yc" >/dev/null
    # LOCAL-06: group roles yc_web / yc_integration and their local synthetic login users.
    psql -h localhost -p "$PORT" -U postgres -q -f "$(dirname "$0")/../packages/db/sql/roles-cluster.sql" >/dev/null
    echo "postgres ready on $PORT" ;;
  stop) $AS "$BIN/pg_ctl" -D "$DIR" stop ;;
esac
