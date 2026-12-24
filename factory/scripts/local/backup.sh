#!/usr/bin/env bash
# LOCAL-RUN-01: daily backup to iCloud Drive (custom-format pg_dump, one file per day, the newest 30 kept),
# then a restore check into a scratch database so a broken backup is noticed the same day.
. "$(cd "$(dirname "$0")" && pwd)/common.sh"
start_pg
mkdir -p "$YC_BACKUPS"
export PGPASSWORD="$YC_DB_PASSWORD"
c=(-h 127.0.0.1 -p "$YC_PG_PORT" -U yc_owner)
f="$YC_BACKUPS/yuval-$(date +%Y-%m-%d).dump"
"$PG_BIN/pg_dump" "${c[@]}" -Fc -d yuval -f "$f.tmp" && mv "$f.tmp" "$f"
"$PG_BIN/dropdb" "${c[@]}" --if-exists yuval_restore_check
"$PG_BIN/createdb" "${c[@]}" yuval_restore_check
"$PG_BIN/pg_restore" "${c[@]}" -d yuval_restore_check --no-owner "$f"
q="SELECT (SELECT count(*) FROM customers)||'/'||(SELECT count(*) FROM spare_parts)||'/'||(SELECT count(*) FROM audit_events)"
a="$("$PG_BIN/psql" "${c[@]}" -d yuval -tAc "$q")"; b="$("$PG_BIN/psql" "${c[@]}" -d yuval_restore_check -tAc "$q")"
"$PG_BIN/dropdb" "${c[@]}" yuval_restore_check
ls -1t "$YC_BACKUPS"/yuval-*.dump 2>/dev/null | tail -n +31 | while read -r old; do mv "$old" "$HOME/.Trash/" 2>/dev/null || true; done
if [ "$a" = "$b" ]; then echo "$(date '+%F %T') backup ok $f ($a)" >>"$YC_LOGS/backup.log"; else echo "$(date '+%F %T') BACKUP CHECK FAILED $a vs $b" >>"$YC_LOGS/backup.log"; exit 1; fi
