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

# ── ⚠️ THIS WAS A HARDCODED BAND, AND A BAND IS NOT A GUARD ─────────────────
# It read `v > 9 && v < 12` against a comment saying "Expected ~10.43 SOL for the
# five at 1x". The binaries grew and the real figure reached 12.8343, so the check
# went red for a reason that was not a defect. The tempting repair is to widen the
# band — and that is exactly how it stops guarding: a range loose enough to absorb
# two years of growth is loose enough to absorb the regression it exists to catch.
#
# So DERIVE it. The expected total is computed here from the real .so sizes on
# disk, with `solana rent` as the rent authority — a DIFFERENT tool from the
# script's own node/https helper, asking the same chain, so this is a second
# opinion rather than a restatement.
#
# ── WHAT IS DERIVED vs WHAT IS PINNED, because they are different things ─────
#   · SIZES are derived. They change legitimately every time a program grows, and
#     nothing should have to be edited when they do.
#   · The FEE POLICY (5.3 lamports/byte + 100k) is PINNED here on purpose. It is
#     a judgement call, measured once over a real deploy window, and a silent
#     change to it should turn this red so the change is deliberate. Same shape
#     as verify-launchpad-id-parity §B: one authority, restatements checked.
#
# The program list is read out of the script's OWN WHITELIST rather than copied,
# so this test cannot hold a stale idea of which five programs are deploying.
NEEDSOL=$(printf '%s' "$NEEDLINE" | grep -oE '[0-9]+\.[0-9]+' | head -1)
RPC_T="${RPC:-https://api.mainnet-beta.solana.com}"
rent_l() { solana rent "$1" --url "$RPC_T" --lamports 2>/dev/null | grep -oE '[0-9]+' | head -1; }
isnum() { case "${1:-}" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }

P36=$(rent_l 36)
EXPECT=0; BYTES=0; DERIVED=1; WHY=""
isnum "$P36" || { DERIVED=0; WHY="solana rent could not reach $RPC_T"; }
if [ "$DERIVED" = "1" ]; then
  while IFS='|' read -r _N _D _SO _I _O; do
    [ -n "$_SO" ] || continue
    if [ ! -f "$REPO/$_SO" ]; then DERIVED=0; WHY="$_SO is not built"; break; fi
    _SZ=$(wc -c <"$REPO/$_SO" | tr -d ' ')
    _PD=$(rent_l $((45 + _SZ)))
    if ! isnum "$_PD"; then DERIVED=0; WHY="rent lookup failed for $_N"; break; fi
    EXPECT=$((EXPECT + _PD + P36)); BYTES=$((BYTES + _SZ))
  done <<EOF
$(sed -n '/^WHITELIST=(/,/^)/p' "$SCRIPT" | grep -oE '"[^"]+"' | tr -d '"')
EOF
fi

if [ "$DERIVED" = "1" ] && [ "$BYTES" -gt 0 ]; then
  EXPECT=$((EXPECT + (BYTES * 53) / 10 + 100000))
  EXPSOL=$(awk -v l="$EXPECT" 'BEGIN{printf "%.4f", l/1000000000}')
  if [ "$NEEDSOL" = "$EXPSOL" ]; then
    ok "total $NEEDSOL SOL matches the figure derived from the real .so sizes ($BYTES bytes)"
  else
    bad "total ${NEEDSOL:-<none>} SOL != $EXPSOL derived from $BYTES bytes of .so across the WHITELIST.
       Rent came from \`solana rent\` against $RPC_T, fees from the pinned 5.3 lamports/byte + 100k.
       A gap here is step 3 sizing something differently — e.g. --max-len headroom back on the
       buffer path, which would roughly double it — NOT rent drift, which this figure tracks."
  fi
else
  # NOT a silent skip: a derivation that could not run is its own outcome, and
  # saying nothing here is indistinguishable from saying it passed.
  bad "could not derive the expected total ($WHY) — this check proved NOTHING about ${NEEDSOL:-<none>} SOL"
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
