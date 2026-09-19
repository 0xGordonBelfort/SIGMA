#!/usr/bin/env bash
#
# test-mainnet-deploy-gate.sh — regression test for mainnet-deploy.sh step 3.
#
# THE BUG THIS EXISTS TO CATCH: the funding gate used to compute each program's
# rent with a node helper that printed 0 on ANY error:
#
#     r.on('error',()=>console.log(0));
#
# so an unreachable RPC made NEED=0, `HAVE < NEED` was false, and the gate
# printed "✓ funded" and proceeded to upload buffers. A funding check that
# cannot reach the chain reported success. It must refuse instead.
#
# It also summed only programdata rent, omitting the five 36-byte program
# accounts (833,120 lamports each) and all transaction fees — green-lighting a
# start ~0.0042 SOL short of rent alone.
#
# This test NEVER signs anything: CONFIRM is never set, so mainnet-deploy.sh
# stays in dry-run, and case 1 dies at step 3 long before step 9.
#
# Usage:  ./scripts/test-mainnet-deploy-gate.sh
# Exit:   0 all pass, 1 any failure.
#
set -uo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT="$REPO/scripts/mainnet-deploy.sh"
PASS=0; FAIL=0

ok()   { printf '  ✓ %s\n' "$*"; PASS=$((PASS+1)); }
bad()  { printf '  ✗ %s\n' "$*"; FAIL=$((FAIL+1)); }
head_() { printf '\n══ %s\n' "$*"; }

command -v solana >/dev/null 2>&1 || {
  echo "solana not on PATH — export PATH=\"\$HOME/.cargo/bin:\$HOME/.local/share/solana/install/active_release/bin:\$PATH\""
  exit 2
}

# ── Case 1: unreachable RPC must FAIL CLOSED ────────────────────────────────
# The host must contain "mainnet" to clear step 2's cluster check, and must not
# resolve, so every rent lookup fails.
head_ "case 1 · unreachable RPC → must refuse"
OUT1=$(RPC="https://mainnet-beta.invalid.test" bash "$SCRIPT" 2>&1); RC1=$?

if [ "$RC1" -ne 0 ]; then ok "exited non-zero ($RC1)"; else bad "exited 0 — the gate passed with an unreachable RPC"; fi

if printf '%s' "$OUT1" | grep -q 'FAILED CLOSED'; then
  ok "said FAILED CLOSED"
else
  bad "no FAILED CLOSED message"
fi

if printf '%s' "$OUT1" | grep -q '✓ funded'; then
  bad "PRINTED '✓ funded' WITH AN UNREACHABLE RPC — this is the original bug"
else
  ok "never printed '✓ funded'"
fi

if printf '%s' "$OUT1" | grep -qE 'TOTAL REQUIRED: +0\.0000'; then
  bad "computed a zero requirement — the helper is still swallowing errors"
else
  ok "did not compute a zero requirement"
fi

if printf '%s' "$OUT1" | grep -q '4 · fresh mainnet keypairs'; then
  bad "reached step 4 — it should have halted at step 3"
else
  ok "halted before step 4 (no keypairs generated)"
fi

# ── Case 2: real RPC must compute a real requirement ────────────────────────
# Positive control: proves the gate is not simply always dying, which would
# make case 1 vacuous.
head_ "case 2 · real mainnet RPC → must compute a real requirement"
OUT2=$(bash "$SCRIPT" 2>&1); RC2=$?

NEEDLINE=$(printf '%s' "$OUT2" | grep 'TOTAL REQUIRED:' | head -1)
if [ -n "$NEEDLINE" ]; then ok "computed a total: ${NEEDLINE#*TOTAL REQUIRED:}"; else bad "no TOTAL REQUIRED line"; fi

# Expected ~10.43 SOL for the five at 1x. Accept 9-12 to allow for rent-rate
# drift without accepting a 20.85 (2x) or 0.00 (broken) answer.
NEEDSOL=$(printf '%s' "$NEEDLINE" | grep -oE '[0-9]+\.[0-9]+' | head -1)
if [ -n "$NEEDSOL" ] && awk -v v="$NEEDSOL" 'BEGIN{exit !(v>9 && v<12)}'; then
  ok "total $NEEDSOL SOL is in the expected 1x band (9-12)"
elif [ -n "$NEEDSOL" ] && awk -v v="$NEEDSOL" 'BEGIN{exit !(v>19)}'; then
  bad "total $NEEDSOL SOL looks like the 2x figure — step 3 regressed to --max-len sizing"
else
  bad "total ${NEEDSOL:-<none>} SOL is outside the expected band"
fi

if printf '%s' "$OUT2" | grep -q 'program account'; then
  ok "included program-account rent"
else
  bad "no program-account rent — the omitted 5 x 833,120 lamports is back"
fi

if printf '%s' "$OUT2" | grep -qi 'fees'; then ok "included a fee allowance"; else bad "no fee allowance"; fi

# The wallet is known-underfunded, so a correct gate must say so and, in dry
# run, continue rather than claim funded.
if printf '%s' "$OUT2" | grep -q 'UNDERFUNDED'; then
  ok "correctly reported UNDERFUNDED against the real balance"
elif printf '%s' "$OUT2" | grep -q '✓ funded'; then
  ok "reported funded (wallet has since been topped up past the requirement)"
else
  bad "gave no funding verdict"
fi

# ── Case 3: the script must never sign without CONFIRM ─────────────────────
head_ "case 3 · no CONFIRM → dry run only"
if printf '%s' "$OUT2" | grep -q 'MODE: DRY RUN'; then ok "ran in dry-run mode"; else bad "did not announce dry run"; fi
if printf '%s' "$OUT2" | grep -q 'MODE: LIVE'; then bad "announced LIVE without CONFIRM"; else ok "never went live"; fi

printf '\n══ %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
