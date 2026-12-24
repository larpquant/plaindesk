#!/bin/bash
# Start Plaindesk at login and start it again if it crashes or is killed. Quit from its menu still quits it (until the
# next login). Run again after moving the app; run with --remove to take it away.
set -euo pipefail
LABEL=local.plaindesk
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"
if [[ "${1:-}" == "--remove" ]]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  if [[ -f "$PLIST" ]]; then mv "$PLIST" "$HOME/.Trash/$LABEL.plist.$(date +%Y%m%d%H%M%S)"; fi
  echo "Keep-alive removed."
  exit 0
fi
APP="${1:-$HOME/Applications/Plaindesk.app}"
BIN="$APP/Contents/MacOS/Plaindesk"
if [[ ! -x "$BIN" ]]; then echo "Cannot find $BIN. Pass the app's path." >&2; exit 1; fi
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$BIN</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
PLIST
plutil -lint "$PLIST" >/dev/null
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
# A copy opened by hand is closed first, so the one launchd watches is the one running. The server keeps running.
pkill -x Plaindesk 2>/dev/null && sleep 1 || true
launchctl bootstrap "$DOMAIN" "$PLIST"
echo "Keep-alive on for $APP"
