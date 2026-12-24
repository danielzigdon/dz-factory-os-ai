# LOCAL-RUN-01 shared settings for the single-user install on the owner's Mac. Sourced by the other scripts.
set -euo pipefail
YC_HOME="${YC_HOME:-$HOME/YuvalControl}"
YC_APP="$YC_HOME/app"            # a copy of the repository's factory/ folder
YC_PGDATA="$YC_HOME/pgdata"
YC_LOGS="$YC_HOME/logs"
YC_CONFIG="$YC_HOME/config.env"  # secrets, mode 600, never committed
YC_PG_PORT="${YC_PG_PORT:-5544}"
YC_WEB_PORT="${YC_WEB_PORT:-3737}"
# iCloud Drive only when it is really on (the CloudDocs folder exists); otherwise a local folder.
if [ -z "${YC_BACKUPS:-}" ]; then
  if [ -d "$HOME/Library/Mobile Documents/com~apple~CloudDocs" ]; then
    YC_BACKUPS="$HOME/Library/Mobile Documents/com~apple~CloudDocs/YuvalControl-backups"
  else
    YC_BACKUPS="$YC_HOME/backups"
  fi
fi
mkdir -p "$YC_LOGS"
# Postgres binaries: an explicit PG_BIN, else Postgres.app, else Homebrew, else whatever is on PATH.
if [ -z "${PG_BIN:-}" ]; then
  for d in /Applications/Postgres.app/Contents/Versions/latest/bin "$HOME/Applications/Postgres.app/Contents/Versions/latest/bin" \
           /opt/homebrew/opt/postgresql@17/bin /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin; do
    if [ -x "$d/pg_ctl" ]; then PG_BIN="$d"; break; fi
  done
  PG_BIN="${PG_BIN:-$(dirname "$(command -v pg_ctl 2>/dev/null || echo /missing/pg_ctl)")}"
fi
[ -x "$PG_BIN/pg_ctl" ] || { echo "Postgres not found (set PG_BIN)"; exit 1; }
# Node: nvm if present.
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" >/dev/null; fi
[ -f "$YC_CONFIG" ] && { set -a; . "$YC_CONFIG"; set +a; }
pg_running() { "$PG_BIN/pg_ctl" -D "$YC_PGDATA" status >/dev/null 2>&1; }
start_pg() {
  pg_running || "$PG_BIN/pg_ctl" -D "$YC_PGDATA" -l "$YC_LOGS/postgres.log" -w \
    -o "-p $YC_PG_PORT -c listen_addresses=127.0.0.1 -k '$YC_PGDATA'" start >/dev/null
}
