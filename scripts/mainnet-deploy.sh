#!/usr/bin/env bash
#
# mainnet-deploy.sh — first mainnet deploy of the five whitelisted Sigma programs.
#
# ┌──────────────────────────────────────────────────────────────────────────┐
# │ THIS SPENDS REAL MONEY AND CANNOT BE UNDONE. It defaults to a DRY RUN.   │
# │ Nothing is signed unless CONFIRM=DEPLOY-MAINNET is set explicitly.       │
# └──────────────────────────────────────────────────────────────────────────┘
#
# Usage:
#   ./scripts/mainnet-deploy.sh                      # dry run: every check, no writes
#   CONFIRM=DEPLOY-MAINNET ./scripts/mainnet-deploy.sh
#
# Env:
#   CONFIRM=DEPLOY-MAINNET   required to sign anything
#   KEYS_DIR                 where mainnet keypairs live (default ~/.sigma-keys/mainnet)
#   RPC                      default https://api.mainnet-beta.solana.com
#   CU_PRICE                 micro-lamports per CU (default 1000)
#
# ── WHY THE WHITELIST IS A HARD FAIL, NOT A CONVENTION ──────────────────────
# sigma_dex_testonly's keypair is a BYTE-IDENTICAL COPY of sigma_dex's (verified
# 2026-09-13: both resolve to 3bEepHPctbuJ…). It exists so the Big Red tests can
# load a modified DEX at the real DEX's address on localnet. Consequently a typo
# selecting the wrong keypair path does not error — it silently targets the LIVE
# DEX. Name-based exclusion alone is not enough, so this script also refuses if
# any two program keypairs resolve to the same pubkey, which catches the whole
# class rather than one instance.
#
# sigma_launchpad_bigred is likewise excluded: NEXT_PUBLIC_LAUNCHPAD_BIGRED stays
# unset, nothing addresses the fork's own id, and its on-chain parity has never
# been exercised. Deploying it would spend ~6.5 SOL of real rent on dead weight.
#
# ── WHAT THIS MUTATES ───────────────────────────────────────────────────────
# Fresh mainnet ids mean declare_id! must change, because Anchor rejects every
# instruction with DeclaredProgramIdMismatch when the declared id differs from
# the address the bytecode is deployed at. Six source sites are rewritten:
#
#   programs/sigma-launchpad/src/lib.rs:57            declare_id!
#   programs/sigma-dex/src/lib.rs:27                  declare_id!
#   programs/bounty-escrow/src/lib.rs:63              declare_id!
#   programs/prediction-escrow/src/lib.rs:39          declare_id!
#   .../diamonds-settlement/src/lib.rs:35             declare_id!
#   programs/sigma-dex/src/constants.rs:18            LAUNCHPAD_PROGRAM_ID  ← easy to miss
#
# That last one is NOT a declare_id. sigma-dex hardcodes the launchpad id as the
# only authorized seed_pool caller. If it still points at the devnet launchpad,
# deployment succeeds and graduation silently fails later at migrate → seed_pool.
#
# NOT rewritten, deliberately — these are THIRD-PARTY ids and a blanket base58
# replace would corrupt them:
#   programs/prediction-escrow/src/pyth.rs:23   rec5EKMGg6Mx…  (Pyth receiver)
#   .../diamonds-settlement/src/cnft.rs:32,35,38  Bubblegum / MPL compression / noop
#
# After a successful run HEAD carries MAINNET ids and the devnet deployment no
# longer corresponds to source. That is a deliberate, recorded consequence —
# see docs/KEY-MIGRATION.md.
#
set -uo pipefail

RPC="${RPC:-https://api.mainnet-beta.solana.com}"
CU_PRICE="${CU_PRICE:-1000}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
KEYS_DIR="${KEYS_DIR:-$HOME/.sigma-keys/mainnet}"
PAYER="${PAYER:-$HOME/.config/solana/id.json}"
TREASURY="3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa"
EXPECTED_AUTHORITY="2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp"
DIAMONDS_WS="$REPO/src/lib/diamonds/onchain/program"
LIVE=0; [ "${CONFIRM:-}" = "DEPLOY-MAINNET" ] && LIVE=1

# name | crate dir | .so path (repo-relative) | declare_id file | current devnet id
WHITELIST=(
 "sigma_launchpad|programs/sigma-launchpad|target/deploy/sigma_launchpad.so|programs/sigma-launchpad/src/lib.rs|FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE"
 "sigma_dex|programs/sigma-dex|target/deploy/sigma_dex.so|programs/sigma-dex/src/lib.rs|3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg"
 "bounty_escrow|programs/bounty-escrow|target/deploy/bounty_escrow.so|programs/bounty-escrow/src/lib.rs|4vfxMzoTuaADDZB7yzVVNWh9ZdF5EJB1QNWJS4itD4BD"
 "prediction_escrow|programs/prediction-escrow|target/deploy/prediction_escrow.so|programs/prediction-escrow/src/lib.rs|5a18DpSiLiHcKUUQYmhau8uGrjLNukeg9dAemK5b7Gtz"
 "diamonds_settlement|src/lib/diamonds/onchain/program/programs/diamonds-settlement|src/lib/diamonds/onchain/program/target/deploy/diamonds_settlement.so|src/lib/diamonds/onchain/program/programs/diamonds-settlement/src/lib.rs|7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J"
)
FORBIDDEN=("sigma_dex_testonly" "sigma_launchpad_bigred")

say()  { printf '%s\n' "$*"; }
step() { printf '\n══ %s\n' "$*"; }
die()  { printf '\n✗ HALT: %s\n' "$*" >&2; exit 1; }
run()  { if [ "$LIVE" = "1" ]; then "$@"; else say "   [dry-run] $*"; fi; }

step "0 · prereqs"
for b in solana solana-keygen anchor node; do
  command -v "$b" >/dev/null 2>&1 || die "$b not on PATH. A missing tool here is indistinguishable from a failure later.
  export PATH=\"\$HOME/.local/share/solana/install/active_release/bin:\$PATH\""
done
say "   solana $(solana --version 2>/dev/null | head -1)"
[ "$LIVE" = "1" ] && say "   MODE: LIVE — transactions WILL be signed" || say "   MODE: DRY RUN — nothing will be signed"

step "1 · whitelist integrity"
for f in "${FORBIDDEN[@]}"; do
  for e in "${WHITELIST[@]}"; do
    [ "${e%%|*}" = "$f" ] && die "$f appears in the whitelist. It must never be deployed to a real cluster."
  done
  say "   ✓ $f excluded"
done
say "   ✓ ${#WHITELIST[@]} programs whitelisted"

step "2 · payer + cluster"
[ -f "$PAYER" ] || die "payer keypair not found: $PAYER"
PAYER_PK=$(solana-keygen pubkey "$PAYER")
say "   payer: $PAYER_PK"
[ "$PAYER_PK" = "$EXPECTED_AUTHORITY" ] || die "payer is $PAYER_PK, expected $EXPECTED_AUTHORITY"
case "$RPC" in *mainnet*) ;; *) die "RPC is not mainnet: $RPC" ;; esac
BAL=$(solana balance "$PAYER_PK" --url "$RPC" 2>/dev/null | awk '{print $1}')
say "   balance: ${BAL:-0} SOL on $RPC"

step "3 · required funding (2x upgrade headroom)"
NEED=0
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  [ -f "$REPO/$SO" ] || { say "   · $NAME: .so missing (build first) — size unknown"; continue; }
  SZ=$(wc -c <"$REPO/$SO" | tr -d ' ')
  LAMPORTS=$(node -e "
    const https=require('https');const d=JSON.stringify({jsonrpc:'2.0',id:1,
      method:'getMinimumBalanceForRentExemption',params:[45+2*$SZ]});
    const r=https.request('$RPC',{method:'POST',headers:{'Content-Type':'application/json','Content-Length':d.length}},
      s=>{let b='';s.on('data',c=>b+=c);s.on('end',()=>{try{console.log(JSON.parse(b).result)}catch{console.log(0)}})});
    r.on('error',()=>console.log(0));r.write(d);r.end();" 2>/dev/null)
  NEED=$((NEED + ${LAMPORTS:-0}))
  printf "   %-22s %8s bytes  max-len %8s  %.4f SOL\n" "$NAME" "$SZ" "$((2*SZ))" "$(echo "${LAMPORTS:-0}/1000000000" | bc -l)"
done
say "   ─────"
printf "   TOTAL RENT NEEDED: %.4f SOL (plus tx fees and transient buffer rent)\n" "$(echo "$NEED/1000000000" | bc -l)"
HAVE=$(node -e "console.log(Math.round(parseFloat('${BAL:-0}')*1e9))" 2>/dev/null)
if [ "${HAVE:-0}" -lt "$NEED" ]; then
  say "   ✗ UNDERFUNDED — have ${BAL:-0} SOL"
  [ "$LIVE" = "1" ] && die "refusing to start a deploy that cannot finish; a half-deploy strands buffer rent"
else
  say "   ✓ funded"
fi

step "4 · fresh mainnet keypairs"
mkdir -p "$KEYS_DIR"; chmod 700 "$KEYS_DIR"
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  KP="$KEYS_DIR/${NAME}-mainnet.json"
  if [ -f "$KP" ]; then
    say "   · $NAME: keypair exists, reusing $(solana-keygen pubkey "$KP")"
  else
    run solana-keygen new --no-bip39-passphrase --silent --outfile "$KP"
    [ "$LIVE" = "1" ] && say "   ✓ $NAME: $(solana-keygen pubkey "$KP")"
  fi
done

step "5 · keypair collision check (catches the testonly class generically)"
if [ "$LIVE" = "1" ]; then
  SEEN=""
  for e in "${WHITELIST[@]}"; do
    IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
    PK=$(solana-keygen pubkey "$KEYS_DIR/${NAME}-mainnet.json")
    case " $SEEN " in *" $PK "*) die "two programs share pubkey $PK — a wrong path would target the wrong program" ;; esac
    for dk in "$HOME/.sigma-keys"/*.json; do
      [ -f "$dk" ] || continue
      [ "$(solana-keygen pubkey "$dk" 2>/dev/null)" = "$PK" ] && die "$NAME's mainnet key collides with devnet key $(basename "$dk")"
    done
    SEEN="$SEEN $PK"
  done
  say "   ✓ all distinct, none reused from devnet"
else
  say "   [dry-run] skipped (no keypairs generated)"
fi

step "6 · declare_id! swap (6 sites) — tree must be clean"
[ -n "$(git -C "$REPO" status --porcelain)" ] && die "working tree dirty. Commit or stash first; this rewrites tracked source."
say "   NOTE: after this, HEAD carries MAINNET ids and devnet no longer matches source."
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  NEWID=$([ "$LIVE" = "1" ] && solana-keygen pubkey "$KEYS_DIR/${NAME}-mainnet.json" || echo "<mainnet-id>")
  grep -q "$OLDID" "$REPO/$IDFILE" || die "$IDFILE no longer contains $OLDID — refusing to guess"
  run sed -i '' "s|$OLDID|$NEWID|g" "$REPO/$IDFILE"
  say "   $NAME: $IDFILE  $OLDID → $NEWID"
done
LP_OLD="FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE"
LP_NEW=$([ "$LIVE" = "1" ] && solana-keygen pubkey "$KEYS_DIR/sigma_launchpad-mainnet.json" || echo "<mainnet-id>")
grep -q "$LP_OLD" "$REPO/programs/sigma-dex/src/constants.rs" || die "sigma-dex LAUNCHPAD_PROGRAM_ID pin not found"
run sed -i '' "s|$LP_OLD|$LP_NEW|g" "$REPO/programs/sigma-dex/src/constants.rs"
say "   CROSS-PIN: sigma-dex constants.rs LAUNCHPAD_PROGRAM_ID → $LP_NEW"

step "6b · Anchor.toml [programs.mainnet]"
# Anchor tooling and the localnet test suite read program ids from Anchor.toml
# (tests/big-red.ts uses anchor.workspace.*, which resolves through it). After
# the swap above, declare_id! says mainnet while [programs.localnet] and
# [programs.devnet] still say devnet — precisely the mismatch `anchor keys sync`
# exists to catch. Without a [programs.mainnet] section the two disagree and
# anchor has nothing to resolve a mainnet build against.
#
# Idempotent: an existing [programs.mainnet] block is REPLACED, never appended
# to, so a resumed run cannot accumulate duplicate sections.
write_mainnet_section() { # $1 = Anchor.toml, $2.. = "name = \"id\"" lines
  local toml="$1"; shift
  [ -f "$toml" ] || die "Anchor.toml not found: $toml"
  local tmp="$toml.tmp.$$"
  awk '
    /^\[programs\.mainnet\]/ { skip=1; next }
    /^\[/ && skip            { skip=0 }
    !skip                    { print }
  ' "$toml" >"$tmp" || die "failed to rewrite $toml"
  { echo; echo "[programs.mainnet]"; printf '%s\n' "$@"; } >>"$tmp"
  mv "$tmp" "$toml" || die "failed to move $tmp into place"
}
ROOT_ENTRIES=(); DIA_ENTRIES=()
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  NEWID=$([ "$LIVE" = "1" ] && solana-keygen pubkey "$KEYS_DIR/${NAME}-mainnet.json" || echo "<mainnet-id>")
  if [ "$NAME" = "diamonds_settlement" ]; then
    DIA_ENTRIES+=("$NAME = \"$NEWID\"")
  else
    ROOT_ENTRIES+=("$NAME = \"$NEWID\"")
  fi
done
say "   $REPO/Anchor.toml"
printf '     %s\n' "${ROOT_ENTRIES[@]}"
say "   $DIAMONDS_WS/Anchor.toml"
printf '     %s\n' "${DIA_ENTRIES[@]}"
say "   sigma_dex_testonly and sigma_launchpad_bigred are deliberately ABSENT —"
say "   neither is deployed to a real cluster, and testonly shares the DEX id."
if [ "$LIVE" = "1" ]; then
  write_mainnet_section "$REPO/Anchor.toml" "${ROOT_ENTRIES[@]}"
  write_mainnet_section "$DIAMONDS_WS/Anchor.toml" "${DIA_ENTRIES[@]}"
  say "   ✓ both written"
else
  say "   [dry-run] not written"
fi

step "7 · anchor build (both workspaces)"
run bash -c "cd '$REPO' && anchor build"
run bash -c "cd '$DIAMONDS_WS' && anchor build"
say "   ⚠ anchor build clobbers target/idl/sigma_dex.json with the test-only twin's IDL."
say "     Regenerate: anchor idl build -p sigma_dex"

step "8 · verify declare_id == keypair for all five, BEFORE any deploy"
if [ "$LIVE" = "1" ]; then
  for e in "${WHITELIST[@]}"; do
    IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
    WANT=$(solana-keygen pubkey "$KEYS_DIR/${NAME}-mainnet.json")
    grep -q "$WANT" "$REPO/$IDFILE" || die "$NAME: declare_id does not match its keypair — would fail DeclaredProgramIdMismatch"
    say "   ✓ $NAME declare_id == $WANT"
  done
  grep -q "$LP_NEW" "$REPO/programs/sigma-dex/src/constants.rs" || die "dex pin does not match the mainnet launchpad id"
  say "   ✓ dex LAUNCHPAD_PROGRAM_ID == launchpad mainnet id"
else
  say "   [dry-run] skipped"
fi

step "9 · deploy (halt on first failure)"
say "   flags: --with-compute-unit-price $CU_PRICE --max-len 2x --use-rpc"
RESULTS=""
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  KP="$KEYS_DIR/${NAME}-mainnet.json"
  BUF="$KEYS_DIR/${NAME}-buffer.json"
  SZ=$(wc -c <"$REPO/$SO" 2>/dev/null || echo 0)
  say ""
  say "   ── $NAME ($SZ bytes, max-len $((2*SZ)))"
  # Buffer-then-deploy: a failed upload is RESUMABLE against the same buffer
  # instead of re-uploading ~400KB. This saved a full re-upload on devnet.
  [ -f "$BUF" ] || run solana-keygen new --no-bip39-passphrase --silent --outfile "$BUF"
  run solana program write-buffer "$REPO/$SO" \
      --buffer "$BUF" --url "$RPC" --keypair "$PAYER" \
      --use-rpc --max-sign-attempts 100 --with-compute-unit-price "$CU_PRICE" \
      || die "$NAME: buffer upload failed. Buffer PRESERVED at $BUF — resume, do not restart."
  run solana program deploy --buffer "$BUF" \
      --program-id "$KP" --max-len "$((2*SZ))" --url "$RPC" --keypair "$PAYER" \
      --upgrade-authority "$PAYER" --use-rpc --with-compute-unit-price "$CU_PRICE" \
      || die "$NAME: deploy failed. Buffer PRESERVED at $BUF."
  if [ "$LIVE" = "1" ]; then
    PID=$(solana-keygen pubkey "$KP")
    RESULTS="$RESULTS\n   $NAME  $PID"
    say "   ✓ $NAME deployed at $PID"
    rm -f "$BUF"
  fi
done

step "10 · initialize_config on all five"
run node "$REPO/scripts/mainnet-init-configs.mjs"

step "11 · bytecode verification against mainnet"
say "   RPC=$RPC SKIP_BUILD=1 ./scripts/verify-deployed-programs.sh"
say "   ⚠ its PROGRAMS array still lists DEVNET ids — update it to the mainnet"
say "     ids above before this step is meaningful."

step "12 · HOLD"
cat <<'HOLD'
   Deployed and configured. STOPPING HERE BY DESIGN.

   NOT done, and not to be done without an explicit go-ahead:
     · Vercel production cutover (*_MAINNET env vars)
     · NEXT_PUBLIC_SOLANA_NETWORK flip to mainnet-beta
     · any payment flow

   Before any of that, resolve SOLANA_TREASURY_ADDRESS: it is a live payment
   destination in org USDC checkout, Solana subscriptions and super-chat
   confirm, and if it still holds 62A2G4cX… those payments settle into a wallet
   whose key was lost.
HOLD
[ -n "$RESULTS" ] && { say ""; say "   Deployed program ids:"; printf "%b\n" "$RESULTS"; }
say ""
[ "$LIVE" = "1" ] || say "DRY RUN complete — nothing was signed. Re-run with CONFIRM=DEPLOY-MAINNET."
