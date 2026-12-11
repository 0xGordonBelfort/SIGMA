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
#   LOCALNET_PORT=18899  run on an ALTERNATE RPC port — see the block below the
#                  lock. A second checkout on the same host (a .claude/worktrees/…
#                  worktree) gets its own validator, faucet, gossip port, ledger
#                  and lock, and never touches the default one.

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

# ── AN ALTERNATE PORT IS A SECOND VALIDATOR, NOT A SHARED ONE ────────────────
# The lock below is keyed to the RPC port (scripts/lib/localnet-lock.mjs reads
# LOCALNET_PORT), so two ports are two locks and two checkouts can run at once —
# each with its OWN validator, faucet, gossip port, dynamic port range and
# ledger. Exported here, BEFORE the lock is taken, so the lock file and the
# validator agree on which port they are about.
#
# ⚠️ ON A NON-DEFAULT PORT THIS SCRIPT NEVER TOUCHES A VALIDATOR IT DID NOT
# START. The default path may `pkill` every validator on the host because the
# 8899 lock proves the survivor is an orphan; that proof says nothing about a
# validator on another port, which belongs to whoever holds THAT lock. The
# orphan sweep on an alternate port is therefore by port, never by name.
RPC_PORT="${LOCALNET_PORT:-8899}"
case "$RPC_PORT" in
  ''|*[!0-9]*) die "LOCALNET_PORT must be a port number (got '$RPC_PORT')" ;;
esac
export LOCALNET_PORT="$RPC_PORT"
RPC_URL="http://127.0.0.1:${RPC_PORT}"

# ── EXCLUSIVE, MACHINE-GLOBAL, AND TAKEN BEFORE ANYTHING DESTRUCTIVE ─────────
# ⚠️ THE `pkill` BELOW IS WHY THIS HAS TO COME FIRST.
# This script used to open by killing every solana-test-validator on the host
# with no lock at all. Two checkouts on one machine — a repo plus a
# .claude/worktrees/… worktree, which is the ordinary state whenever a
# background task is running — then did this to each other:
#
#   1. run A starts its validator on 127.0.0.1:8899
#   2. run B starts, pkills A's validator, starts its own
#   3. A's client keeps talking to :8899 and is now querying B'S LEDGER
#
# MEASURED 2026-09-25: 17 of 60 specs failed, every one `ConstraintAddress` on
# `treasury`, because the other worktree's config PDA names a different random
# treasury. The error named an account that was not the problem. The reverse
# direction is worse: a run whose specs happen to PASS against the wrong ledger
# reaches the stamp below and certifies that the full suite validated these
# program ids, which verify-localnet-freshness then reports as green.
#
# The lock is keyed to PORT 8899 ON THIS HOST, not to a path in one checkout —
# a repo-relative lock would not exclude a sibling worktree, which is exactly
# the case that broke. Implementation is scripts/lib/exclusive-lock.mjs, which
# already carries the scars (a TOCTOU create, a stale window that stole locks
# from LIVE owners, a torn pid read, an unconditional steal that let five
# processes hold one lock); a second lock written in bash would be a second
# source of truth about the hardest logic in the repo.
#
# The holder pid is THIS SHELL ($$), so liveness tracks the suite run and not
# the short-lived node process that creates the file.
LOCK_HELD=0
cleanup() {
  if [ -n "${VALIDATOR_PID:-}" ]; then
    if [ "${KEEP_VALIDATOR:-0}" = "1" ]; then
      say ""; say "KEEP_VALIDATOR=1 — validator left running (pid $VALIDATOR_PID)"
    else
      kill "$VALIDATOR_PID" >/dev/null 2>&1
      wait "$VALIDATOR_PID" 2>/dev/null
    fi
  fi
  # Released on EVERY exit path, including the `die`s between here and the
  # validator start — otherwise a failed prereq would leave the host locked for
  # the full 45-minute stale window.
  [ "$LOCK_HELD" = "1" ] && node "$REPO/scripts/lib/localnet-lock.mjs" release "$$" || true
}
trap cleanup EXIT

node "$REPO/scripts/lib/localnet-lock.mjs" acquire "$$" || exit 1
LOCK_HELD=1
say "   ✓ holding the localnet lock ($(node "$REPO/scripts/lib/localnet-lock.mjs" path))"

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
# ⚠️ THE BUILD LOG IS KEPT, AND A FRAME OVERFLOW FAILS THE RUN.
# This was `anchor build >/dev/null 2>&1`, and there was no frame check anywhere
# in this file. cargo-build-sbf reports a stack-frame overflow as an `Error:`
# line and STILL EXITS 0 —
#
#   "Swap::try_accounts overflows the maximum allowed frame space by accessing
#    an offset 576 bytes greater than the maximum of 4096. Estimated function
#    frame size: 4672 bytes. Exceeding the maximum stack offset may cause
#    UNDEFINED BEHAVIOR during execution."
#
# — so `|| die` cannot see it and the redirect threw away the only evidence.
# That undefined behaviour is not abstract: it surfaced once as
# ConstraintTokenOwner on an account that was not the problem, with an owner
# whose first 24 bytes matched the right pubkey and whose last 8 were a
# neighbouring stack slot. It cost about a day.
#
# Every "frame checked" claim on this branch came from a HUMAN running
# `anchor build > somewhere.log` and grepping it by hand. The one automated path
# that builds was blind. Now it parses the real compiler output, before anything
# discards it, and DIES — a frame overflow is undefined behaviour in a money
# program, not a warning.
BUILD_LOG="$REPO/.anchor/anchor-build.log"
mkdir -p "$REPO/.anchor"
if [ "${SKIP_BUILD:-0}" = "1" ]; then
  say "   SKIP_BUILD=1 — reusing target/deploy/*.so"
  say "   ····  and SKIPPING THE FRAME CHECK with it — it can only read a fresh build"
else
  anchor build >"$BUILD_LOG" 2>&1 || {
    tail -40 "$BUILD_LOG" >&2
    die "anchor build failed (log: $BUILD_LOG; re-run with SKIP_BUILD=1 to use existing artifacts)"
  }
  say "   ✓ anchor build"

  # Matched on the stable half of the message. "overflows the maximum allowed
  # frame space" is cargo-build-sbf's wording; "Exceeding the maximum stack
  # offset" is the follow-on sentence. Either alone is enough to refuse.
  if grep -qE "overflows the maximum allowed frame space|Exceeding the maximum stack offset" "$BUILD_LOG"; then
    say ""
    grep -nE "overflows the maximum allowed frame space|Exceeding the maximum stack offset|Estimated function frame size" "$BUILD_LOG" >&2
    die "BPF STACK FRAME OVERFLOW — the build exited 0 and is NOT safe to run.
     Anchor's generated try_accounts exceeded the 4 KB frame. Box the typed
     accounts in the struct named above (Box<Account<..>> / Box<InterfaceAccount<..>>);
     Signer, Program and UncheckedAccount do not deserialize, so boxing them
     saves nothing. Full log: $BUILD_LOG"
  fi
  say "   ✓ no BPF frame overflow in the build output"

  # sigma_zerocap's unlock-window floor is 3_600 s in every deployable build
  # (audit #10); the localnet suites need the 2 s floor, which only
  # `--features localnet` compiles. Built into .anchor/localnet-deploy — NEVER
  # target/deploy, whose .so is committed, fingerprinted and deployed.
  cargo build-sbf --manifest-path "$REPO/programs/sigma-zerocap/Cargo.toml" \
    --features localnet --sbf-out-dir "$REPO/.anchor/localnet-deploy" >>"$BUILD_LOG" 2>&1 || {
    tail -40 "$BUILD_LOG" >&2
    die "sigma_zerocap localnet build failed (log: $BUILD_LOG)"
  }
  say "   ✓ sigma_zerocap rebuilt with --features localnet (2 s window floor) → .anchor/localnet-deploy"
fi

# ⚠️ AFTER the build, never before: these ids are read out of the IDLs the
# build just wrote. Deriving them first would read a stale IDL and load the
# binaries at last build's addresses — a silent version skew rather than an
# error.
# sigma_bagwork is here for the same reason sigma_paperhands and sigma_gold are:
# it is a TRANSFER HOOK, so Token-2022 invokes it inside every transfer of a
# Bagwork mint. A validator without it loaded does not fail in bagwork.ts's own
# specs — it fails inside the token program on the first transfer, naming an
# account that does not exist rather than a missing program.
# sigma_nft_royalty joined 2026-10-18, when the founder's three reserved steps
# (tests/sigma-nft-royalty.test.ts header) were done: its keypair is kept in
# ~/.sigma-keys/, Anchor.toml and declare_id! carry its id, and the build writes
# its IDL. Before that its suite skipped on the missing IDL; without it here the
# suite would run against a validator that never loaded the program.
# sigma_zerocap joined 2026-11-06 (Zero Capital): the launchpad's
# create_launch_zerocap CPIs it, so a validator without it fails inside the
# create with "program does not exist" rather than in zerocap.ts's own specs.
# sigma_nft_auction joined 2026-11-14 (docs/auction-settlement-scope-2026-11-14.md):
# it CPIs mpl-core for custody and delivery and pays into sigma_nft_royalty, so
# both of those must be on the same validator. mpl-core is not ours: it is loaded
# below from tests/fixtures/mpl_core.so, a `solana program dump` of the devnet
# build the app mints against (2026-11-14, sha256 7e033fd2…67cf7).
# sigma_fee_sharing joined 2026-11-15 (fee sharing): it CPIs the launchpad's
# hand_over_creator_fees and both venues' claim_fee_vault, and the launchpad and
# the DEX pin its id, so tests/fee-sharing.ts needs all three on one validator.
PROGRAM_NAMES=(sigma_launchpad sigma_dex bounty_escrow prediction_escrow sigma_marketing sigma_paperhands sigma_gold sigma_bagwork sigma_nft_royalty sigma_zerocap sigma_nft_auction sigma_fee_sharing)
PROGRAMS=()
for NAME in "${PROGRAM_NAMES[@]}"; do
  IDL="target/idl/${NAME}.json"
  [ -f "$IDL" ] || die "missing $IDL — run \`anchor build\` first"
  PID="$(node -e "process.stdout.write(require('./$IDL').address || '')")"
  [ -n "$PID" ] || die "$IDL has no \`address\` field — cannot derive the program id"
  SO_PATH="target/deploy/${NAME}.so"
  if [ "$NAME" = "sigma_zerocap" ]; then
    if [ -f ".anchor/localnet-deploy/${NAME}.so" ]; then
      SO_PATH=".anchor/localnet-deploy/${NAME}.so"
    else
      say "   ⚠ no .anchor/localnet-deploy/${NAME}.so (SKIP_BUILD?) — loading target/deploy's; a default build floors the unlock window at 3_600 s and the zerocap suites' 2 s windows will be refused"
    fi
  fi
  PROGRAMS+=("${PID}|${SO_PATH}")
done

ARGS=(--reset --quiet --ledger "$REPO/.anchor/test-ledger" --rpc-port "$RPC_PORT")
if [ "$RPC_PORT" != "8899" ]; then
  # Every port the validator binds must move with the RPC port, or the second
  # validator collides with the first on the defaults (faucet 9900, gossip,
  # and the TPU/TVU sockets it picks from the dynamic range). Websocket is
  # RPC+1 by convention; the rest are laid out above it, outside the dynamic
  # range so nothing it picks can land on them.
  ARGS+=(
    --faucet-port "$((RPC_PORT + 1001))"
    --gossip-port "$((RPC_PORT + 1002))"
    --dynamic-port-range "$((RPC_PORT + 100))-$((RPC_PORT + 900))"
  )
fi
for e in "${PROGRAMS[@]}"; do
  ID="${e%%|*}"; SO="${e##*|}"
  [ -f "$SO" ] || die "missing $SO — run \`anchor build\` first"
  ARGS+=(--upgradeable-program "$ID" "$SO" "$AUTHORITY")
done
# Third-party programs at their real ids, not upgradeable by us (no init gate to
# satisfy). Metaplex Core: custody and delivery for sigma_nft_auction.
MPL_CORE_ID="CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d"
[ -f tests/fixtures/mpl_core.so ] || die "missing tests/fixtures/mpl_core.so"
ARGS+=(--bpf-program "$MPL_CORE_ID" tests/fixtures/mpl_core.so)

step "1 · validator"
# Safe ONLY because we hold the lock: with exclusion established, any validator
# still listening is an orphan from a run that died, not a live peer's.
if [ "$RPC_PORT" = "8899" ]; then
  pkill -f solana-test-validator >/dev/null 2>&1 && sleep 2
else
  # The 18899 lock says nothing about a validator on 8899 — so only what is
  # LISTENING ON OUR PORT is an orphan. A validator on any other port is a
  # live peer's and is left alone.
  ORPHANS="$(lsof -ti "tcp:${RPC_PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "$ORPHANS" ]; then
    say "   · killing orphan(s) on :${RPC_PORT}: $(printf '%s ' $ORPHANS)"
    kill $ORPHANS >/dev/null 2>&1; sleep 2
  fi
fi
solana-test-validator "${ARGS[@]}" >"$REPO/.anchor/validator.log" 2>&1 &
VALIDATOR_PID=$!
# cleanup() and its trap are installed with the lock, above — one handler for
# both, so there is no window where the validator is running untrapped and no
# second definition to drift from the first.

for i in $(seq 1 45); do
  solana -u "$RPC_URL" cluster-version >/dev/null 2>&1 && break
  kill -0 "$VALIDATOR_PID" 2>/dev/null || die "validator died on startup — see .anchor/validator.log"
  sleep 1
  [ "$i" = "45" ] && die "validator did not come up in 45s — see .anchor/validator.log"
done
say "   ✓ up at $RPC_URL (pid $VALIDATOR_PID)"
say "   upgrade authority on all ${#PROGRAMS[@]} programs: $AUTHORITY"

step "2 · authority gate precondition"
# Assert the thing that silently broke `anchor test`. If this check ever fails,
# every suite is about to die in its `before` hook with a confusing Unauthorized
# and the cause will not be in the test output.
FAILED=0
for e in "${PROGRAMS[@]}"; do
  ID="${e%%|*}"
  GOT="$(solana -u "$RPC_URL" program show "$ID" 2>/dev/null | awk '/^Authority:/{print $2}')"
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
# ⚠️ THERE ARE TWO SPEC GATES, NOT ONE, AND ONLY ONE USED TO BE ANNOUNCED OR
#    STAMPED. `MARKETING_GRADUATION=1` gates nine specs: the hooked
#    graduate → init_pool → migrate path, an AMM buy carrying the hook's
#    accounts, the free-20% sell on the AMM (the rule follows the wallet, not
#    the venue), and Big Red firing on a hooked pool. For three consecutive
#    rounds a full run was read as complete because `firingSuites` said true
#    while those nine never ran, and they were repeatedly mis-reported as
#    "clock-dependent" — they are not. Both gates are announced here and both
#    are recorded in the stamp, so total coverage can never again be inferred
#    from one of them.
[ "${MARKETING_GRADUATION:-0}" = "1" ] && say "   MARKETING_GRADUATION=1 — graduation suites ENABLED (hooked graduate → migrate → AMM)"
for _gate in BIGRED_FIRING MARKETING_GRADUATION; do
  eval "_gate_val=\${$_gate:-0}"
  [ "$_gate_val" = "1" ] || say "   ${_gate}=0 — the specs behind it report PENDING, not pass"
done
# MOCHA_GREP narrows a run to matching specs (mocha --grep) — for driving one
# new spec red, then green, without paying for the whole suite each time. A
# narrowed run is a PARTIAL run whatever the target list says, so it can never
# stamp: the stamp certifies the full suite and nothing less.
GREP_ARGS=()
if [ -n "${MOCHA_GREP:-}" ]; then
  GREP_ARGS=(--grep "$MOCHA_GREP")
  FULL_RUN=0
  say "   MOCHA_GREP=${MOCHA_GREP} — partial run, will not stamp"
fi
# Tee'd, because the stamp below has to record WHAT RAN and mocha is the only
# thing that knows. Grepping the log is not a style choice: `describe.skip`
# blocks report as pending, and pending specs are invisible to $? .
SUITE_LOG="$(mktemp -t sigma-suite)"
# `${GREP_ARGS[@]+"${GREP_ARGS[@]}"}`: an EMPTY array under `set -u` is an
# "unbound variable" on bash 3.2 (macOS /bin/bash); this idiom expands to
# nothing there and to the flags everywhere else.
ANCHOR_PROVIDER_URL="$RPC_URL" ANCHOR_WALLET="$WALLET" \
  npx mocha --require tsx/cjs -t 1000000 ${GREP_ARGS[@]+"${GREP_ARGS[@]}"} "${TARGET[@]}" 2>&1 | tee "$SUITE_LOG"
RC=${PIPESTATUS[0]}
PASSING="$(sed -n 's/^[[:space:]]*\([0-9]\{1,\}\) passing.*/\1/p' "$SUITE_LOG" | tail -1)"
PENDING="$(sed -n 's/^[[:space:]]*\([0-9]\{1,\}\) pending.*/\1/p' "$SUITE_LOG" | tail -1)"
PASSING="${PASSING:-0}"
PENDING="${PENDING:-0}"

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
# ⚠️ AND ONLY IF THE VALIDATOR WE STARTED IS STILL THE ONE THAT ANSWERED.
# The lock makes a concurrent run unable to kill ours, but it cannot make our
# validator immortal — it can still die to an OOM, a crash, or somebody's manual
# pkill. If that happens the client silently fails over to nothing (or to a
# validator someone started by hand), and a suite that still reported RC=0 would
# stamp a certification about a machine state that no longer existed.
#
# `kill -0` delivers nothing and only asks "is this pid still there". A recycled
# pid reads as alive, which is the safe direction here: the alternative is
# refusing to stamp a run that was in fact fine.
VALIDATOR_ALIVE=1
kill -0 "$VALIDATOR_PID" 2>/dev/null || VALIDATOR_ALIVE=0

if [ "$RC" = "0" ] && [ "$FULL_RUN" = "1" ] && [ "$VALIDATOR_ALIVE" = "0" ]; then
  say ""
  say "   ✗ REFUSING TO STAMP: the suite reported success but the validator we"
  say "     started (pid $VALIDATOR_PID) is gone. Something killed it mid-run, so"
  say "     these results describe a machine state that no longer exists."
  say "     scripts/localnet-validated.json is UNCHANGED — re-run the suite."
  RC=1
fi

if [ "$RC" = "0" ] && [ "$FULL_RUN" = "1" ]; then
  {
    printf '{\n'
    printf '  "validatedAt": "%s",\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    # ⚠️ "fullSuite" MEANT "no file argument was passed", WHICH IS NOT THE SAME AS
    #    "every spec ran". tests/big-red.ts:86 is `RUN_FIRING ? describe :
    # describe.skip`, so without BIGRED_FIRING=1 twelve specs — the whole
    # graduate -> migrate -> execute_big_red path, the only runtime coverage Big
    # Red has — report as PENDING and the stamp still said fullSuite: true.
    # verify-localnet-freshness then asserted a full run had certified the ids.
    #
    # The counts are recorded rather than folded into the boolean, because the
    # boolean cannot say which specs were absent. A reader of this file, and the
    # freshness gate, can now see it.
    printf '  "fullSuite": true,\n'
    printf '  "firingSuites": %s,\n' "$([ "${BIGRED_FIRING:-0}" = "1" ] && echo true || echo false)"
    # Recorded alongside firingSuites because these are two INDEPENDENT gates:
    # a stamp carrying firingSuites:true told three rounds of readers the run
    # was complete while the nine MARKETING_GRADUATION specs sat pending.
    printf '  "graduationSuites": %s,\n' "$([ "${MARKETING_GRADUATION:-0}" = "1" ] && echo true || echo false)"
    printf '  "passingSpecs": %s,\n' "$PASSING"
    printf '  "pendingSpecs": %s,\n' "$PENDING"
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
  if [ "$PENDING" = "0" ]; then
    say "   ✓ stamped scripts/localnet-validated.json ($PASSING passing, 0 pending)"
  else
    say "   ✓ stamped scripts/localnet-validated.json ($PASSING passing, $PENDING PENDING)"
    # Name only the gates actually OFF. The old line read
    # "BIGRED_FIRING=1 — set it to 1 to ..." when the flag was already 1,
    # which reads as a diagnosis and is not one: it is printed for ANY pending
    # count, including the clock-bound specs no flag can reach. That wording
    # is how nine MARKETING_GRADUATION specs were taken for clock-bound ones
    # across three rounds.
    _off=""
    [ "${BIGRED_FIRING:-0}" = "1" ] || _off="BIGRED_FIRING=1"
    if [ "${MARKETING_GRADUATION:-0}" != "1" ]; then
      [ -n "$_off" ] && _off="$_off MARKETING_GRADUATION=1" || _off="MARKETING_GRADUATION=1"
    fi
    if [ -n "$_off" ]; then
      say "     • $PENDING pending. Some are gated OFF — re-run with: $_off"
    else
      say "     • $PENDING pending with BOTH gates ON, so these are the specs no"
      say "       validator can reach (clock-dependent, or a state now unconstructible)."
      say "       Each names its reason in its own title and where it is pinned."
    fi
  fi
elif [ "$RC" = "0" ]; then
  say "   ····  partial run — NOT stamping (verify:localnet-freshness still reads the last full run)"
fi

say ""
[ "$RC" = "0" ] && say "✓ suite passed" || say "✗ suite failed (exit $RC) — validator log: .anchor/validator.log"
exit $RC
