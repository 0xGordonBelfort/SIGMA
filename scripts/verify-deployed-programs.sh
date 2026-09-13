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

sha() { # sha256 of stdin → hex
  if command -v sha256sum >/dev/null 2>&1; then sha256sum | awk '{print $1}';
  else shasum -a 256 | awk '{print $1}'; fi
}

# id | human name | candidate .so files (space-separated) to compare against.
# 3oh7… is listed against BOTH launchpad builds so the report tells you which
# bytecode is actually live there (original vs in-place fork upgrade).
PROGRAMS=(
  "FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE|launchpad (original id)|sigma_launchpad.so sigma_launchpad_bigred.so"
  "Ax1eYH4pVkvv27wVWJd3UWvHZ1Bazd35QoGmrd7UDxYC|launchpad bigred (own keypair id)|sigma_launchpad_bigred.so"
  "3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg|sigma_dex|sigma_dex.so"
  "5a18DpSiLiHcKUUQYmhau8uGrjLNukeg9dAemK5b7Gtz|prediction_escrow|prediction_escrow.so"
)

echo "dump-and-hash · cluster: $RPC"
echo

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo "[build] anchor build (fresh HEAD bytecode)…"
  if ! (cd "$REPO" && anchor build >/dev/null 2>&1); then
    echo "  ⚠ anchor build failed — re-run with SKIP_BUILD=1 to compare against existing target/deploy/*.so"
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
    local_so="$DEPLOY_DIR/$so"
    if [ ! -f "$local_so" ]; then
      echo "   · $so: local build missing (run anchor build)"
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
  • 3oh7… MATCHES sigma_launchpad.so        → still the ORIGINAL; the in-place
    Big Red upgrade has not happened. Deploy the fork there + set
    NEXT_PUBLIC_LAUNCHPAD_BIGRED=1 in lockstep.
  • 3oh7… MATCHES sigma_launchpad_bigred.so → already the fork; set
    NEXT_PUBLIC_LAUNCHPAD_BIGRED=1.
  • Any "MATCHES NONE"            → live code is stale vs HEAD (possibly a
    pre-audit build). Redeploy from HEAD and re-run this.
  • Check the Authority line is the upgrade key you control before any upgrade.
NOTE
