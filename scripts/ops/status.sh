#!/usr/bin/env bash
#
# status.sh — quick health snapshot of the sidecars (npm run sidecars:status).
#
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
PORT="${PORT:-4000}"

echo "── indexer (scripts/sigma-indexer.ts) ──"
if pgrep -fl "scripts/sigma-indexer.ts" 2>/dev/null; then
  echo "  STATUS: RUNNING"
else
  echo "  STATUS: not running"
fi

echo "── realtime (:$PORT) ──"
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null; then
  echo "  STATUS: LISTENING on :$PORT"
else
  echo "  STATUS: nothing on :$PORT"
fi

echo "── encoder (scripts/encode-clips.ts) ──"
if pgrep -fl "scripts/encode-clips.ts" 2>/dev/null; then
  echo "  STATUS: RUNNING"
else
  echo "  STATUS: not running"
fi

echo "── last log lines ──"
for f in indexer realtime encode-clips; do
  log="$ROOT_DIR/logs/$f.log"
  echo "  ┄ $f.log ┄"
  if [[ -f "$log" ]]; then
    tail -n 5 "$log" | sed 's/^/    /'
  else
    echo "    (no log yet)"
  fi
done
