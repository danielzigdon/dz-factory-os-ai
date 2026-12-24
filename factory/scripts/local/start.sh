#!/usr/bin/env bash
# LOCAL-RUN-01: start the database and the app (127.0.0.1 only) if needed, then open the browser.
. "$(cd "$(dirname "$0")" && pwd)/common.sh"
start_pg
if ! curl -fsS -o /dev/null "http://127.0.0.1:$YC_WEB_PORT/login" 2>/dev/null; then
  (cd "$YC_APP/apps/web" && nohup pnpm exec next start -H 127.0.0.1 -p "$YC_WEB_PORT" >>"$YC_LOGS/web.log" 2>&1 &)
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "http://127.0.0.1:$YC_WEB_PORT/login" 2>/dev/null && break; sleep 1; done
fi
url="http://127.0.0.1:$YC_WEB_PORT/login"
if [ -z "${YC_NO_OPEN:-}" ] && command -v open >/dev/null 2>&1; then open "$url"; else echo "$url"; fi
