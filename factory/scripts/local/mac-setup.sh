#!/usr/bin/env bash
# LOCAL-RUN-01 (macOS): a desktop icon that opens the system, start at login, and a daily backup at 13:00 and at login.
. "$(cd "$(dirname "$0")" && pwd)/common.sh"
[ "$(uname)" = "Darwin" ] || { echo "macOS only"; exit 1; }
icon="$HOME/Desktop/Yuval Control.command"
printf '#!/bin/bash\nbash "%s/scripts/local/start.sh"\n' "$YC_APP" > "$icon"
chmod +x "$icon"
agents="$HOME/Library/LaunchAgents"; mkdir -p "$agents"
plist() { # label, script, extra keys
  cat > "$agents/$1.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$1</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$YC_APP/scripts/local/$2</string></array>
  <key>EnvironmentVariables</key><dict><key>YC_NO_OPEN</key><string>1</string></dict>
  <key>RunAtLoad</key><true/>
  $3
  <key>StandardOutPath</key><string>$YC_LOGS/$1.out.log</string>
  <key>StandardErrorPath</key><string>$YC_LOGS/$1.err.log</string>
</dict></plist>
PL
  launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$agents/$1.plist"
}
plist com.yuvalgvanim.control.start start.sh "<key>AbandonProcessGroup</key><true/>"
plist com.yuvalgvanim.control.backup backup.sh "<key>StartCalendarInterval</key><dict><key>Hour</key><integer>13</integer><key>Minute</key><integer>0</integer></dict>"
fdesetup status 2>/dev/null || true
echo "[mac-setup] done"
