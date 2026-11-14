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
# ── THE MONEY PATH ──
# These two were absent from launchd entirely: run-sidecars.sh was their only
# supervisor, so they ran when someone started them by hand and died on
# reboot. A deposit watcher that is not running does not error — it just
# stops crediting deposits that have already landed on chain.
DEPOSITS_LABEL="com.sigma.deposits"
INTENTS_LABEL="com.sigma.intents"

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

# ---- build the realtime server BEFORE any agent is (re)loaded --------------
# The realtime agent runs the COMPILED server (`npm run start` → node
# dist/index.js), not the `tsx watch` dev loop. Build here, first, so that
# (a) a fresh install never loads an agent pointing at a missing dist/, and
# (b) a failed build aborts (set -e) while the agents already running are left
# exactly as they were. `npm ci` (not install) so the lockfile is honoured.
echo "building realtime server (server/dist)…"
"$NPM_BIN" ci --prefix "$ROOT_DIR/server"
"$NPM_BIN" run build --prefix "$ROOT_DIR/server"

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

: "${SIGMA_PROGRAM_ID:=FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE}"
: "${SIGMA_DEX_PROGRAM_ID:=3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg}"

# ---- money-path values ------------------------------------------------------
# ⚠️ THE WATCHERS NEED A **MAINNET** SOLANA RPC, AND SOLANA_RPC_URL ABOVE IS
# DEVNET. .env pins devnet for the app's own DEX; the USD ledger and the USDC
# mint in src/lib/ledger/assets.ts are mainnet. Same override run-sidecars.sh
# applies, resolved from the same variable so the two supervisors cannot
# disagree about which chain the money path watches.
WATCHER_SOLANA_RPC="$(envval SOLANA_MAINNET_RPC_URL)"
if [[ -z "$WATCHER_SOLANA_RPC" ]]; then
  WATCHER_SOLANA_RPC="$(envval NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL)"
fi

BASE_RPC_URL="$(envval BASE_RPC_URL)"
BSC_RPC_URL="$(envval BSC_RPC_URL)"
ROBINHOOD_RPC_URL="$(envval ROBINHOOD_RPC_URL)"
ETHEREUM_RPC_URL="$(envval ETHEREUM_RPC_URL)"
HYPEREVM_RPC_URL="$(envval HYPEREVM_RPC_URL)"
DEPOSIT_CHAINS="$(envval DEPOSIT_CHAINS)"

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
    -e "s|__WATCHER_SOLANA_RPC_URL__|${WATCHER_SOLANA_RPC}|g" \
    -e "s|__BASE_RPC_URL__|${BASE_RPC_URL}|g" \
    -e "s|__BSC_RPC_URL__|${BSC_RPC_URL}|g" \
    -e "s|__ROBINHOOD_RPC_URL__|${ROBINHOOD_RPC_URL}|g" \
    -e "s|__ETHEREUM_RPC_URL__|${ETHEREUM_RPC_URL}|g" \
    -e "s|__HYPEREVM_RPC_URL__|${HYPEREVM_RPC_URL}|g" \
    -e "s|__DEPOSIT_CHAINS__|${DEPOSIT_CHAINS}|g" \
    -e "s|__DATABASE_URL__|${DATABASE_URL}|g" \
    -e "s|__DIRECT_URL__|${DIRECT_URL}|g" \
    "$tpl" > "$out"
  # ── An unset .env value must stay UNSET, never become "" ──
  # envval() returns "" for a key that is absent from .env, and sed then
  # writes <string></string> into EnvironmentVariables. launchd exports that as
  # an EMPTY variable, and empty is not unset: the readers use `??`, so "" beats
  # their defaults. Concretely, DEPOSIT_CHAINS="" made the deposit watcher
  # watch ZERO chains (no error, nothing credited), and an empty *_RPC_URL made
  # evmRpcUrl() throw "no RPC configured" instead of using its public
  # fallback. Drop every empty <key>/<string> pair so the process falls through
  # to the same default it gets under run-sidecars.sh.
  perl -0pi -e 's#\n[ \t]*<key>[A-Z][A-Z0-9_]*</key>\s*<string></string>##g' "$out"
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

DEPOSITS_PLIST="$DEST_DIR/$DEPOSITS_LABEL.plist"
INTENTS_PLIST="$DEST_DIR/$INTENTS_LABEL.plist"

render "$TPL_DIR/$INDEXER_LABEL.plist.template"  "$INDEXER_PLIST"
render "$TPL_DIR/$REALTIME_LABEL.plist.template" "$REALTIME_PLIST"
echo "rendered plists → $DEST_DIR (mode 600, outside repo)"

reload_agent "$INDEXER_LABEL"  "$INDEXER_PLIST"
reload_agent "$REALTIME_LABEL" "$REALTIME_PLIST"

# ---- money path: install ONLY with a verified mainnet endpoint --------------
# ⚠️ REFUSING IS THE FEATURE. Both watchers assert the Solana cluster at boot
# and exit FATAL on a mismatch — correct behaviour, but combined with
# KeepAlive it becomes a permanent crash-loop that respawns every 60s forever
# and fills the log. Installing an agent that can only fail is worse than not
# installing it, because it LOOKS installed: `launchctl print` shows it
# loaded, and nobody checks the log of a service they believe is running.
#
# So: no mainnet endpoint, no agents, loud message, and the rest of the
# install still succeeds.
if [[ -z "$WATCHER_SOLANA_RPC" ]]; then
  cat >&2 <<'SKIP'

  ⚠️  SKIPPED the deposit + intent watchers (the MONEY PATH).

      SOLANA_MAINNET_RPC_URL is not set in .env, and the watchers must run
      against MAINNET — .env's SOLANA_RPC_URL is devnet, for the app's own
      DEX. Installing them with that value would produce agents that boot,
      fail the cluster assertion, and respawn forever.

      Fix, then re-run this script:
        SOLANA_MAINNET_RPC_URL=https://<your-mainnet-endpoint>   # in .env

      Until then the watchers still run under `npm run sidecars` — on the
      PUBLIC mainnet endpoint, which is correct but heavily rate-limited —
      and they will NOT survive a reboot. While they are down, deposits
      that have already landed on chain are simply not credited, with no
      error anywhere.

SKIP
else
  render "$TPL_DIR/$DEPOSITS_LABEL.plist.template" "$DEPOSITS_PLIST"
  render "$TPL_DIR/$INTENTS_LABEL.plist.template"  "$INTENTS_PLIST"
  reload_agent "$DEPOSITS_LABEL" "$DEPOSITS_PLIST"
  reload_agent "$INTENTS_LABEL"  "$INTENTS_PLIST"
  echo "money-path watchers installed (mainnet RPC verified present)"
fi

cat <<DONE

launchd agents installed + started (RunAtLoad + KeepAlive → survive crash AND reboot).
  status : bash scripts/ops/status.sh
  logs   : tail -f $ROOT_DIR/logs/indexer.log $ROOT_DIR/logs/realtime.log \
                   $ROOT_DIR/logs/deposit-watcher.log $ROOT_DIR/logs/intent-watcher.log
  stop   : bash scripts/ops/uninstall-launchd.sh
  deploy : realtime runs server/dist (built above) — re-run this script after
           server/ code changes; it does NOT hot-reload any more.
DONE
