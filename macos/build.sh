#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
NODE="$(command -v node)"
APP="$ROOT/macos/build/Plaindesk.app"
mkdir -p "$APP/Contents/MacOS"
swiftc "$ROOT/macos/main.swift" -o "$APP/Contents/MacOS/Plaindesk" -framework AppKit -framework UserNotifications -framework WebKit -framework PDFKit
ICONSET="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$APP/Contents/Resources"
swift "$ROOT/macos/icon.swift" "$ICONSET"
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
/usr/libexec/PlistBuddy -c Clear "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c 'Add :CFBundleIdentifier string local.plaindesk.menubar' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleName string Plaindesk' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleExecutable string Plaindesk' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundlePackageType string APPL' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleIconFile string AppIcon' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :LSUIElement bool true' "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :PlaindeskRoot string $ROOT" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :PlaindeskNode string $NODE" "$APP/Contents/Info.plist"
if [[ -n "${PLAINDESK_EXTRA_PROJECT:-}" ]]; then
  /usr/libexec/PlistBuddy -c "Add :PlaindeskExtraProject string $PLAINDESK_EXTRA_PROJECT" "$APP/Contents/Info.plist"
fi
codesign --force --deep --sign - "$APP"
printf 'Built %s\n' "$APP"
