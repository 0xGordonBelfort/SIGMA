#!/usr/bin/env bash
#
# mainnet-deploy.sh — first mainnet deploy of the whitelisted Sigma programs (six, sigma_gold included).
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
# Both FORBIDDEN crates were DELETED in Phase C (2026-09-21). Their entries stay
# here on purpose: this list is no longer "do not deploy these", it is "do not
# recreate these and then deploy them". The hazards that earned the entries are
# properties of the SHAPE, not of the two dead directories.
#
# sigma_dex_testonly's keypair was a BYTE-IDENTICAL COPY of sigma_dex's (verified
# 2026-09-13: both resolved to 3bEepHPctbuJ…). It existed so the Big Red tests
# could load a modified DEX at the real DEX's address on localnet. Consequently a
# typo selecting the wrong keypair path did not error — it silently targeted the
# LIVE DEX. Name-based exclusion alone is not enough, so this script also refuses
# if any two program keypairs resolve to the same pubkey, which catches the whole
# class rather than one instance. That generic check (step 5) is the part that
# still does real work.
#
# sigma_launchpad_bigred was the Big Red fork, deployed in place at the main
# launchpad's id. Its own id was never addressed by anything and its on-chain
# parity was never exercised. Big Red now ships inside sigma_launchpad, which IS
# whitelisted.
#
# NOTE: that id IS live on DEVNET (Ax1eYH4pVkvv…, ~3.27 SOL of rent) — an orphan
# nothing addresses. It has never been on mainnet, which is what this FORBIDDEN
# entry protects, and deploying it there would spend real rent on dead weight.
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
#
# ⚠️ THE LAST FIELD IS A CLAIM ABOUT THE PRESENT AND IT WENT STALE ONCE.
# It said the launchpad's id was Fzxqunrgot… after `declare_id!` had already
# moved to G9EfRXpp… for the Phase I devnet deploy. Step 6 greps the declare_id
# file for this value and dies if absent, so the failure was fail-closed rather
# than a wrong mainnet id — but it halted the deploy at step 6 with a message
# that reads like corruption ("no longer contains") instead of naming the drift.
# Step 6 now VERIFIES this field against the file rather than trusting it, so a
# stale entry is reported as drift before anything is rewritten.
# scripts/verify-launchpad-id-parity.ts gates the launchpad row directly.
WHITELIST=(
 "sigma_launchpad|programs/sigma-launchpad|target/deploy/sigma_launchpad.so|programs/sigma-launchpad/src/lib.rs|NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma"
 "sigma_dex|programs/sigma-dex|target/deploy/sigma_dex.so|programs/sigma-dex/src/lib.rs|dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma"
 "sigma_gold|programs/sigma-gold|target/deploy/sigma_gold.so|programs/sigma-gold/src/lib.rs|9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz"
 "bounty_escrow|programs/bounty-escrow|target/deploy/bounty_escrow.so|programs/bounty-escrow/src/lib.rs|j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma"
 "prediction_escrow|programs/prediction-escrow|target/deploy/prediction_escrow.so|programs/prediction-escrow/src/lib.rs|j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma"
 "diamonds_settlement|src/lib/diamonds/onchain/program/programs/diamonds-settlement|src/lib/diamonds/onchain/program/target/deploy/diamonds_settlement.so|src/lib/diamonds/onchain/program/programs/diamonds-settlement/src/lib.rs|7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J"
)
FORBIDDEN=("sigma_dex_testonly" "sigma_launchpad_bigred")

# ── COVERAGE (H4): every program crate is accounted for ─────────────────────
# Each crate under programs/ is either a WHITELIST row above or an EXCLUDED
# line here, so "not in this script" is always a stated reason and never an
# oversight. A crate that is added later goes into one of the two in the same
# change (tests/remediation/mainnet-deploy-coverage.static.test.ts checks it).
#
# These lines are comments. The WHITELIST is a founder decision
# (docs/MARKETING_ALLOCATION_SPEC.md §2.5): this pass adds no deploy step and
# changes no row, and which of the programs below join the first mainnet deploy
# is not decided.
#
# EXCLUDED: sigma_marketing — RETIRED (fee-split pivot 2026-10-11): not the live marketing program, the bolt-on lives in sigma_launchpad (Anchor.toml).
# EXCLUDED: sigma_paperhands — RETIRED: the paper-hands rule is enforced by sigma_gold's composite hook (Anchor.toml).
# EXCLUDED: sigma_bagwork — mainnet scope not decided. Devnet only, deployed 2026-10-04 (Anchor.toml).
# EXCLUDED: sigma_zerocap — mainnet scope not decided. Devnet only, deployed 2026-11-07 (Anchor.toml).
# EXCLUDED: sigma_fee_sharing — mainnet scope not decided. Not on mainnet; sigma_launchpad and sigma_dex pin its id in constants.rs.
# EXCLUDED: sigma_nft_royalty — mainnet scope not decided. Devnet only, deployed 2026-10-18 (Anchor.toml).
# EXCLUDED: sigma_nft_auction — mainnet scope not decided. Not on mainnet; it pays through sigma_nft_royalty.
#
# What leaving them out means for a deploy made today is written up in
# docs/launchpad-audit-2026-11-06.md §3.3: sigma_launchpad links several of them
# with `cpi` and compiles in their ids, step 6 rewrites none of those ids, and
# most of them pin the devnet launchpad id in turn. So moving one into the
# WHITELIST is more than a row. It needs its cross-pins in step 6, and its
# config in scripts/mainnet-init-configs.mjs if it has one.
#
# prediction_escrow is a WHITELIST row today and stays one: this pass does not
# decide it either. docs/pyth-crank-scope-2026-11-14.md (P5) plans a gate that
# holds it back; that change also has to take it out of
# scripts/mainnet-init-configs.mjs, which step 10 runs for it.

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

step "3 · required funding (1x — see note)"
# ── WHY 1x AND NOT 2x ────────────────────────────────────────────────────────
# --max-len is NOT honoured on the write-buffer -> deploy --buffer path this
# script uses: deploying from a pre-made buffer sizes programdata from the
# BUFFER, not from --max-len. Proven on chain — every devnet programdata is
# exactly .so + 45 bytes. So 2x headroom is never actually purchased, and
# gating on it demanded ~2x the capital the run can ever spend. Verified 1x
# total for the original five: 10.4281 SOL (equal, to the lamport, to the rent
# then sitting in the five devnet programdata accounts). Historical: the gate
# below computes the live figure from the .so sizes — 19.8682 SOL for the six
# (sigma_gold added, launchpad 1,804,128 B) as of 2026-11-06.
# --max-len has been removed from step 9 so the gate and the spend agree by
# construction. Upgrade headroom is added afterwards with `solana program extend`.
#
# ── WHY THIS FAILS CLOSED ────────────────────────────────────────────────────
# The previous version had two defects. It summed only programdata rent,
# omitting the five 36-byte program accounts (833,120 lamports each) and all
# fees, so it would green-light a start ~0.0042 SOL short of rent alone. Worse,
# its RPC helper printed 0 on ANY error, so an unreachable endpoint made NEED=0
# and the gate printed "✓ funded" — the same failure class as a verifier that
# reports NOT DEPLOYED when the CLI is missing. A funding check that cannot
# reach the chain must REFUSE, not pass. Regression test:
# scripts/test-mainnet-deploy-gate.sh
rent_for() { # $1 = account data size in bytes -> lamports on stdout, EMPTY on any failure
  node -e "
    const https=require('https');
    const d=JSON.stringify({jsonrpc:'2.0',id:1,method:'getMinimumBalanceForRentExemption',params:[$1]});
    const r=https.request('$RPC',{method:'POST',headers:{'Content-Type':'application/json','Content-Length':d.length}},
      s=>{let b='';s.on('data',c=>b+=c);s.on('end',()=>{
        try{const v=JSON.parse(b).result; if(typeof v==='number'&&v>0) console.log(v);}catch{}
      })});
    r.on('error',()=>{}); r.setTimeout(20000,()=>r.destroy());
    r.write(d);r.end();" 2>/dev/null
}
numeric() { case "${1:-}" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }

PROG_ACCT_RENT=$(rent_for 36)
numeric "$PROG_ACCT_RENT" || die "funding check FAILED CLOSED — could not read program-account rent from $RPC.
  A failed lookup is indistinguishable from a zero requirement, so this refuses rather than
  assuming you are funded. Check the endpoint and re-run."

NEED=0; TOTAL_BYTES=0
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  [ -f "$REPO/$SO" ] || die "$NAME: .so missing at $REPO/$SO — run anchor build first. Cannot size the deposit."
  SZ=$(wc -c <"$REPO/$SO" | tr -d ' ')
  PD=$(rent_for $((45 + SZ)))
  numeric "$PD" || die "funding check FAILED CLOSED — rent lookup for $NAME returned no usable value from $RPC."
  SUB=$((PD + PROG_ACCT_RENT))
  NEED=$((NEED + SUB)); TOTAL_BYTES=$((TOTAL_BYTES + SZ))
  printf "   %-22s %8s bytes   %.4f SOL  (programdata + program account)\n" \
    "$NAME" "$SZ" "$(echo "$SUB/1000000000" | bc -l)"
done

# Fees: measured 5.2579 lamports/byte across the real devnet deploy window
# (12,547,494 lamports over 2,386,424 bytes written), plus ~10 buffer-create and
# deploy transactions. Rounded UP to 5.3 — this is a floor, not a forecast.
FEES=$(( (TOTAL_BYTES * 53) / 10 + 100000 ))
NEED=$((NEED + FEES))
say "   ─────"
printf "   fees (5.3 lamports/byte + tx)        %.4f SOL\n" "$(echo "$FEES/1000000000" | bc -l)"
printf "   TOTAL REQUIRED:                      %.4f SOL\n" "$(echo "$NEED/1000000000" | bc -l)"

HAVE=$(solana balance "$PAYER_PK" --url "$RPC" --lamports 2>/dev/null | awk '{print $1}')
numeric "$HAVE" || die "funding check FAILED CLOSED — could not read the payer balance from $RPC."
printf "   HAVE:                                %.4f SOL\n" "$(echo "$HAVE/1000000000" | bc -l)"
if [ "$HAVE" -lt "$NEED" ]; then
  printf "   ✗ UNDERFUNDED by %.4f SOL\n" "$(echo "($NEED-$HAVE)/1000000000" | bc -l)"
  [ "$LIVE" = "1" ] && die "refusing to start a deploy that cannot finish; a half-deploy strands buffer rent"
  say "   [dry-run] continuing so the rest of the plan is visible"
else
  say "   ✓ funded"
fi

step "4 · mainnet keypairs — supplied, never invented"
# ⚠️ THIS STEP USED TO FILL A GAP INSTEAD OF STOPPING AT ONE.
# A missing keypair was met with `solana-keygen new`, silently. That is the one
# path in this script that substitutes a value rather than refusing — and the
# value it substitutes is a program's permanent mainnet ADDRESS.
#
# Address mining is a standing product requirement: every deployed Sigma program
# id is pre-mined to end in "Sigma", and vanity-free addresses are explicitly not
# an acceptable substitute. An auto-generated key breaks that rule by DEFAULT, on
# mainnet, at deploy time, with no warning — and it cannot be undone afterwards,
# because the address is the program.
#
# So: a key must be SUPPLIED. Shipping a program on a generated key is still
# allowed, but it has to be said out loud, per program, by name:
#
#   ALLOW_GENERATED_KEYS="diamonds_settlement" CONFIRM=… ./scripts/mainnet-deploy.sh
#
# Naming it is the point. "I accept a non-vanity id for THIS program" is a
# decision; a filename that happened not to exist is not.
mkdir -p "$KEYS_DIR"; chmod 700 "$KEYS_DIR"
ALLOW_GENERATED_KEYS="${ALLOW_GENERATED_KEYS:-}"
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  KP="$KEYS_DIR/${NAME}-mainnet.json"
  if [ -f "$KP" ]; then
    PK="$(solana-keygen pubkey "$KP")"
    case "$PK" in
      *Sigma) say "   · $NAME: supplied, $PK  ✓ carries the motif" ;;
      *)      say "   · $NAME: supplied, $PK  ⚠ does NOT end in 'Sigma'" ;;
    esac
  else
    # Word-boundary match, so "diamonds_settlement" cannot be satisfied by a
    # substring of some other name and an empty list can never match anything.
    case " $ALLOW_GENERATED_KEYS " in
      *" $NAME "*)
        say "   ⚠ $NAME: NO supplied keypair, and ALLOW_GENERATED_KEYS names it."
        say "     Generating one. This program ships on a NON-VANITY mainnet address,"
        say "     permanently, by explicit choice."
        run solana-keygen new --no-bip39-passphrase --silent --outfile "$KP"
        [ "$LIVE" = "1" ] && say "   ✓ $NAME: $(solana-keygen pubkey "$KP")"
        ;;
      *)
        die "$NAME has no mainnet keypair at
       $KP
     and this step no longer invents one. Its address would be permanent and
     would not carry the required 'Sigma' motif.

     Either supply the mined key:
       cp <mined-key>.json '$KP' && chmod 600 '$KP'
     or accept a generated id for this program, explicitly, by name:
       ALLOW_GENERATED_KEYS=\"$NAME\" $0"
        ;;
    esac
  fi
done

step "5 · keypair collision check (catches the shared-keypair class generically)"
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
  # Read the id OUT of the file rather than only asserting the pasted one is
  # there: that turns "the WHITELIST is stale" into a named diagnosis instead of
  # a bare "no longer contains", which is how the Fzxqunrgot… drift presented.
  ACTUAL="$(grep -oE 'declare_id!\("[1-9A-HJ-NP-Za-km-z]{32,44}"\)' "$REPO/$IDFILE" | grep -oE '[1-9A-HJ-NP-Za-km-z]{32,44}' || true)"
  [ -n "$ACTUAL" ] || die "$IDFILE has no declare_id! — refusing to guess"
  [ "$ACTUAL" = "$OLDID" ] || die "WHITELIST for $NAME is STALE: it says $OLDID, $IDFILE declares $ACTUAL. Update the WHITELIST row; do not edit declare_id! to match it."
  run sed -i '' "s|$OLDID|$NEWID|g" "$REPO/$IDFILE"
  say "   $NAME: $IDFILE  $OLDID → $NEWID"
done
# ⚠️ READ, do not restate. This was a pasted Fzxqunrgot… that constants.rs had
# already moved off, so the grep below died on a tree that was in fact correct.
# The cross-pin's whole job is to equal the launchpad's declare_id, and
# scripts/verify-launchpad-id-parity.ts asserts exactly that, so taking the
# value from the file is both simpler and one fewer thing to keep in sync.
LP_OLD="$(grep -oE 'pubkey!\("[1-9A-HJ-NP-Za-km-z]{32,44}"\)' "$REPO/programs/sigma-dex/src/constants.rs" | grep -oE '[1-9A-HJ-NP-Za-km-z]{32,44}' | head -1 || true)"
LP_NEW=$([ "$LIVE" = "1" ] && solana-keygen pubkey "$KEYS_DIR/sigma_launchpad-mainnet.json" || echo "<mainnet-id>")
[ -n "$LP_OLD" ] || die "sigma-dex LAUNCHPAD_PROGRAM_ID pin not found"
run sed -i '' "s|$LP_OLD|$LP_NEW|g" "$REPO/programs/sigma-dex/src/constants.rs"
say "   CROSS-PIN: sigma-dex constants.rs LAUNCHPAD_PROGRAM_ID → $LP_NEW"
# ── sigma_gold's three cross-pins (Gold is REQUIRED: every v3 mint's transfer
# hook names it, so a launchpad without it cannot create a hooked market) ──
#   · sigma-gold LAUNCHPAD_PROGRAM_ID — only the launchpad's market PDA may open
#     a Gold market; a stale pin fails every create's CPI on seeds.
#   · sigma-launchpad GOLD_PROGRAM_ID — compile-time asserted == sigma_gold::ID,
#     so a miss fails `anchor build` rather than shipping.
#   · sigma-dex GOLD_PROGRAM_ID — the DEX's hook recognition and Gold routing.
# Read out of the files, never restated, for the reason given above.
GOLD_LP_OLD="$(grep -oE 'pubkey!\("[1-9A-HJ-NP-Za-km-z]{32,44}"\)' "$REPO/programs/sigma-gold/src/constants.rs" | grep -oE '[1-9A-HJ-NP-Za-km-z]{32,44}' | head -1 || true)"
[ -n "$GOLD_LP_OLD" ] || die "sigma-gold LAUNCHPAD_PROGRAM_ID pin not found"
[ "$GOLD_LP_OLD" = "$LP_OLD" ] || die "sigma-gold's launchpad pin ($GOLD_LP_OLD) differs from sigma-dex's ($LP_OLD) — fix the drift on devnet first"
run sed -i '' "s|$GOLD_LP_OLD|$LP_NEW|g" "$REPO/programs/sigma-gold/src/constants.rs"
say "   CROSS-PIN: sigma-gold constants.rs LAUNCHPAD_PROGRAM_ID → $LP_NEW"
GOLD_OLD="$(grep -A1 'pub const GOLD_PROGRAM_ID' "$REPO/programs/sigma-launchpad/src/constants.rs" | grep -oE '[1-9A-HJ-NP-Za-km-z]{32,44}' | head -1 || true)"
GOLD_NEW=$([ "$LIVE" = "1" ] && solana-keygen pubkey "$KEYS_DIR/sigma_gold-mainnet.json" || echo "<mainnet-id>")
[ -n "$GOLD_OLD" ] || die "sigma-launchpad GOLD_PROGRAM_ID pin not found"
grep -q "pub const GOLD_PROGRAM_ID: Pubkey = pubkey!(\"$GOLD_OLD\")" "$REPO/programs/sigma-dex/src/constants.rs" \
  || die "sigma-dex GOLD_PROGRAM_ID does not equal the launchpad's ($GOLD_OLD) — fix the drift on devnet first"
run sed -i '' "s|$GOLD_OLD|$GOLD_NEW|g" "$REPO/programs/sigma-launchpad/src/constants.rs"
run sed -i '' "s|$GOLD_OLD|$GOLD_NEW|g" "$REPO/programs/sigma-dex/src/constants.rs"
say "   CROSS-PIN: sigma-launchpad + sigma-dex constants.rs GOLD_PROGRAM_ID → $GOLD_NEW"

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
say "   sigma_dex_testonly and sigma_launchpad_bigred are ABSENT because both"
say "   crates were DELETED (Phase C) — Big Red ships inside sigma_launchpad now."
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

step "8 · verify declare_id == keypair for every whitelisted program, BEFORE any deploy"
if [ "$LIVE" = "1" ]; then
  for e in "${WHITELIST[@]}"; do
    IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
    WANT=$(solana-keygen pubkey "$KEYS_DIR/${NAME}-mainnet.json")
    grep -q "$WANT" "$REPO/$IDFILE" || die "$NAME: declare_id does not match its keypair — would fail DeclaredProgramIdMismatch"
    say "   ✓ $NAME declare_id == $WANT"
  done
  grep -q "$LP_NEW" "$REPO/programs/sigma-dex/src/constants.rs" || die "dex pin does not match the mainnet launchpad id"
  say "   ✓ dex LAUNCHPAD_PROGRAM_ID == launchpad mainnet id"
  grep -q "$LP_NEW" "$REPO/programs/sigma-gold/src/constants.rs" || die "gold's launchpad pin does not match the mainnet launchpad id"
  say "   ✓ gold LAUNCHPAD_PROGRAM_ID == launchpad mainnet id"
  grep -q "$GOLD_NEW" "$REPO/programs/sigma-launchpad/src/constants.rs" || die "launchpad GOLD_PROGRAM_ID does not match the mainnet gold id"
  grep -q "$GOLD_NEW" "$REPO/programs/sigma-dex/src/constants.rs" || die "dex GOLD_PROGRAM_ID does not match the mainnet gold id"
  say "   ✓ launchpad + dex GOLD_PROGRAM_ID == gold mainnet id"
else
  say "   [dry-run] skipped"
fi

step "9 · deploy (halt on first failure)"
# --max-len is deliberately NOT passed. On the write-buffer -> deploy --buffer
# path the CLI sizes programdata from the buffer and ignores it, so passing it
# bought nothing while making step 3 demand double the capital this run can
# spend. Leaving an inert flag next to a 1x funding gate is a latent trap: if
# CLI behaviour ever changed, the gate would pass and the deploy would run out
# of money mid-flight. Programs therefore deploy at exactly their .so size, with
# NO upgrade headroom — the first upgrade that grows a binary needs
# `solana program extend <program-id> <additional-bytes>` first.
say "   flags: --with-compute-unit-price $CU_PRICE --use-rpc (no --max-len; see note)"
RESULTS=""
for e in "${WHITELIST[@]}"; do
  IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
  KP="$KEYS_DIR/${NAME}-mainnet.json"
  BUF="$KEYS_DIR/${NAME}-buffer.json"
  SZ=$(wc -c <"$REPO/$SO" 2>/dev/null || echo 0)
  say ""
  say "   ── $NAME ($SZ bytes, deployed at 1x — no headroom)"
  # Buffer-then-deploy: a failed upload is RESUMABLE against the same buffer
  # instead of re-uploading ~400KB. This saved a full re-upload on devnet.
  [ -f "$BUF" ] || run solana-keygen new --no-bip39-passphrase --silent --outfile "$BUF"
  run solana program write-buffer "$REPO/$SO" \
      --buffer "$BUF" --url "$RPC" --keypair "$PAYER" \
      --use-rpc --max-sign-attempts 100 --with-compute-unit-price "$CU_PRICE" \
      || die "$NAME: buffer upload failed. Buffer PRESERVED at $BUF — resume, do not restart."
  run solana program deploy --buffer "$BUF" \
      --program-id "$KP" --url "$RPC" --keypair "$PAYER" \
      --upgrade-authority "$PAYER" --use-rpc --with-compute-unit-price "$CU_PRICE" \
      || die "$NAME: deploy failed. Buffer PRESERVED at $BUF."
  if [ "$LIVE" = "1" ]; then
    PID=$(solana-keygen pubkey "$KP")
    RESULTS="$RESULTS\n   $NAME  $PID"
    say "   ✓ $NAME deployed at $PID"
    rm -f "$BUF"
  fi
done

step "10 · initialize_config on the five that have one (sigma_gold has no global config)"
run node "$REPO/scripts/mainnet-init-configs.mjs"

step "11 · repoint the verifier at mainnet and prove the bytecode"
# The verifier's PROGRAMS array ships with DEVNET ids, so running it against
# mainnet unchanged reports NOT DEPLOYEDs that mean nothing. Rewrite the
# array to the ids just deployed, then require every whitelisted one to match.
VERIFIER="$REPO/scripts/verify-deployed-programs.sh"
if [ "$LIVE" = "1" ]; then
  [ -f "$VERIFIER" ] || die "verifier not found at $VERIFIER"
  for e in "${WHITELIST[@]}"; do
    IFS='|' read -r NAME DIR SO IDFILE OLDID <<<"$e"
    NEWID=$(solana-keygen pubkey "$KEYS_DIR/${NAME}-mainnet.json")
    # Anchored on the known devnet value: idempotent, and it cannot match
    # anything else in the file.
    if grep -q "$OLDID" "$VERIFIER"; then
      sed -i '' "s|$OLDID|$NEWID|g" "$VERIFIER"
      say "   $NAME  $OLDID → $NEWID"
    elif grep -q "$NEWID" "$VERIFIER"; then
      say "   $NAME already repointed"
    else
      die "verifier contains neither $OLDID nor $NEWID for $NAME — refusing to guess"
    fi
  done
  say ""
  say "   running verifier against $RPC …"
  VOUT="$KEYS_DIR/verify-mainnet.log"
  RPC="$RPC" SKIP_BUILD=1 bash "$VERIFIER" >"$VOUT" 2>&1
  sed 's/^/     /' "$VOUT"
  MATCHES=$(grep -c '✓ MATCHES' "$VOUT" || true)
  say ""
  # One ✓ MATCHES per whitelisted program (sigma_gold included). Counted from
  # the WHITELIST, not a literal, so adding a program cannot leave this short.
  WANT_MATCHES=${#WHITELIST[@]}
  [ "${MATCHES:-0}" -ge "$WANT_MATCHES" ] || die "verifier reported ${MATCHES:-0} '✓ MATCHES', expected $WANT_MATCHES.
  Live mainnet bytecode does NOT match the local builds. Do NOT cut Vercel over.
  Full output: $VOUT"
  say "   ✓ all $WANT_MATCHES match local builds"
else
  say "   [dry-run] would repoint PROGRAMS to the ${#WHITELIST[@]} mainnet ids, run the"
  say "   verifier against $RPC, and require ${#WHITELIST[@]} '✓ MATCHES' before continuing."
fi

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
