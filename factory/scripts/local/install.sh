#!/usr/bin/env bash
# LOCAL-RUN-01 one-time install. Run from inside the copied factory/ folder: bash scripts/local/install.sh
# Creates the database cluster, a private config with random secrets, the owner account and a production build.
# Safe to run again: existing data, config and the owner account are kept.
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/common.sh"
src="$(cd "$here/../.." && pwd)"
if [ "$src" != "$YC_APP" ]; then
  mkdir -p "$YC_APP"
  (cd "$src" && tar --exclude node_modules --exclude .next --exclude coverage -cf - .) | (cd "$YC_APP" && tar -xf -)
fi
umask 077
if [ ! -f "$YC_CONFIG" ]; then
  rnd() { node -e "process.stdout.write(require('crypto').randomBytes($1).toString('base64url'))"; }
  db_pw="$(rnd 24)"
  cat > "$YC_CONFIG" <<CFG
YC_LOCAL_MODE=1
NEXT_PUBLIC_YC_LOCAL_MODE=1
DATABASE_URL=postgresql://yc_owner:${db_pw}@127.0.0.1:${YC_PG_PORT}/yuval
YC_DB_PASSWORD=${db_pw}
BETTER_AUTH_SECRET=$(rnd 32)
BETTER_AUTH_URL=http://127.0.0.1:${YC_WEB_PORT}
LOCAL_OWNER_EMAIL=${LOCAL_OWNER_EMAIL:-owner@yuval.local}
LOCAL_OWNER_NAME=${LOCAL_OWNER_NAME:-דניאל}
LOCAL_OWNER_PASSWORD=$(rnd 32)
CRON_SECRET=$(rnd 32)
INTAKE_HMAC_SECRET=$(rnd 32)
AI_DISABLED=1
CFG
  chmod 600 "$YC_CONFIG"
  set -a; . "$YC_CONFIG"; set +a
fi
if [ ! -f "$YC_PGDATA/PG_VERSION" ]; then
  pwfile="$(mktemp)"; printf '%s' "$YC_DB_PASSWORD" > "$pwfile"
  "$PG_BIN/initdb" -D "$YC_PGDATA" -U yc_owner --pwfile="$pwfile" -A scram-sha-256 -E UTF8 --locale=C >/dev/null
  rm -f "$pwfile"
fi
start_pg
PGPASSWORD="$YC_DB_PASSWORD" "$PG_BIN/psql" -h 127.0.0.1 -p "$YC_PG_PORT" -U yc_owner -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='yuval'" | grep -q 1 \
  || PGPASSWORD="$YC_DB_PASSWORD" "$PG_BIN/createdb" -h 127.0.0.1 -p "$YC_PG_PORT" -U yc_owner yuval
cd "$YC_APP"
command -v pnpm >/dev/null 2>&1 || corepack enable >/dev/null 2>&1 || npm i -g pnpm@10.28.0 >/dev/null
pnpm install --frozen-lockfile
pnpm --filter @yc/db generate
pnpm --filter @yc/db setup:local
(cd apps/web && rm -rf .next && pnpm exec next build)
echo "[install] done. Start with: bash $YC_APP/scripts/local/start.sh"
