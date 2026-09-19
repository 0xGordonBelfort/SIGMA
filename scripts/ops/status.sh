#!/usr/bin/env bash
#
# status.sh — quick health snapshot of the sidecars (npm run sidecars:status).
#
# THE MONEY PATH IS REPORTED FIRST, and reported differently from the rest.
# The deposit and intent watchers do not fail loudly when they are down: they
# simply stop crediting deposits that have already landed on chain, with no
# error anywhere. Everything else here degrades visibly. So these two get the
# top of the output and a "not running" is spelled out as a consequence rather
# than a status word.
#
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
PORT="${PORT:-4000}"
GUI_DOMAIN="gui/$(id -u)"

# Is a launchd agent loaded, and what does it think its state is?
# Reported separately from the process check because they answer different
# questions: a loaded agent that is not running means it is crash-looping or
# throttled, which looks identical to "never installed" if you only pgrep.
agent_state() {
  local label="$1"
  if ! launchctl print "$GUI_DOMAIN/$label" >/dev/null 2>&1; then
    printf 'not installed'
    return
  fi
  local st
  st="$(launchctl print "$GUI_DOMAIN/$label" 2>/dev/null \
        | awk -F'= *' '/^[[:space:]]*state /{print $2; exit}')"
  printf 'loaded (state: %s)' "${st:-unknown}"
}

# One line, not the npm/tsx wrapper chain — three PIDs per watcher is noise
# that buries the STATUS line underneath it.
proc_line() {
  local pattern="$1"
  pgrep -fl "$pattern" 2>/dev/null | grep -v "npm exec" | tail -n 1
}

echo "══ MONEY PATH ══"
for svc in "deposits:usdc-deposit-watcher.ts:com.sigma.deposits" \
           "intents:intent-watcher.ts:com.sigma.intents"; do
  name="${svc%%:*}"; rest="${svc#*:}"; script="${rest%%:*}"; label="${rest#*:}"
  echo "── $name (scripts/$script) ──"
  echo "  launchd: $(agent_state "$label")"
  if proc_line "scripts/$script" >/dev/null 2>&1 && pgrep -f "scripts/$script" >/dev/null 2>&1; then
    proc_line "scripts/$script" | sed 's/^/  /'
    echo "  STATUS: RUNNING"
  else
    echo "  STATUS: NOT RUNNING"
    echo "          ⚠ deposits landing on chain right now are NOT being credited."
    echo "            start: npm run sidecars      persist: bash scripts/ops/install-launchd.sh"
  fi
done

# Cursor health, straight from the DB + one head read per EVM chain.
#
# THREE signals, because they fail independently and each hides the others:
#   advanced — the cursor MOVED          (a running watcher can stop advancing)
#   checked  — a watcher LOOKED          (distinguishes quiet from dead)
#   lag      — distance behind the head  (advancing is not the same as keeping up)
#
# Lag is the one worth watching: it is the only failure here that becomes
# UNRECOVERABLE. Past a certain depth public RPCs refuse the deep getLogs
# range a catch-up needs (see the header of src/lib/wallets/evmRpc.ts), and
# the watcher can never close the gap on its own.
echo "── cursor health (advanced / checked / lag) ──"
if command -v npx >/dev/null 2>&1 && [[ -f "$ROOT_DIR/.env" ]]; then
  ( cd "$ROOT_DIR" \
      && npx --no-install tsx --env-file=.env scripts/ops/cursor-freshness.ts 2>/dev/null ) \
    || echo "    (unavailable — DB unreachable or tsx missing)"
else
  echo "    (skipped — needs npx + .env)"
fi

echo
echo "══ OTHER SIDECARS ══"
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

# ── graduation keeper ──
# Distinguishes "not running" from "deliberately not armed", because those need
# opposite responses: the first is an incident, the second is most machines.
echo "── graduation keeper (scripts/graduation-keeper.ts) ──"
if pgrep -fl "scripts/graduation-keeper.ts" 2>/dev/null; then
  echo "  STATUS: RUNNING"
elif [[ "${GRADUATION_KEEPER_ENABLED:-}" == "1" ]]; then
  echo "  STATUS: ARMED BUT NOT RUNNING"
  echo "          ⚠ curves that reach the threshold are NOT graduating."
  echo "            There is no on-chain trigger — buy() never checks the"
  echo "            threshold, so nothing else will ever pick this up."
  if [[ -z "${GRADUATION_KEEPER_SECRET_KEY:-}" ]]; then
    echo "          ⚠ GRADUATION_KEEPER_SECRET_KEY is unset — it will refuse to start."
  fi
else
  echo "  STATUS: not armed (GRADUATION_KEEPER_ENABLED != 1)"
fi

echo
echo "══ last log lines ══"
for f in deposit-watcher intent-watcher indexer realtime encode-clips graduation-keeper; do
  log="$ROOT_DIR/logs/$f.log"
  echo "  ┄ $f.log ┄"
  if [[ -f "$log" ]]; then
    tail -n 5 "$log" | sed 's/^/    /'
  else
    echo "    (no log yet)"
  fi
done
