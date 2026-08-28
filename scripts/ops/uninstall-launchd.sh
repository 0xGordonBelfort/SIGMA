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

# The money-path watchers are included: leaving them loaded after an
# uninstall would be the worst outcome — a supervisor nobody remembers
# installing, still holding the lease and still writing to the ledger.
for label in com.sigma.indexer com.sigma.realtime com.sigma.deposits com.sigma.intents; do
  plist="$DEST_DIR/$label.plist"
  launchctl bootout "$GUI_DOMAIN/$label" 2>/dev/null \
    && echo "booted out $label" \
    || echo "$label not loaded (ok)"
  if [[ -f "$plist" ]]; then
    rm -f "$plist"
    echo "removed $plist"
  fi
done

echo "done — all sidecar agents unloaded + plists removed."
