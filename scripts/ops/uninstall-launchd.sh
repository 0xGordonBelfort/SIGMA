#!/usr/bin/env bash
#
# uninstall-launchd.sh — bootout (unload) both Sigma launchd agents and remove
# the rendered plists from ~/Library/LaunchAgents/. Idempotent.
#
# NOTE: git tracks the executable bit. After creating/editing run:
#         chmod +x scripts/ops/uninstall-launchd.sh
#
set -uo pipefail

DEST_DIR="$HOME/Library/LaunchAgents"
GUI_DOMAIN="gui/$(id -u)"

for label in com.sigma.indexer com.sigma.realtime; do
  plist="$DEST_DIR/$label.plist"
  launchctl bootout "$GUI_DOMAIN/$label" 2>/dev/null \
    && echo "booted out $label" \
    || echo "$label not loaded (ok)"
  if [[ -f "$plist" ]]; then
    rm -f "$plist"
    echo "removed $plist"
  fi
done

echo "done — both sidecar agents unloaded + plists removed."
