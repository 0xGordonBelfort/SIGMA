#!/usr/bin/env bash
#
# verify-deployed-programs.sh — the "dump-and-hash" step.
#
# Dumps the bytecode LIVE at each Sigma program id on a cluster and compares it
# to a fresh local `anchor build`, so you KNOW what is actually deployed before
# trusting it. This is the first move of the devnet spine: the assumption about
# what is (or isn't) deployed is stale, and it decides whether you deploy fresh
# or upgrade in place. It also answers the load-bearing question — is the
# ORIGINAL launchpad id running the original bytecode or the Big Red fork?
#
# READ-ONLY: reads the chain + your local build only. Never deploys or upgrades.
#
# Prereqs: solana CLI, anchor, and sha256sum OR shasum. Run from the repo root.
# Usage:
#   ./scripts/verify-deployed-programs.sh                     # devnet (default)
#   RPC=https://api.mainnet-beta.solana.com ./scripts/verify-deployed-programs.sh
#   SKIP_BUILD=1 ./scripts/verify-deployed-programs.sh        # reuse target/deploy/*.so
#
set -uo pipefail

RPC="${RPC:-https://api.devnet.solana.com}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
DEPLOY_DIR="$REPO/target/deploy"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# ── Prereq gate — HARD FAIL, deliberately ────────────────────────────────────
# The deployed-or-not test below is `if ! solana program show …`. That cannot
# distinguish "this program is absent from the cluster" from "solana is not on
# PATH" — both are a non-zero exit. Without this gate a missing CLI reports
# EVERY program as "✗ NOT DEPLOYED", and the closing guidance then reads as an
# instruction to redeploy all of them. On mainnet that is ~13.7 SOL of redundant
# deploys, or worse, redeploying over live code.
#
# This is not hypothetical: observed 2026-09-13. With solana off PATH all six
# programs reported NOT DEPLOYED; with it on PATH all six reported ✓ MATCHES.
# A verifier that cannot tell a broken environment from a broken deployment is
# worse than no verifier, because it answers confidently either way.
_missing=0
if ! command -v solana >/dev/null 2>&1; then
  echo "✗ prereq missing: solana not on PATH" >&2; _missing=1
fi
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
  echo "✗ prereq missing: neither sha256sum nor shasum on PATH" >&2; _missing=1
fi
if [ "${SKIP_BUILD:-0}" != "1" ] && ! command -v anchor >/dev/null 2>&1; then
  echo "✗ prereq missing: anchor not on PATH (or re-run with SKIP_BUILD=1)" >&2; _missing=1
fi
if [ "$_missing" != "0" ]; then
  {
    echo
    echo "Refusing to run. A missing tool would be reported as 'NOT DEPLOYED' for every"
    echo "program, which is indistinguishable from a genuine absence. Fix PATH first:"
    echo '  export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"'
  } >&2
  exit 2
fi

sha() { # sha256 of stdin → hex
  if command -v sha256sum >/dev/null 2>&1; then sha256sum | awk '{print $1}';
  else shasum -a 256 | awk '{print $1}'; fi
}

# id | human name | candidate .so files (space-separated) to compare against.
#
# Fzxqunrgot… (the launchpad id) has ONE candidate build again. It used to have
# two — `sigma_launchpad.so` and the fork's `sigma_launchpad_bigred.so` — because
# the fork was deployed in place at the launchpad's own id, and the report had to
# say which of the two was live. Phase C (2026-09-21) merged Big Red into
# `sigma-launchpad`, deleted the fork crate, and `anchor build` no longer emits
# `sigma_launchpad_bigred.so` at all. Leaving it listed would have been worse than
# useless: a STALE pre-merge .so sitting in target/deploy from the last fork build
# would still hash-match a pre-merge chain and report ✓ against a binary this repo
# can no longer produce.
#
# The fork's OWN id (Ax1eYH4pVkvv…) is gone from this list for the same reason:
# `anchor build` can no longer produce the binary it would be compared against.
#
# ⚠️ CORRECTED 2026-09-22: an earlier version of this comment said that id "was
# never deployed to any cluster". That is true of MAINNET and false of DEVNET —
# it is live there (644,376 bytes, slot 497860224, ~3.27 SOL of rent, upgrade
# authority 2hBKiR6Rxw…). It is an orphan running retired fork bytecode that
# nothing addresses, not an absence. Dropping it from this list is still right —
# there is no local build to hash it against — but do not read its absence here
# as evidence it does not exist.
#
# .so RESOLUTION: a bare filename resolves under $DEPLOY_DIR ($REPO/target/deploy).
# A token containing "/" resolves against $REPO instead. That is what makes
# diamonds_settlement reachable: it lives in its OWN Anchor workspace
# (src/lib/diamonds/onchain/program), not the root one, so it never appears in
# $REPO/target/deploy and was silently unverifiable before.
#
# ⚠️ sigma_dex_testonly WAS deliberately absent here, and is now deleted outright
# (Phase C). It was a byte-identical copy of sigma-dex differing only in its
# LAUNCHPAD_PROGRAM_ID, and it carried a COPY OF THE REAL DEX'S KEYPAIR so it
# would load at the DEX's own address on localnet. That is why it was never
# allowed near a real cluster: a wrong path did not error, it targeted the live
# DEX. The merge removed its reason to exist; `scripts/mainnet-deploy.sh` still
# names it in FORBIDDEN, which is now a guard against RECREATING it.
# ⚠️ THESE MUST EQUAL scripts/mainnet-deploy.sh's WHITELIST ids (its step 11
# rewrites this list by those ids and halts if one is missing). They were the
# pre-vanity ids (Fzxqunrgot…, 3bEepHPc…, 5a18DpSi…, 4vfxMzoT…) after the
# programs had moved to the mined "…Sigma" ids, so step 11 could never repoint
# them and the deploy stalled after the programs were already live. sigma_gold
# is listed because every v3 mint's transfer hook calls it.
PROGRAMS=(
  "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma|launchpad (Big Red merged in)|sigma_launchpad.so"
  "dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma|sigma_dex|sigma_dex.so"
  "9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz|sigma_gold (transfer hook on every v3 mint)|sigma_gold.so"
  "j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma|prediction_escrow|prediction_escrow.so"
  "j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma|bounty_escrow|bounty_escrow.so"
  "7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J|diamonds_settlement|src/lib/diamonds/onchain/program/target/deploy/diamonds_settlement.so"
)

echo "dump-and-hash · cluster: $RPC"
echo

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo "[build] anchor build (fresh HEAD bytecode)…"
  if ! (cd "$REPO" && anchor build >/dev/null 2>&1); then
    echo "  ⚠ anchor build failed — re-run with SKIP_BUILD=1 to compare against existing target/deploy/*.so"
  fi
  # diamonds-settlement is a SEPARATE Anchor workspace. Without this its .so is
  # whatever was last built by hand, while the line above claims "fresh HEAD
  # bytecode" — a stale artifact would hash-match the chain and report a false ✓.
  DIAMONDS_WS="$REPO/src/lib/diamonds/onchain/program"
  if [ -d "$DIAMONDS_WS" ]; then
    echo "[build] anchor build · diamonds workspace…"
    if ! (cd "$DIAMONDS_WS" && anchor build >/dev/null 2>&1); then
      echo "  ⚠ diamonds build failed — its ✓/✗ below is against a possibly STALE .so"
    fi
  fi
fi
echo

for entry in "${PROGRAMS[@]}"; do
  IFS='|' read -r ID NAME SOS <<<"$entry"
  echo "── $NAME"
  echo "   id: $ID"

  # Is anything deployed there?
  if ! solana program show "$ID" --url "$RPC" >"$WORK/show.txt" 2>/dev/null; then
    echo "   ✗ NOT DEPLOYED (or not an upgradeable program) on this cluster"
    echo
    continue
  fi
  grep -E "Authority|Last Deployed|Data Length|Balance" "$WORK/show.txt" | sed 's/^/   /'

  # Dump the live bytecode.
  if ! solana program dump "$ID" "$WORK/onchain.so" --url "$RPC" >/dev/null 2>&1; then
    echo "   ⚠ could not dump bytecode"
    echo
    continue
  fi

  matched=""
  for so in $SOS; do
    # A token with "/" is a repo-relative path (a program in its own Anchor
    # workspace); a bare filename lives in the root workspace's target/deploy.
    case "$so" in
      */*) local_so="$REPO/$so" ;;
      *)   local_so="$DEPLOY_DIR/$so" ;;
    esac
    if [ ! -f "$local_so" ]; then
      echo "   · $so: local build missing (run anchor build in its workspace)"
      continue
    fi
    # The dump is zero-padded up to the allocated account size; truncate it to
    # the local build's length before hashing so padding doesn't cause a false
    # mismatch. Equal length + equal prefix hash == same program.
    len=$(wc -c <"$local_so" | tr -d ' ')
    local_hash=$(sha <"$local_so")
    onchain_hash=$(head -c "$len" "$WORK/onchain.so" | sha)
    if [ "$local_hash" = "$onchain_hash" ]; then
      echo "   ✓ MATCHES local build: $so  (sha256 ${local_hash:0:16}…)"
      matched="$so"
    else
      echo "   ✗ differs from $so  (local ${local_hash:0:12}… vs live ${onchain_hash:0:12}…)"
    fi
  done
  [ -z "$matched" ] && echo "   ⇒ live bytecode matches NONE of the HEAD builds — redeploy from HEAD and record the id"
  echo
done

cat <<'NOTE'
Next:
  • Any id showing NOT DEPLOYED  → deploy that program from HEAD.
  • NLLtPSqZ… MATCHES sigma_launchpad.so          → the live launchpad is HEAD.
    Since Phase C that single build CONTAINS Big Red, so this no longer tells you
    whether Big Red is live — one binary is now both answers. To check that, read
    the IDL (`configure_big_red` / `execute_big_red` present?) or probe for a
    BigRedState PDA; `NEXT_PUBLIC_LAUNCHPAD_BIGRED` is a UI flag, not evidence.
  • Any "MATCHES NONE"            → live code is stale vs HEAD (possibly a
    pre-audit, or pre-Phase-C-merge, build). Redeploy from HEAD and re-run this.
  • Check the Authority line is the upgrade key you control before any upgrade.
    On devnet (read 2026-11-06): the launchpad's is 78YMDpTzUHzR6XkmEM63Dj58vnJCk5bBguU1Zt29LjJo
    (sigma-launchpad-keeper.json), the DEX's ECPSLxWhgkyZrWW9fCnwM1vTtQRYt7Z4w1kKEDJgRCVX
    (sigma-dex-keeper.json), sigma_gold's the deploy wallet
    2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp (docs/ops-secrets.md). The old
    authority HmvhvxnusrwAuFUu3CDL2cZfbFedsVWC8v5Y3ta8prbp is LOST, and anything
    still showing it can never be upgraded again.
NOTE
