#!/bin/bash
# Double-click this file on a Mac to start Plaindesk.
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
if ! command -v node >/dev/null; then
  echo "Plaindesk needs Node.js, a free program."
  echo "The download page opens now. Install it, then double-click “Start Plaindesk” again."
  open "https://nodejs.org/en/download"
  exit 1
fi
exec node app/start.js
