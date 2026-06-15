#!/usr/bin/env bash
# Full local-validator end-to-end test for the Sigma DEX — no devnet SOL needed.
#
#   scripts/dex-localnet-e2e.sh
#   SOLANA_BIN=/path/to/agave/bin scripts/dex-localnet-e2e.sh   # override toolchain
#
# Builds the sigma-dex program + IDL, spins up a fresh solana-test-validator,
# deploys sigma-dex AND sigma-launchpad (the graduation source) at their declared
# program ids, then runs scripts/launchpad-e2e.ts which asserts the full chain:
#   create_launch -> buy curve -> graduate -> init_pool -> migrate(seed+lock)
#   -> BUY/SELL with creator/referrer/house/LP fee split -> tier flip -> LARGE split
#
# Requires the STABLE Agave 4.0 toolchain (cargo-build-sbf 4.0 / solana 4.0) — the
# degraded 2.1.0 active_release won't parse the modern dep tree. Auto-detects the
# newest installed stable release; override with SOLANA_BIN.
set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

SOLANA_BIN="${SOLANA_BIN:-$(ls -d "$HOME"/.local/share/solana/install/releases/stable-*/solana-release/bin 2>/dev/null | tail -1)}"
if [ -z "${SOLANA_BIN:-}" ] || [ ! -x "$SOLANA_BIN/cargo-build-sbf" ]; then
  echo "ERROR: stable Agave 4.0 bin not found. Set SOLANA_BIN to a dir with solana / cargo-build-sbf / solana-test-validator." >&2
  exit 2
fi
export PATH="$SOLANA_BIN:$PATH"
echo "Using: $(solana --version) | $(cargo-build-sbf --version | head -1)"

echo "=== build sigma-dex program + IDL ==="
cargo-build-sbf --manifest-path programs/sigma-dex/Cargo.toml || { echo "build failed"; exit 1; }
anchor idl build -p sigma_dex --skip-lint -o target/idl/sigma_dex.json || { echo "idl build failed"; exit 1; }

# The launchpad (graduation source) must be pre-built — it is Fable 5's program;
# this runner does not rebuild it. Build it once with:
#   cargo-build-sbf --manifest-path programs/sigma-launchpad/Cargo.toml
#   anchor idl build -p sigma_launchpad --skip-lint -o target/idl/sigma_launchpad.json
for f in target/deploy/sigma_launchpad.so target/deploy/sigma_launchpad-keypair.json target/idl/sigma_launchpad.json; do
  [ -f "$f" ] || { echo "ERROR: missing $f — build the launchpad first (see comment above)." >&2; exit 3; }
done

LEDGER="${LEDGER:-/tmp/sigma-localnet}"
echo "=== start solana-test-validator (fresh ledger) ==="
solana-test-validator --reset --ledger "$LEDGER" > /tmp/sigma-validator.log 2>&1 &
VPID=$!
trap 'kill $VPID 2>/dev/null' EXIT
for i in $(seq 1 60); do
  curl -s --max-time 2 http://127.0.0.1:8899 -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 2>/dev/null | grep -q '"result":"ok"' \
    && { echo "validator ready (~${i}s)"; break; }
  sleep 1
done

KP="$HOME/.config/solana/id.json"
solana config set --url http://127.0.0.1:8899 >/dev/null 2>&1
solana airdrop 100 -k "$KP" >/dev/null && echo "airdropped 100 SOL to $(solana-keygen pubkey "$KP")"
echo "=== deploy programs ==="
solana program deploy target/deploy/sigma_dex.so --program-id target/deploy/sigma_dex-keypair.json -k "$KP" 2>&1 | tail -1
solana program deploy target/deploy/sigma_launchpad.so --program-id target/deploy/sigma_launchpad-keypair.json -k "$KP" 2>&1 | tail -1
echo "=== run e2e ==="
SOLANA_RPC_URL=http://127.0.0.1:8899 npx tsx scripts/launchpad-e2e.ts
