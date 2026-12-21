#!/usr/bin/env bash
# LOCAL-23: local encrypted backup and restore drill. Synthetic data only, local disposable databases only.
# Steps: seed a source DB -> encrypted dump (age) -> restore into a temporary DB -> compare row counts, row signatures,
# migration history and role grants -> roll back to an earlier backup -> restore again (no duplicates).
# No availability promise: this proves the procedure, not a recovery time.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PGPORT_LOCAL:-5433}"
SRC=yc_drill_test; DST=yc_restore_test
U="postgresql://yc:yc@localhost:$PORT"; ADMIN="postgresql://postgres@localhost:$PORT/postgres"
WORK="$ROOT/.pgdata/drill"; rm -rf "$WORK"; mkdir -p "$WORK"; chmod 700 "$WORK"
fail() { echo "DRILL FAILED: $*" >&2; exit 1; }
step() { echo "== $*"; }

recreate() { psql "$ADMIN" -qc "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1 OWNER yc" >/dev/null; }
grants() { psql "$ADMIN" -q -f "$ROOT/packages/db/sql/roles-cluster.sql" >/dev/null; psql "$U/$1" -q -v ON_ERROR_STOP=1 -f "$ROOT/packages/db/sql/grants.sql" >/dev/null; }
# Row count and an order-independent signature for every table, plus migration history and the grant matrix.
fingerprint() {
  local db="$U/$1" out="$2"; : > "$out"
  for t in $(psql "$db" -Atc "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1"); do
    psql "$db" -Atc "SELECT '$t', count(*), md5(coalesce(string_agg(md5(x::text), '' ORDER BY md5(x::text)), '')) FROM \"$t\" x" >> "$out"
  done
  psql "$db" -Atc "SELECT 'migrations', count(*), md5(string_agg(migration_name || coalesce(checksum,''), ',' ORDER BY migration_name)) FROM _prisma_migrations WHERE finished_at IS NOT NULL" >> "$out"
  psql "$db" -Atc "SELECT 'grants', count(*), md5(string_agg(grantee||'.'||table_name||'.'||privilege_type, ',' ORDER BY 1)) FROM (SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee IN ('yc_web','yc_integration') ORDER BY 1,2,3) g" >> "$out"
  psql "$db" -Atc "SELECT 'column_grants', count(*), md5(string_agg(grantee||'.'||table_name||'.'||column_name||'.'||privilege_type, ',' ORDER BY 1)) FROM (SELECT grantee, table_name, column_name, privilege_type FROM information_schema.column_privileges WHERE grantee IN ('yc_web','yc_integration') ORDER BY 1,2,3,4) g" >> "$out"
}
backup() { pg_dump "$U/$SRC" -Fc --no-owner --no-acl | age -r "$(cat "$WORK/key.pub")" > "$1"; }
restore() {
  recreate $DST
  age -d -i "$WORK/key.txt" "$1" > "$WORK/plain.dump"
  pg_restore -d "$U/$DST" --no-owner --no-acl --single-transaction --exit-on-error "$WORK/plain.dump"
  rm -f "$WORK/plain.dump"
  grants $DST
}

step "1. source database with synthetic data"
recreate $SRC
(cd "$ROOT/packages/db" && DATABASE_URL="$U/$SRC" npx prisma migrate deploy >/dev/null)
grants $SRC
(cd "$ROOT/packages/db" && DATABASE_URL="$U/$SRC" npx tsx "$ROOT/apps/web/e2e/seed.ts" >/dev/null)
rows=$(psql "$U/$SRC" -Atc "SELECT count(*) FROM leads")
[ "$rows" -gt 0 ] || fail "seed produced no rows"

step "2. encrypted backup A"
age-keygen -o "$WORK/key.txt" 2>/dev/null; chmod 600 "$WORK/key.txt"
age-keygen -y "$WORK/key.txt" > "$WORK/key.pub"
backup "$WORK/a.dump.age"
head -c 21 "$WORK/a.dump.age" | grep -q "age-encryption.org/v1" || fail "backup is not age-encrypted"
if grep -aq -e "leads" -e "DEMO-PRICE" -e "PGDMP" "$WORK/a.dump.age"; then fail "plaintext visible in the encrypted backup"; fi
age-keygen -o "$WORK/wrong.txt" 2>/dev/null
if age -d -i "$WORK/wrong.txt" "$WORK/a.dump.age" > /dev/null 2>&1; then fail "a wrong key decrypted the backup"; fi
fingerprint $SRC "$WORK/src-a.txt"

step "3. change after backup A, then backup B"
psql "$U/$SRC" -qc "INSERT INTO settings (key, value, updated_at) VALUES ('drill.marker', '\"after-A\"', now())"
backup "$WORK/b.dump.age"
fingerprint $SRC "$WORK/src-b.txt"

step "4. restore B into a temporary database and compare"
restore "$WORK/b.dump.age"
fingerprint $DST "$WORK/dst-b.txt"
diff -u "$WORK/src-b.txt" "$WORK/dst-b.txt" || fail "restore B differs from the source"
denied=$(psql "postgresql://yc_web_local:yc_web_local@localhost:$PORT/$DST" -Atc "DELETE FROM audit_events WHERE false" 2>&1 || true)
echo "$denied" | grep -q "permission denied" || fail "web role can delete audit rows after restore"

step "5. roll back to backup A (the earlier version)"
restore "$WORK/a.dump.age"
fingerprint $DST "$WORK/dst-a.txt"
diff -u "$WORK/src-a.txt" "$WORK/dst-a.txt" || fail "rollback to A differs from the A snapshot"
[ "$(psql "$U/$DST" -Atc "SELECT count(*) FROM settings WHERE key='drill.marker'")" = "0" ] || fail "rollback kept a change made after A"

step "6. restore B again: no duplicates"
restore "$WORK/b.dump.age"
fingerprint $DST "$WORK/dst-b2.txt"
diff -u "$WORK/dst-b.txt" "$WORK/dst-b2.txt" || fail "a second restore is not identical to the first"

tables=$(grep -vc -e '^migrations' -e '^grants' -e '^column_grants' "$WORK/src-b.txt")
total=$(awk -F'|' '!/^(migrations|grants|column_grants)\|/ {s+=$2} END {print s}' "$WORK/src-b.txt")
psql "$ADMIN" -qc "DROP DATABASE IF EXISTS $DST WITH (FORCE)" -c "DROP DATABASE IF EXISTS $SRC WITH (FORCE)" >/dev/null
rm -f "$WORK"/*.dump.age "$WORK"/key.txt "$WORK"/wrong.txt
echo "DRILL PASSED: $tables tables, $total rows, signatures, migration history and grants identical; rollback and second restore verified."
