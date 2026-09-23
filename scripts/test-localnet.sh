#!/usr/bin/env bash
# Run the Anchor integration suites against a local validator.
#
# ── WHY THIS EXISTS AND `anchor test` DOES NOT WORK ──────────────────────────
# `initialize_config` in sigma-launchpad, sigma-dex, bounty-escrow and
# prediction-escrow is gated on the BPF UPGRADE AUTHORITY:
#
#     constraint = program_data.upgrade_authority_address == Some(payer.key())
#
# That gate is the reason the config PDA is not claimable by whoever calls first
# after a fresh deploy. It is correct and must stay.
#
# `anchor test` starts the validator with `--bpf-program <id> <so>`, which loads
# the program with upgrade authority `11111111111111111111111111111111` — i.e.
# NONE. So `program_data.upgrade_authority_address` is not the payer, every
# suite dies in its `before` hook with `Unauthorized` (error 6002), and ZERO
# tests run. Verified against Anchor 0.31.1: its binary has no
# `--upgradeable-program` code path at all, so no Anchor.toml setting fixes it.
#
# `--upgradeable-program <id> <so> <authority>` is the flag that does, and it
# takes the authority explicitly. tests/bounty-escrow.test.ts has carried these
# instructions in a header comment since it was written; this script is that
# comment, executable, for every suite at once.
#
# Usage:
#   ./scripts/test-localnet.sh                       # all suites
#   ./scripts/test-localnet.sh tests/big-red.ts      # one file
#   BIGRED_FIRING=1 ./scripts/test-localnet.sh       # + graduate → migrate → fire
#
# Env:
#   SKIP_BUILD=1   reuse target/deploy/*.so instead of running `anchor build`
#   KEEP_VALIDATOR=1  leave the validator running afterwards (for debugging)

set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$HOME/.cargo/bin:$PATH"

say()  { printf '%s\n' "$*"; }
step() { printf '\n══ %s\n' "$*"; }
die()  { printf '\n✗ %s\n' "$*" >&2; exit 1; }

for b in solana solana-keygen solana-test-validator npx; do
  command -v "$b" >/dev/null 2>&1 || die "$b not on PATH"
done

WALLET="${ANCHOR_WALLET:-$HOME/.config/solana/id.json}"
[ -f "$WALLET" ] || die "no wallet at $WALLET"
AUTHORITY="$(solana-keygen pubkey "$WALLET")"

# Every program a suite touches. The authority is the SAME wallet the tests use
# as provider, which is the whole point.
#
# ⚠️ THE IDS ARE DERIVED FROM THE IDL, NOT LISTED HERE. They used to be four
# hardcoded literals, and that is a second source of truth that must agree with
# four `declare_id!`s nothing checks. It broke exactly that way: the launchpad's
# declare_id moved to the v2 address for the devnet deploy, this list still said
# the v1 address, so the validator loaded the binary at v1 while the TypeScript
# client — which reads the IDL — sent to v2 and got "Attempt to load a program
# that does not exist" in the before-all hook. Neither `cargo check` nor
# `verify:all` can see that; only this suite can, and only if its ids follow the
# build instead of restating it.


step "0 · build"
if [ "${SKIP_BUILD:-0}" = "1" ]; then
  say "   SKIP_BUILD=1 — reusing target/deploy/*.so"
else
  anchor build >/dev/null 2>&1 || die "anchor build failed (re-run with SKIP_BUILD=1 to use existing artifacts)"
  say "   ✓ anchor build"
fi

# ⚠️ AFTER the build, never before: these ids are read out of the IDLs the
# build just wrote. Deriving them first would read a stale IDL and load the
# binaries at last build's addresses — a silent version skew rather than an
# error.
PROGRAM_NAMES=(sigma_launchpad sigma_dex bounty_escrow prediction_escrow)
PROGRAMS=()
for NAME in "${PROGRAM_NAMES[@]}"; do
  IDL="target/idl/${NAME}.json"
  [ -f "$IDL" ] || die "missing $IDL — run \`anchor build\` first"
  PID="$(node -e "process.stdout.write(require('./$IDL').address || '')")"
  [ -n "$PID" ] || die "$IDL has no \`address\` field — cannot derive the program id"
  PROGRAMS+=("${PID}|target/deploy/${NAME}.so")
done

ARGS=(--reset --quiet --ledger "$REPO/.anchor/test-ledger")
for e in "${PROGRAMS[@]}"; do
  ID="${e%%|*}"; SO="${e##*|}"
  [ -f "$SO" ] || die "missing $SO — run \`anchor build\` first"
  ARGS+=(--upgradeable-program "$ID" "$SO" "$AUTHORITY")
done

step "1 · validator"
pkill -f solana-test-validator >/dev/null 2>&1 && sleep 2
solana-test-validator "${ARGS[@]}" >"$REPO/.anchor/validator.log" 2>&1 &
VALIDATOR_PID=$!
cleanup() {
  if [ "${KEEP_VALIDATOR:-0}" = "1" ]; then
    say ""; say "KEEP_VALIDATOR=1 — validator left running (pid $VALIDATOR_PID)"
  else
    kill "$VALIDATOR_PID" >/dev/null 2>&1
    wait "$VALIDATOR_PID" 2>/dev/null
  fi
}
trap cleanup EXIT

for i in $(seq 1 45); do
  solana -u http://127.0.0.1:8899 cluster-version >/dev/null 2>&1 && break
  kill -0 "$VALIDATOR_PID" 2>/dev/null || die "validator died on startup — see .anchor/validator.log"
  sleep 1
  [ "$i" = "45" ] && die "validator did not come up in 45s — see .anchor/validator.log"
done
say "   ✓ up at http://127.0.0.1:8899 (pid $VALIDATOR_PID)"
say "   upgrade authority on all ${#PROGRAMS[@]} programs: $AUTHORITY"

step "2 · authority gate precondition"
# Assert the thing that silently broke `anchor test`. If this check ever fails,
# every suite is about to die in its `before` hook with a confusing Unauthorized
# and the cause will not be in the test output.
FAILED=0
for e in "${PROGRAMS[@]}"; do
  ID="${e%%|*}"
  GOT="$(solana -u http://127.0.0.1:8899 program show "$ID" 2>/dev/null | awk '/^Authority:/{print $2}')"
  if [ "$GOT" = "$AUTHORITY" ]; then
    say "   ✓ ${ID:0:8}… authority is the provider wallet"
  else
    say "   ✗ ${ID:0:8}… authority is '${GOT:-<none>}', expected $AUTHORITY"
    FAILED=1
  fi
done
[ "$FAILED" = "0" ] || die "programs are not upgradeable by the provider wallet; initialize_config would reject every suite"

step "3 · suite"
TARGET=("$@")
FULL_RUN=0
[ ${#TARGET[@]} -eq 0 ] && { TARGET=('tests/**/*.ts'); FULL_RUN=1; }
[ "${BIGRED_FIRING:-0}" = "1" ] && say "   BIGRED_FIRING=1 — firing suites ENABLED (graduate → migrate → execute_big_red)"
ANCHOR_PROVIDER_URL="http://127.0.0.1:8899" ANCHOR_WALLET="$WALLET" \
  npx mocha --require tsx/cjs -t 1000000 "${TARGET[@]}"
RC=$?

# ── Record WHICH IDS THIS RUN VALIDATED ──────────────────────────────────────
# verify-localnet-freshness.ts compares the current declare_id!s against this
# stamp and goes red when they differ. That is the permanent fix for the gap
# that produced two regressions in one deploy: `declare_id!` moved, neither
# `cargo check` nor `verify:all` could see it, and the only suite that could was
# not re-run.
#
# ⚠️ ONLY ON SUCCESS, AND ONLY ON A FULL RUN. A stamp from a failing suite would
# certify nothing, and a stamp from `test-localnet.sh tests/one-file.ts` would
# claim the whole suite validated those ids when one file did. FULL_RUN is set
# above from whether any target was passed.
if [ "$RC" = "0" ] && [ "$FULL_RUN" = "1" ]; then
  {
    printf '{\n'
    printf '  "validatedAt": "%s",\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '  "fullSuite": true,\n'
    printf '  "programs": {\n'
    LAST=$(( ${#PROGRAM_NAMES[@]} - 1 ))
    for i in "${!PROGRAM_NAMES[@]}"; do
      N="${PROGRAM_NAMES[$i]}"
      PID="$(node -e "process.stdout.write(require('./target/idl/${N}.json').address||'')")"
      if [ "$i" -eq "$LAST" ]; then printf '    "%s": "%s"\n' "$N" "$PID"
      else printf '    "%s": "%s",\n' "$N" "$PID"; fi
    done
    printf '  }\n}\n'
  } > "$REPO/scripts/localnet-validated.json"
  say "   ✓ stamped scripts/localnet-validated.json"
elif [ "$RC" = "0" ]; then
  say "   ····  partial run — NOT stamping (verify:localnet-freshness still reads the last full run)"
fi

say ""
[ "$RC" = "0" ] && say "✓ suite passed" || say "✗ suite failed (exit $RC) — validator log: .anchor/validator.log"
exit $RC
