#!/usr/bin/env bash
#
# run-sidecars.sh — zero-dependency supervisor for the Sigma sidecars.
#
#   1. INDEXER  — `npm run indexer` (tsx scripts/sigma-indexer.ts)
#                 Reads process.env DIRECTLY (NO dotenv) and reads the program
#                 ids at IMPORT time, so we must inject env BEFORE the process
#                 starts. We source the repo-root .env AND re-export the two
#                 NEXT_PUBLIC_SIGMA_* ids explicitly (belt-and-suspenders).
#   2. REALTIME — `npm run dev` inside server/ (tsx watch src/index.ts) by
#                 default — a LAPTOP mode: it recompiles and restarts on every
#                 file change. Pass `--prod` (or SIGMA_SIDECARS_PROD=1) to run
#                 the built server instead: this script then builds server/dist
#                 once (npm ci + npm run build) and supervises
#                 `npm run start` (node dist/index.js) with NODE_ENV=production
#                 — the same thing the launchd agent runs.
#                 It does `import "dotenv/config"` from ITS cwd, so it loads
#                 server/.env on its own, and we run it with cwd=server/.
#                 ⚠️ BUT IT DOES INHERIT THE ROOT .env. `set -a; source
#                 "$ROOT_ENV"` below exports into THIS shell, supervise()
#                 launches children with `( cd "$workdir" && exec "$@" )`, and
#                 dotenv never overrides an already-set process.env value — so
#                 for a key present in BOTH files the ROOT value wins, the
#                 opposite of "server/.env is its source of truth". Exactly
#                 four keys are duplicated (LIVEKIT_API_KEY / _API_SECRET /
#                 LIVEKIT_URL, SUPABASE_SERVICE_ROLE_KEY) and they hold
#                 identical values today, so nothing is broken — but rotating
#                 one in server/.env ALONE would silently not take effect here
#                 while a hand-started `cd server && npm run dev` picked it up.
#                 Keys that live ONLY in server/.env (PORT / ALLOWED_ORIGIN /
#                 INTERNAL_API_KEY / ELEVENLABS_* / MAX_BOT_VOICE_*) are
#                 unshadowed and behave as documented.
#                 ⚠️ Do NOT "fix" this by stripping the env from the child:
#                 server/.env has no NEXT_PUBLIC_APP_URL, so the Max-bot boot
#                 reconciler (server/src/lib/max-bot/reconcile.ts) currently
#                 works under this supervisor ONLY because of the inheritance.
#   3. ENCODER  — `npm run encode:clips -- --watch` (tsx scripts/encode-clips.ts).
#   4. DEPOSITS — `npm run watch:deposits` (scripts/usdc-deposit-watcher.ts).
#                 Credits stablecoin deposits into the USD ledger. MONEY PATH:
#                 while this is down, deposits that have already landed on
#                 chain are simply not credited, with no error anywhere.
#   5. INTENTS  — `npm run watch:intents` (scripts/intent-watcher.ts). Drives
#                 cross-chain intents AND withdrawals to settlement, and
#                 releases locks nobody signed. MONEY PATH: while this is down,
#                 locked balances are never returned.
#                 Renders Clip Studio posts (renderStatus=PENDING) to final
#                 MP4s. Loads .env itself via PrismaClient, so no import-time
#                 env injection needed; needs ffmpeg/ffprobe on PATH (launchd
#                 agents get /opt/homebrew/bin via install-launchd.sh).
#   6. GRADUATION KEEPER — `npm run graduate:keeper -- --execute --interval N`
#                 (scripts/graduation-keeper.ts). Pushes bonding curves that
#                 reached the threshold through graduate -> init_pool ->
#                 migrate. THIS IS THE ONLY GRADUATION TRIGGER THAT EXISTS:
#                 buy() never reads graduation_sol_threshold on chain, so
#                 without this a curve that fills is stranded forever, live on
#                 no venue at all. OPT-IN: it signs transactions and spends
#                 SOL, so it starts ONLY when GRADUATION_KEEPER_ENABLED=1 and
#                 GRADUATION_KEEPER_SECRET_KEY names a dedicated keypair. When
#                 those are unset this script says so once and moves on.
#
# Each sidecar runs in its own crash-restart loop with capped exponential
# backoff (1s→2s→…→30s cap; the counter resets after a healthy run >60s).
# Foreground process: Ctrl-C (SIGINT) / SIGTERM kills ALL children cleanly.
#
# NOTE: git tracks the executable bit. After creating/editing this file run:
#         chmod +x scripts/ops/run-sidecars.sh
#       (the package.json alias `npm run sidecars` invokes it via `bash …`,
#        so it works even if the +x bit is lost.)
#
set -uo pipefail

# ---- resolve repo root (this file lives at <root>/scripts/ops/) -------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
SERVER_DIR="$ROOT_DIR/server"
LOG_DIR="$ROOT_DIR/logs"
ROOT_ENV="$ROOT_DIR/.env"

INDEXER_LOG="$LOG_DIR/indexer.log"
DEPOSITS_LOG="$LOG_DIR/deposit-watcher.log"
INTENTS_LOG="$LOG_DIR/intent-watcher.log"
REALTIME_LOG="$LOG_DIR/realtime.log"
ENCODER_LOG="$LOG_DIR/encode-clips.log"
KEEPER_LOG="$LOG_DIR/graduation-keeper.log"

# Program ids required at import time by the indexer (belt-and-suspenders even
# if .env already defines them — these are PUBLIC ids, not secrets).
SIGMA_PROGRAM_ID_DEFAULT="FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE"
SIGMA_DEX_PROGRAM_ID_DEFAULT="3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg"

# NOTE: this reads PORT from the INVOKING shell only — it is evaluated before
# the root .env is sourced below, and the root .env has no PORT anyway. The
# realtime server itself reads PORT from server/.env (4000). Both are 4000
# today; if server/.env's PORT ever changes, this "already listening" guard
# would probe the wrong port and could start a second instance.
REALTIME_PORT="${PORT:-4000}"

mkdir -p "$LOG_DIR"

# ---- mode: dev (default, laptops) vs prod (built realtime server) ----------
# Only the REALTIME sidecar differs between the modes; the tsx scripts have no
# build step. Anything else on the command line is refused rather than
# ignored, so a typo like `--production` cannot silently start dev mode.
PROD_MODE=0
[[ "${SIGMA_SIDECARS_PROD:-}" == "1" ]] && PROD_MODE=1
for arg in "$@"; do
  case "$arg" in
    --prod) PROD_MODE=1 ;;
    *) printf 'unknown argument: %s (only --prod is accepted)\n' "$arg" >&2; exit 2 ;;
  esac
done

ts()   { date "+%Y-%m-%dT%H:%M:%S%z"; }
info() { printf '%s [supervisor] %s\n' "$(ts)" "$*"; }
warn() { printf '%s [supervisor] WARN: %s\n' "$(ts)" "$*" >&2; }

# ---- load repo-root .env into THIS shell's environment ---------------------
# The indexer inherits our env; this is how its Helius RPC/WS secrets + program
# ids reach it. We never echo values. `set -a` auto-exports everything sourced.
if [[ -f "$ROOT_ENV" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ROOT_ENV"
  set +a
  info "sourced root .env"
else
  warn "no repo-root .env at $ROOT_ENV — indexer will fall back to MAINNET RPC and may fail its program-id guard"
fi

# Explicit re-export of the program ids (import-time read safety net).
export NEXT_PUBLIC_SIGMA_PROGRAM_ID="${NEXT_PUBLIC_SIGMA_PROGRAM_ID:-$SIGMA_PROGRAM_ID_DEFAULT}"
export NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID="${NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID:-$SIGMA_DEX_PROGRAM_ID_DEFAULT}"

# ---- child pid bookkeeping + clean shutdown --------------------------------
CHILD_PIDS=()

shutdown() {
  warn "signal received — stopping sidecars…"
  # Guard: "${arr[@]}" on an empty array errors under `set -u` in bash 3.2.
  if (( ${#CHILD_PIDS[@]} > 0 )); then
    # Each loop subshell installs its own trap (see supervise()) that kills the
    # actual node/tsx grandchild it launched, so signalling the subshell here
    # tears down the whole tree — no orphaned indexer/tsx left behind.
    for pid in "${CHILD_PIDS[@]}"; do
      kill -TERM "$pid" 2>/dev/null || true
    done
    # Give them a moment, then hard-kill any stragglers in our process group.
    sleep 2
    for pid in "${CHILD_PIDS[@]}"; do
      kill -KILL "$pid" 2>/dev/null || true
    done
  fi
  info "all sidecars stopped."
  exit 0
}
trap shutdown SIGINT SIGTERM

# ---- generic crash-restart loop with capped exponential backoff ------------
# $1 = label, $2 = logfile, $3 = working dir, rest = command
supervise() {
  local label="$1"; shift
  local logfile="$1"; shift
  local workdir="$1"; shift
  local backoff=1
  local max_backoff=30
  local start end
  local child=""

  # This subshell owns the real node/tsx grandchild. The parent supervisor's
  # shutdown() signals THIS subshell (its pid is in CHILD_PIDS); this trap then
  # tears the grandchild down and exits, so nothing is orphaned on Ctrl-C.
  cleanup() {
    if [[ -n "$child" ]]; then
      kill -TERM "$child" 2>/dev/null || true
      # Give it a moment to exit on its own, then hard-kill any straggler.
      for _ in 1 2 3 4 5 6 7 8 9 10; do
        kill -0 "$child" 2>/dev/null || break
        sleep 0.2
      done
      kill -KILL "$child" 2>/dev/null || true
    fi
    exit 0
  }
  trap cleanup SIGINT SIGTERM

  while true; do
    printf '%s [supervisor] starting %s\n' "$(ts)" "$label" | tee -a "$logfile"
    start=$(date +%s)

    # Run the child; merge stdout+stderr into the logfile. `exec` collapses the
    # subshell so $child is the actual node/tsx pid (killable by cleanup()).
    ( cd "$workdir" && exec "$@" ) >>"$logfile" 2>&1 &
    child=$!
    wait "$child"
    local code=$?

    end=$(date +%s)
    local ran=$(( end - start ))

    printf '%s [supervisor] %s exited (code=%s) after %ss\n' \
      "$(ts)" "$label" "$code" "$ran" | tee -a "$logfile"

    # Healthy run (>60s) resets backoff to the floor.
    if (( ran > 60 )); then
      backoff=1
    fi

    printf '%s [supervisor] restarting %s in %ss…\n' \
      "$(ts)" "$label" "$backoff" | tee -a "$logfile"
    sleep "$backoff"

    # Cap the backoff.
    backoff=$(( backoff * 2 ))
    (( backoff > max_backoff )) && backoff=$max_backoff
  done
}

# ---- double-start guards ---------------------------------------------------
# ── THE MONEY WATCHERS NEED MAINNET; .env PINS DEVNET ──────────────────────
# SOLANA_RPC_URL in .env points at DEVNET for the app's own DEX, while the USD
# ledger and the USDC mint in src/lib/ledger/assets.ts are MAINNET. Handing the
# watchers the inherited value would have them scan a chain where that mint does
# not exist — no error, no deposits, perfect-looking health. Both watchers now
# assert the cluster at boot and refuse to start, so the failure is loud rather
# than silent; this supplies the right endpoint so they do not have to.
WATCHER_SOLANA_RPC="${SOLANA_MAINNET_RPC_URL:-${NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL:-}}"
#
# ── THE OVERRIDE IS OMITTED WHEN EMPTY, NEVER PASSED AS "" ──
# This used to launch both watchers with `env SOLANA_RPC_URL="$WATCHER_SOLANA_RPC"`
# unconditionally. With SOLANA_MAINNET_RPC_URL unset that exported an EMPTY
# STRING, and an empty string is not nullish: it beat the watchers' own
# `?? "https://api.mainnet-beta.solana.com"` default, so they constructed
# `new Connection("")`, threw at boot, and were restarted by supervise() every
# few seconds forever. The visible symptom was a restart loop; the invisible one
# was that REAL mainnet USDC deposits which had already landed were never
# credited, and locked withdrawal/intent balances were never released.
#
# Passing the variable only when it has a value lets the watchers fall through
# to their working public-mainnet default (rate-limited but CORRECT), so the
# committed configuration can start the money path unattended. A dedicated
# endpoint is still strongly preferred — hence the warning below, which is now
# about throughput rather than about starting at all.
#
# ⚠️ THIS TOOK THREE ATTEMPTS. BOTH EARLIER ONES WERE WRONG, FOR DIFFERENT
# REASONS, AND EACH LOOKED CORRECT IN ISOLATION.
#
#   Attempt 1 — stop passing the override, and let the watcher's own default
#     apply. WRONG: `set -a; source .env` above EXPORTS the devnet
#     SOLANA_RPC_URL into THIS shell, so the child inherits it regardless.
#
#   Attempt 2 — actively `env -u` the devnet variables. WRONG, AND WORSE: both
#     watchers construct a PrismaClient at MODULE SCOPE, and that constructor
#     loads the repo .env through dotenv. dotenv never overrides a variable
#     that is already set — but it does set one that is ABSENT. So unsetting
#     the variable is precisely what invites dotenv to restore the devnet value
#     before watcherSolanaRpcUrl() is ever called. This file's own header
#     already said both halves of that ("Loads .env itself via PrismaClient";
#     "dotenv never overrides an already-set process.env value").
#
# So the only thing that works is to SET the variable to something correct.
# An explicitly-set value survives dotenv, because dotenv leaves it alone.
# We set the MAINNET name, which watcherSolanaRpcUrl() consults before
# SOLANA_RPC_URL, so the devnet value dotenv restores is simply never reached.
WATCHER_ENV=(env)
if [[ -n "$WATCHER_SOLANA_RPC" ]]; then
  WATCHER_ENV+=("SOLANA_MAINNET_RPC_URL=$WATCHER_SOLANA_RPC")
else
  # Keep this literal in step with mainnetRpcUrl()'s final fallback.
  WATCHER_ENV+=("SOLANA_MAINNET_RPC_URL=https://api.mainnet-beta.solana.com")
  warn "SOLANA_MAINNET_RPC_URL is unset — the deposit/intent watchers will fall"
  warn "back to the PUBLIC mainnet endpoint, which is heavily rate-limited. They"
  warn "will start and be correct, but set a dedicated endpoint for real use:"
  warn "  SOLANA_MAINNET_RPC_URL=https://<your-provider>"
fi

# ── GRADUATION KEEPER ARMING ───────────────────────────────────────────────
# Two separate questions, kept separate on purpose:
#   KEEPER_ARMED   — is this deployment supposed to run a keeper at all?
#   KEEPER_RUNNING — is one already up (single writer)?
# Unarmed is a perfectly normal state (every dev laptop), so it is info, not a
# warning. The keeper polls rather than exiting, so `supervise` restarts it
# only on a real crash.
KEEPER_INTERVAL_SEC="${GRADUATION_KEEPER_INTERVAL_SEC:-120}"
KEEPER_ARMED=0
if [[ "${GRADUATION_KEEPER_ENABLED:-}" == "1" ]]; then
  if [[ -z "${GRADUATION_KEEPER_SECRET_KEY:-}" ]]; then
    warn "GRADUATION_KEEPER_ENABLED=1 but GRADUATION_KEEPER_SECRET_KEY is unset —"
    warn "the keeper refuses to sign with a personal wallet, so it will NOT start."
    warn "Set it to a dedicated, funded keeper keypair (json array, base58, or path)."
  else
    KEEPER_ARMED=1
  fi
else
  info "graduation keeper: not armed (GRADUATION_KEEPER_ENABLED != 1) — skipping."
  info "  Without it, a curve that reaches the threshold never graduates: there is"
  info "  no on-chain trigger. Arm it wherever the launchpad is actually live."
fi

INDEXER_RUNNING=0
REALTIME_RUNNING=0
ENCODER_RUNNING=0
DEPOSITS_RUNNING=0
INTENTS_RUNNING=0
KEEPER_RUNNING=0

if pgrep -f "scripts/sigma-indexer.ts" >/dev/null 2>&1; then
  INDEXER_RUNNING=1
  warn "an indexer (scripts/sigma-indexer.ts) is already running — SKIPPING it (only ONE indexer instance should run)."
fi

if lsof -nP -iTCP:"$REALTIME_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  REALTIME_RUNNING=1
  warn "something is already listening on :$REALTIME_PORT — SKIPPING realtime (only ONE realtime instance should run)."
fi

# The encoder's PENDING→RENDERING claims are atomic, so doubles are safe for
# data — but one machine only needs one ffmpeg queue.
if pgrep -f "scripts/usdc-deposit-watcher.ts" >/dev/null 2>&1; then
  DEPOSITS_RUNNING=1
  warn "a deposit watcher is already running — SKIPPING it (single writer)."
fi

if pgrep -f "scripts/intent-watcher.ts" >/dev/null 2>&1; then
  INTENTS_RUNNING=1
  warn "an intent watcher is already running — SKIPPING it (single writer)."
fi

if pgrep -f "scripts/encode-clips.ts" >/dev/null 2>&1; then
  ENCODER_RUNNING=1
  warn "an encoder (scripts/encode-clips.ts) is already running — SKIPPING it (one render queue per machine)."
fi

# Two keepers would race on the same launch: graduate() is idempotent on chain
# (the second tx just fails) but init_pool is not free, so a race burns rent
# and fees for nothing.
if pgrep -f "scripts/graduation-keeper.ts" >/dev/null 2>&1; then
  KEEPER_RUNNING=1
  warn "a graduation keeper is already running — SKIPPING it (single writer)."
fi

# ---- startup banner --------------------------------------------------------
cat <<BANNER

  ┌──────────────────────────────────────────────────────────────┐
  │  Sigma sidecar supervisor                                     │
  ├──────────────────────────────────────────────────────────────┤
  │  indexer   -> $( ((INDEXER_RUNNING)) && echo "SKIPPED (already running)" || echo "launching" )
  │  realtime  -> $( ((REALTIME_RUNNING)) && echo "SKIPPED (:$REALTIME_PORT busy)" || echo "launching on :$REALTIME_PORT ($( ((PROD_MODE)) && echo "prod: server/dist" || echo "dev: tsx watch" ))" )
  │  encoder   -> $( ((ENCODER_RUNNING)) && echo "SKIPPED (already running)" || echo "launching" )
  │  keeper    -> $( ((KEEPER_RUNNING)) && echo "SKIPPED (already running)" || { ((KEEPER_ARMED)) && echo "launching (every ${KEEPER_INTERVAL_SEC}s)" || echo "not armed"; } )
  ├──────────────────────────────────────────────────────────────┤
  │  tail logs:   tail -f logs/{indexer,realtime,encode-clips}.log │
  │  stop:        Ctrl-C  (kills ALL children cleanly)            │
  └──────────────────────────────────────────────────────────────┘

BANNER

# An unarmed keeper counts as "nothing left to do" — otherwise this script
# would hang supervising nothing on every machine that does not run one.
KEEPER_SETTLED=$(( KEEPER_RUNNING || ! KEEPER_ARMED ))
if (( INDEXER_RUNNING && REALTIME_RUNNING && ENCODER_RUNNING && DEPOSITS_RUNNING && INTENTS_RUNNING && KEEPER_SETTLED )); then
  warn "all sidecars already running — nothing to supervise. Exiting."
  exit 0
fi

# ---- launch supervised loops ----------------------------------------------
if (( ! INDEXER_RUNNING )); then
  supervise "indexer" "$INDEXER_LOG" "$ROOT_DIR" \
    npm run --silent indexer &
  _pid=$!
  CHILD_PIDS+=("$_pid")
  info "indexer supervisor pid=$_pid → $INDEXER_LOG"
fi

if (( ! REALTIME_RUNNING )); then
  # cwd = server/ so the realtime's `import "dotenv/config"` loads server/.env.
  if (( PROD_MODE )); then
    # Build ONCE, up front: a crash-restart must not rebuild (or race a
    # half-written dist/). A failed build skips realtime loudly rather than
    # supervising a `node dist/index.js` that can only crash-loop.
    # NODE_ENV is set explicitly because the root .env sourced above exports
    # NODE_ENV=development (see .env.example), and children inherit it.
    info "prod mode: building realtime server (server/dist)…"
    if npm ci --prefix "$SERVER_DIR" >>"$REALTIME_LOG" 2>&1 \
       && npm run build --prefix "$SERVER_DIR" >>"$REALTIME_LOG" 2>&1; then
      supervise "realtime" "$REALTIME_LOG" "$SERVER_DIR" \
        env NODE_ENV=production npm run --silent start &
      _pid=$!
      CHILD_PIDS+=("$_pid")
      info "realtime supervisor (prod, server/dist) pid=$_pid → $REALTIME_LOG"
    else
      warn "realtime build FAILED — NOT starting realtime. See $REALTIME_LOG"
    fi
  else
    supervise "realtime" "$REALTIME_LOG" "$SERVER_DIR" \
      npm run --silent dev &
    _pid=$!
    CHILD_PIDS+=("$_pid")
    info "realtime supervisor pid=$_pid → $REALTIME_LOG"
  fi
fi

if (( ! ENCODER_RUNNING )); then
  supervise "encoder" "$ENCODER_LOG" "$ROOT_DIR" \
    npm run --silent encode:clips -- --watch &
  _pid=$!
  CHILD_PIDS+=("$_pid")
  info "encoder supervisor pid=$_pid → $ENCODER_LOG"
fi

# ── MONEY PATH ─────────────────────────────────────────────────────────────
# These two were absent from this script entirely: they ran only when someone
# started them by hand, and died on reboot. A deposit watcher that is not
# running does not fail — it just silently stops crediting money that has
# already arrived on chain.
if (( ! DEPOSITS_RUNNING )); then
  supervise "deposits" "$DEPOSITS_LOG" "$ROOT_DIR" \
    "${WATCHER_ENV[@]}" npm run --silent watch:deposits &
  _pid=$!
  CHILD_PIDS+=("$_pid")
  info "deposit-watcher supervisor pid=$_pid → $DEPOSITS_LOG"
fi

if (( ! INTENTS_RUNNING )); then
  supervise "intents" "$INTENTS_LOG" "$ROOT_DIR" \
    "${WATCHER_ENV[@]}" npm run --silent watch:intents &
  _pid=$!
  CHILD_PIDS+=("$_pid")
  info "intent-watcher supervisor pid=$_pid → $INTENTS_LOG"
fi

# ── GRADUATION KEEPER ──────────────────────────────────────────────────────
# Runs against SOLANA_RPC_URL as inherited from .env — NOT the mainnet override
# the money watchers get. That is deliberate: the launchpad and DEX programs
# are deployed to DEVNET, and the keeper's own preflight refuses to start if
# they are absent on whatever cluster it is pointed at.
if (( KEEPER_ARMED && ! KEEPER_RUNNING )); then
  supervise "keeper" "$KEEPER_LOG" "$ROOT_DIR" \
    npm run --silent graduate:keeper -- --execute --interval "$KEEPER_INTERVAL_SEC" &
  _pid=$!
  CHILD_PIDS+=("$_pid")
  info "graduation-keeper supervisor pid=$_pid → $KEEPER_LOG"
fi

info "supervising ${#CHILD_PIDS[@]} sidecar(s). Ctrl-C to stop."

# Wait on all loop subshells. `wait` returns when signalled → trap runs.
wait
