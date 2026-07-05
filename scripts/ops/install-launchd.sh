#!/usr/bin/env bash
#
# install-launchd.sh — fill the launchd plist templates from the untracked
# repo-root .env + absolute paths, write the REAL plists to
# ~/Library/LaunchAgents/ (OUTSIDE the repo — no secrets in git), and load them.
#
# Idempotent: safe to re-run. It bootout-then-bootstrap so an existing agent is
# refreshed rather than duplicated.
#
# NOTE: git tracks the executable bit. After creating/editing run:
#         chmod +x scripts/ops/install-launchd.sh
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
TPL_DIR="$ROOT_DIR/ops/launchd"
ROOT_ENV="$ROOT_DIR/.env"
DEST_DIR="$HOME/Library/LaunchAgents"
GUI_DOMAIN="gui/$(id -u)"

INDEXER_LABEL="com.sigma.indexer"
REALTIME_LABEL="com.sigma.realtime"

mkdir -p "$DEST_DIR" "$ROOT_DIR/logs"

# ---- locate npm + build a PATH launchd can use -----------------------------
NPM_BIN="$(command -v npm || true)"
if [[ -z "$NPM_BIN" ]]; then
  echo "ERROR: npm not found on PATH. Install Node/npm first." >&2
  exit 1
fi
# launchd agents get a minimal PATH; hand them node's dir + common bins.
NODE_DIR="$(dirname "$(command -v node)")"
AGENT_PATH="$NODE_DIR:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

# ---- pull values from the untracked .env (names only referenced here) ------
if [[ ! -f "$ROOT_ENV" ]]; then
  echo "ERROR: repo-root .env not found at $ROOT_ENV" >&2
  exit 1
fi

# read a KEY from .env without leaking it to logs; strips optional quotes.
envval() {
  local key="$1"
  # shellcheck disable=SC1090
  local line
  line="$(grep -E "^${key}=" "$ROOT_ENV" | tail -1 || true)"
  line="${line#${key}=}"
  line="${line%\"}"; line="${line#\"}"
  line="${line%\'}"; line="${line#\'}"
  printf '%s' "$line"
}

SIGMA_PROGRAM_ID="$(envval NEXT_PUBLIC_SIGMA_PROGRAM_ID)"
SIGMA_DEX_PROGRAM_ID="$(envval NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID)"
SOLANA_RPC_URL="$(envval SOLANA_RPC_URL)"
SOLANA_WS_URL="$(envval SOLANA_WS_URL)"
DATABASE_URL="$(envval DATABASE_URL)"
DIRECT_URL="$(envval DIRECT_URL)"

: "${SIGMA_PROGRAM_ID:=3oh7iNomCCoDbWnu9HxQxxKFhLduPihVKYnE2PT7C6jN}"
: "${SIGMA_DEX_PROGRAM_ID:=yF5dQ4Jh6zYZJG7Nfi6tfQJ1ohvSAqMzG4nXqdfvLfb}"

# ---- render a template → real plist with sed (safe delimiter) --------------
render() {
  local tpl="$1" out="$2"
  # Use | as sed delimiter; URLs contain / but not |.
  sed \
    -e "s|__REPO_DIR__|${ROOT_DIR}|g" \
    -e "s|__NPM_BIN__|${NPM_BIN}|g" \
    -e "s|__PATH__|${AGENT_PATH}|g" \
    -e "s|__NEXT_PUBLIC_SIGMA_PROGRAM_ID__|${SIGMA_PROGRAM_ID}|g" \
    -e "s|__NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID__|${SIGMA_DEX_PROGRAM_ID}|g" \
    -e "s|__SOLANA_RPC_URL__|${SOLANA_RPC_URL}|g" \
    -e "s|__SOLANA_WS_URL__|${SOLANA_WS_URL}|g" \
    -e "s|__DATABASE_URL__|${DATABASE_URL}|g" \
    -e "s|__DIRECT_URL__|${DIRECT_URL}|g" \
    "$tpl" > "$out"
  chmod 600 "$out"   # plist holds secrets → owner-only
}

reload_agent() {
  local label="$1" plist="$2"
  # Idempotent: remove any existing instance first (ignore errors), then load.
  launchctl bootout "$GUI_DOMAIN/$label" 2>/dev/null || true
  launchctl bootstrap "$GUI_DOMAIN" "$plist"
  launchctl enable "$GUI_DOMAIN/$label" 2>/dev/null || true
  echo "loaded $label"
}

INDEXER_PLIST="$DEST_DIR/$INDEXER_LABEL.plist"
REALTIME_PLIST="$DEST_DIR/$REALTIME_LABEL.plist"

render "$TPL_DIR/$INDEXER_LABEL.plist.template"  "$INDEXER_PLIST"
render "$TPL_DIR/$REALTIME_LABEL.plist.template" "$REALTIME_PLIST"
echo "rendered plists → $DEST_DIR (mode 600, outside repo)"

reload_agent "$INDEXER_LABEL"  "$INDEXER_PLIST"
reload_agent "$REALTIME_LABEL" "$REALTIME_PLIST"

cat <<DONE

launchd agents installed + started (RunAtLoad + KeepAlive → survive crash AND reboot).
  status : launchctl print $GUI_DOMAIN/$INDEXER_LABEL | grep -E 'state|pid'
           launchctl print $GUI_DOMAIN/$REALTIME_LABEL | grep -E 'state|pid'
  logs   : tail -f $ROOT_DIR/logs/indexer.log $ROOT_DIR/logs/realtime.log
  stop   : bash scripts/ops/uninstall-launchd.sh
DONE
