#!/usr/bin/env node
// Every hand-built account list in the client must match the program's IDL,
// position for position.
//
// ── THE BUG THIS EXISTS FOR ──
// `src/lib/solana/programs.ts` gated the Big Red account slots behind
// `LAUNCHPAD_BIGRED` (NEXT_PUBLIC_LAUNCHPAD_BIGRED). That flag chose between two
// bytecodes that could be deployed at the launchpad id. Phase C merged Big Red
// into sigma-launchpad and deployed it; the flag was never turned on. The client
// therefore emitted create_launch with 9 accounts against a program wanting 10,
// buy with 11 against 13, and sell with 8 against 10. Every create, buy and sell
// from the web app was mis-aligned and failing on chain.
//
// Nothing caught it. Anchor matches accounts POSITIONALLY and a hand-built
// `keys: [...]` array is just an array — a missing element is not a type error,
// not a lint error, and not visible in a diff that only deletes a conditional.
// The only thing outside the app that calls these builders is
// scripts/client-smoke-e2e.ts, which has no npm script and is in no chain.
//
// ── WHY IT READS THE IDL AND NOT A CHECKED-IN LIST ──
// A hardcoded expected-ordinals table is a THIRD copy of the ABI, and the first
// time the program changes it becomes a second thing to forget. `anchor build`
// regenerates target/idl/*.json from the `#[derive(Accounts)]` structs, so the
// IDL IS the program's account list. This gate compares the client to that.
//
// It builds each instruction with throwaway pubkeys and compares LENGTH and
// per-slot ROLE (signer / writable). It cannot check that slot N holds the
// RIGHT pubkey — that is what the on-chain seed constraints do — but length and
// role are exactly what a dropped or inserted slot changes.
//
// ── THE TOKEN-2022 SURGERY WALKS STRAIGHT INTO THIS ──
// Appending mint slots to Buy / Sell / ClaimPresale is the same edit shape that
// broke here: change the program's account list, forget one builder. After the
// surgery this gate fails until both builders are moved — which is the point.
//
// Usage: npx tsx scripts/verify-client-ordinals.ts

import * as fs from "node:fs";
import * as path from "node:path";
import { Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
// Section 6 pins this against the built IDL. Imported, never restated — the
// whole point is that there is one copy of the number.
import { MARKET_ACCOUNT_LEN } from "../src/lib/solana/marketDecode";

/** `--deployed` additionally asks whether the IDL this gate measures against is
 *  the one actually RUNNING. Off by default: a build gate that needs an RPC
 *  endpoint fails for reasons that are not the code's fault (the same reasoning
 *  scripts/verify-quote-registry.ts records for its `--online` probes). */
const DEPLOYED = process.argv.includes("--deployed");
const RPC = process.env.RPC ?? "https://api.devnet.solana.com";

/** The repo's shell scripts all prepend the Agave install dir because `solana`
 *  is frequently not on a bare PATH (it lives under ~/.local/share/solana).
 *  A gate that reports "could not read the deployed program" when the real
 *  problem is a missing binary is a gate that teaches people to ignore it. */
function solanaBin(): string {
  const candidates = [
    `${process.env.HOME}/.local/share/solana/install/active_release/bin/solana`,
    "/usr/local/bin/solana",
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return "solana"; // fall back to PATH
}

const ROOT = path.resolve(__dirname, "..");

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};

type IdlAccount = { name: string; signer?: boolean; writable?: boolean; optional?: boolean };
type IdlType =
  | string
  | { option: IdlType }
  | { vec: IdlType }
  | { array: [IdlType, number] }
  | { defined: { name: string } };
type IdlArg = { name: string; type: IdlType };
type IdlTypeDef = {
  name: string;
  type: {
    kind: string;
    variants?: { name: string; fields?: unknown }[];
    fields?: { name: string; type: IdlType }[];
  };
};
type Idl = {
  address: string;
  instructions: { name: string; discriminator?: number[]; accounts: IdlAccount[]; args?: IdlArg[] }[];
  types?: IdlTypeDef[];
  /** Anchor 0.30's account roster: the name and sha256("account:<Name>")[..8]. */
  accounts?: { name: string; discriminator?: number[] }[];
};

function loadIdl(file: string): Idl | null {
  const p = path.join(ROOT, "target/idl", file);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as Idl;
}

/** Some programs live outside the workspace and keep their own target/idl. */
function loadIdlAt(rel: string): Idl | null {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as Idl;
}

const K = (n: number) => new PublicKey(new Uint8Array(32).fill(n || 1));
const MINT = K(2), USER = K(3), TREASURY = K(4), CREATOR = K(5), TOKEN = K(6);
// The split record as the trade builders read it (readLaunchSplit): a dev-only
// split, and a three-way one with a team wallet — the two shapes launchSplitKeys
// turns into different tails (2f asserts the content of each).
const TEAM_WALLET = K(14);
// A wallet that can SIGN: K(n) fills 32 bytes with one value, which is not a
// point on the curve, and getAssociatedTokenAddressSync refuses an off-curve
// owner (TokenOwnerOffCurveError) unless told the owner is a PDA. The Zero
// Capital claim's creator is a signer by construction — a PDA creator could
// never claim — so its builder rightly does NOT pass allowOwnerOffCurve, and
// the case needs a real (deterministic) keypair's public key.
const SIGNING_CREATOR = Keypair.fromSeed(new Uint8Array(32).fill(5)).publicKey;
const SPLIT_DEV = { mint: MINT, teamWallet: PublicKey.default, teamBps: 0, devBps: 50, holdersBps: 0, bump: 255 };
const SPLIT_TEAM = { mint: MINT, teamWallet: TEAM_WALLET, teamBps: 10, devBps: 20, holdersBps: 20, bump: 255 };
const SPLIT_ARGS = { mint: MINT, creator: CREATOR, mode: 0, whitelistRoot: new Uint8Array(32), delaySeconds: 0 };

console.log("\n── 1. The IDLs the gate measures against exist ──");
const lpIdl = loadIdl("sigma_launchpad.json");
const dexIdl = loadIdl("sigma_dex.json");
check(!!lpIdl, "target/idl/sigma_launchpad.json is present (run `anchor build` if not)");
check(!!dexIdl, "target/idl/sigma_dex.json is present");
if (!lpIdl || !dexIdl) {
  console.log("\n  Cannot measure anything without the IDLs. This is a HARD FAIL, not a skip —\n" +
              "  a gate that quietly passes when its reference is missing is worse than no gate.\n");
  process.exit(1);
}

// The client reads program ids from env. Point it at the IDL's own address so
// the builders derive real PDAs instead of the PublicKey.default sentinel.
process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = lpIdl.address;
process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID = dexIdl.address;

/* ── THE OTHER THREE PROGRAMS THE WEB CLIENT CALLS ────────────────────────────
 * ⚠️ THIS GATE MEASURED TWO PROGRAMS WHILE THE CLIENT CALLED FIVE.
 * src/ has no Anchor `.methods` and no `new anchor.Program` at all — verified —
 * so every web call goes through a hand-rolled TransactionInstruction with a
 * POSITIONAL key list. Seven of those (launchpad + DEX) were measured here.
 * Seventeen were not:
 *
 *   src/lib/escrow/programs.ts            5  prediction-escrow  (Predictions)
 *   src/lib/bagwork/escrow.ts             5  bounty-escrow      (Bag Work)
 *   src/lib/diamonds/onchain/settlement.ts 7 diamonds-settlement (Diamonds/NFT)
 *
 * All three are live product surfaces, and all three fail the same way the
 * launchpad did eight times this round: add an account to `place_bet` and the
 * builder keeps its old key list until somebody actually trades a prediction
 * market. Anchor matches POSITIONALLY, so the symptom is a seed or constraint
 * error naming an account that is not the problem.
 *
 * The network selector matters: these modules read
 * NEXT_PUBLIC_*_PROGRAM_ID or the _MAINNET variant depending on
 * NEXT_PUBLIC_SOLANA_NETWORK. Pin it to devnet and point each id at the IDL's
 * OWN address, so the builders derive real PDAs instead of a default sentinel.
 */
const predIdl = loadIdl("prediction_escrow.json");
const bountyIdl = loadIdl("bounty_escrow.json");
const diamondsIdl = loadIdlAt("src/lib/diamonds/onchain/program/target/idl/diamonds_settlement.json");
check(!!predIdl, "target/idl/prediction_escrow.json is present");
check(!!bountyIdl, "target/idl/bounty_escrow.json is present");
check(
  !!diamondsIdl,
  "diamonds_settlement.json is present (its own target/idl)",
  "the diamonds program is a SEPARATE Anchor workspace, so the root `anchor build` never " +
    "produces this IDL. A fresh checkout or worktree has never built it: run " +
    "`cd src/lib/diamonds/onchain/program && anchor build` once, then re-run this gate."
);
if (!predIdl || !bountyIdl || !diamondsIdl) {
  console.log("\n  Cannot measure a program without its IDL. HARD FAIL, not a skip —\n" +
              "  the same reason the two above are hard-failed.\n");
  process.exit(1);
}
process.env.NEXT_PUBLIC_SOLANA_NETWORK = "devnet";
process.env.NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID = predIdl.address;
process.env.NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID = bountyIdl.address;
process.env.NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID = diamondsIdl.address;

/* ── sigma-gold (the composite hook) and the marketing bolt-on ───────────────
 * The sixth program the client builds AGAINST, though never an instruction OF.
 * Since the fee-split pivot (docs/fee-split-pivot-2026-10-11.md §6.2/§6.3)
 * sigma_marketing and sigma_paperhands are retired: the allocation, its vault,
 * the claim rows and the snapshot authority are LAUNCHPAD instructions
 * (create_launch_split, claim_marketing, settle_marketing, pay_paper_hands_tax,
 * publish_marketing_snapshot, set_marketing_authority — cases below, measured
 * against the launchpad IDL), and the paper-hands rule runs inside sigma_gold's
 * composite hook. The Gold id is an ACCOUNT of every one of those
 * (gold_program), the hook's validation PDA and the ["ph", mint, wallet] row
 * are derived under it, and launchSplitKeys appends the Gold config and vault
 * only once it is configured — so it is pinned to the IDL's address like the
 * others, BEFORE the require.
 */
const goldIdl = loadIdl("sigma_gold.json");
check(!!goldIdl, "target/idl/sigma_gold.json is present");
if (!goldIdl) {
  console.log("\n  Cannot measure the split builders without the Gold IDL. HARD FAIL, not a skip.\n");
  process.exit(1);
}
process.env.NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID = goldIdl.address;

/* ── sigma-zerocap (Zero Capital's grant program, 2026-11-06) ────────────────
 * docs/zero-capital-launch-2026-11-06.md §8.1. The client builds ONE
 * instruction OF it (claim) and the launchpad's create_launch_zerocap builds
 * AGAINST it (its config / grant / vault PDAs and its id ride as the four
 * appended slots). src/lib/zerocap/pda.ts reads the id from env and refuses
 * with ZEROCAP_NOT_CONFIGURED when unset, so the builders below would throw
 * before a key list existed — point the env at the IDL's own address, as for
 * Gold above. */
const zcIdl = loadIdl("sigma_zerocap.json");
check(!!zcIdl, "target/idl/sigma_zerocap.json is present");
if (!zcIdl) {
  console.log("\n  Cannot measure the Zero Capital builders without the zerocap IDL. HARD FAIL, not a skip.\n");
  process.exit(1);
}
process.env.NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID = zcIdl.address;

/* ── sigma-fee-sharing (fee sharing, 2026-11-15) ─────────────────────────────
 * docs/fee-split-pivot-2026-10-11.md §6.9. The client builds all THREE
 * instructions of it (create_fee_sharing_config, update_fee_shares_v2,
 * distribute_creator_fees_v2 — src/lib/feeSharing/instructions.ts), and the
 * launchpad's buy and sell builders build AGAINST it once a market is handed
 * over (the handoff record and the config's fee vault replace the creator's
 * and the team's vaults in the tail). src/lib/feeSharing/pda.ts parses the id
 * from env at module load and falls back to PublicKey.default, behind which
 * every builder refuses with FEE_SHARING_NOT_CONFIGURED — so, as for Gold and
 * Zero Capital above, the env is pointed at the IDL's own address BEFORE the
 * require. The program is NOT DEPLOYED on any cluster yet; this measures the
 * wire the client will send the day it is. */
const fshIdl = loadIdl("sigma_fee_sharing.json");
check(!!fshIdl, "target/idl/sigma_fee_sharing.json is present");
if (!fshIdl) {
  console.log("\n" + "  Cannot measure the fee sharing builders without the fee-sharing IDL. HARD FAIL, not a skip.\n" +
              "  • Never built here: `anchor build -p sigma_fee_sharing && anchor idl build -p sigma_fee_sharing -o target/idl/sigma_fee_sharing.json`.\n" +
              "  • On CI or a fresh checkout: target/ is git-ignored and CI only RESTORES committed files\n" +
              "    (`git checkout -- target/idl target/deploy`), so the file was built but never committed. Commit both:\n" +
              "      git add -f target/idl/sigma_fee_sharing.json target/deploy/sigma_fee_sharing.so\n" +
              "    (never target/deploy/sigma_fee_sharing-keypair.json).\n");
  process.exit(1);
}
process.env.NEXT_PUBLIC_SIGMA_FEE_SHARING_PROGRAM_ID = fshIdl.address;

/* eslint-disable @typescript-eslint/no-var-requires */
const lp = require("../src/lib/solana/programs");
const goldPda = require("../src/lib/gold/pda");
const zcPda = require("../src/lib/zerocap/pda");
const fsh = require("../src/lib/feeSharing/instructions");
const fshPda = require("../src/lib/feeSharing/pda");
const fshDecode = require("../src/lib/feeSharing/decode");
const fshConst = require("../src/lib/feeSharing/constants");
const dex = require("../src/lib/solana/dexPrograms");
const esc = require("../src/lib/escrow/programs");
const bag = require("../src/lib/bagwork/escrow");
const dia = require("../src/lib/diamonds/onchain/settlement");
const mkt = require("../src/lib/marketing/onchain/encode");

type Case = {
  ix: string; idl: Idl; build: () => TransactionInstruction; via: string;
  /** Accounts the builder appends AFTER the IDL's declared list, BY DESIGN —
   *  `remaining_accounts` the program reads by key (configure_big_red's mint).
   *  Section 2 then expects exactly `declared + remaining` keys and checks the
   *  declared prefix's roles. Default 0: the diamonds/marketing hooked cases
   *  measure the bare prefix by building with no proof instead, because their
   *  tails are RPC-resolved and variable; a fixed tail is pinned here so the
   *  gate cannot pass a builder that silently stopped sending it. */
  remaining?: number;
};

const CASES: Case[] = [
  { ix: "create_launch", idl: lpIdl, via: "buildCreateLaunchInstruction",
    build: () => lp.buildCreateLaunchInstruction({ mint: MINT, creator: CREATOR, mode: 0, whitelistRoot: new Uint8Array(32), delaySeconds: 0 }) },
  // THE create since the pivot (§6.6): 17 named accounts — create_launch's
  // prefix, the Gold trio (config, vault, validation list), the ["split", mint]
  // record and the TWO OPTIONAL marketing slots (Anchor None = the program id
  // when marketing_bps is 0; the allocation and its vault otherwise) — then
  // the Gold program, Token-2022, System, Rent. The mint is NOT a signer: the
  // client creates it with its hook extension earlier in the same tx. 90 data
  // bytes, pinned to equality by 2c. Both optional branches get a case; 2f
  // asserts the CONTENT of the split and marketing slots.
  { ix: "create_launch_split", idl: lpIdl, via: "buildCreateLaunchSplitInstruction (dev 50, no marketing — both optional slots None)",
    build: () => lp.buildCreateLaunchSplitInstruction({ ...SPLIT_ARGS, hourUtc: 255, teamWallet: null, teamBps: 0, devBps: 50, holdersBps: 0, marketingBps: 0, marketingWindowSeconds: 0 }) },
  { ix: "create_launch_split", idl: lpIdl, via: "buildCreateLaunchSplitInstruction (team 10 / dev 20 / holders 20, hour 9, marketing 20% over 7 d)",
    build: () => lp.buildCreateLaunchSplitInstruction({ ...SPLIT_ARGS, hourUtc: 9, teamWallet: TEAM_WALLET, teamBps: 10, devBps: 20, holdersBps: 20, marketingBps: 2000, marketingWindowSeconds: 7 * 86_400 }) },
  // Founder-curated (2026-10-17, docs/pre-launch-marketing-2026-10-17.md
  // §3.3): the SAME builder emits create_launch_split_v2 — the same 17
  // accounts, the ten args and `marketing_mode: u8` (91 bytes, exact under
  // 2c). The farmed modes stay on v1 (the two cases above); 2f pins which
  // discriminator each mode sends.
  // t35u: the program-created hooked mint (one-transaction create + buy; buy creates the ATA).
  { ix: "create_launch_split_v3", idl: lpIdl, via: "buildCreateLaunchSplitV3Instruction (team 10 / dev 20 / holders 20, hour 9, farmed marketing 20% over 7 d — mint signs, no rent)",
    build: () => lp.buildCreateLaunchSplitV3Instruction({ ...SPLIT_ARGS, hourUtc: 9, teamWallet: TEAM_WALLET, teamBps: 10, devBps: 20, holdersBps: 20, marketingBps: 2000, marketingWindowSeconds: 7 * 86_400 }) },
  { ix: "create_launch_split_v3", idl: lpIdl, via: "buildCreateLaunchSplitV3Instruction (dev 50, marketing 10% founder-curated)",
    build: () => lp.buildCreateLaunchSplitV3Instruction({ ...SPLIT_ARGS, hourUtc: 255, teamWallet: null, teamBps: 0, devBps: 50, holdersBps: 0, marketingBps: 1000, marketingWindowSeconds: 21 * 86_400, marketingMode: "CURATED" }) },
  { ix: "create_launch_split_v2", idl: lpIdl, via: "buildCreateLaunchSplitInstruction (marketing 10% founder-curated — v2 wire, 91 B)",
    build: () => lp.buildCreateLaunchSplitInstruction({ ...SPLIT_ARGS, hourUtc: 255, teamWallet: null, teamBps: 0, devBps: 50, holdersBps: 0, marketingBps: 1000, marketingWindowSeconds: 21 * 86_400, marketingMode: "CURATED" }) },
  // Review 2026-11-01: every SOL buy/sell appends the creator's
  // ["fee_vault", creator] PDA, writable, LAST — one fixed remaining account.
  { ix: "buy", idl: lpIdl, via: "buildBuyInstruction (bigRedEnabled: false)", remaining: 1,
    build: () => lp.buildBuyInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, solIn: 1n, minTokensOut: 0n, proof: [] }) },
  { ix: "buy", idl: lpIdl, via: "buildBuyInstruction (bigRedEnabled: true)", remaining: 1,
    build: () => lp.buildBuyInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, solIn: 1n, minTokensOut: 0n, proof: [], bigRedEnabled: true }) },
  { ix: "sell", idl: lpIdl, via: "buildSellInstruction (bigRedEnabled: false)", remaining: 1,
    build: () => lp.buildSellInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, tokensIn: 1n, minSolOut: 0n }) },
  { ix: "sell", idl: lpIdl, via: "buildSellInstruction (bigRedEnabled: true)", remaining: 1,
    build: () => lp.buildSellInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, tokensIn: 1n, minSolOut: 0n, bigRedEnabled: true }) },
  // The split (§6.3) rides REMAINING accounts: the record, the team destination
  // when the team has a share, and the Gold config + vault — 3 or 4 trailing,
  // never a named slot (Rule 2: buy/sell are deployed). 2f pins WHICH.
  { ix: "buy", idl: lpIdl, via: "buildBuyInstruction (split: dev 50 — the record, the Gold pair and the creator's fee vault as remaining)", remaining: 4,
    build: () => lp.buildBuyInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, solIn: 1n, minTokensOut: 0n, proof: [], split: SPLIT_DEV }) },
  { ix: "buy", idl: lpIdl, via: "buildBuyInstruction (split: team 10 / dev 20 / holders 20 — the record, the team's fee vault, the Gold pair and the creator's fee vault as remaining)", remaining: 5,
    build: () => lp.buildBuyInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, solIn: 1n, minTokensOut: 0n, proof: [], split: SPLIT_TEAM }) },
  { ix: "sell", idl: lpIdl, via: "buildSellInstruction (split: dev 50)", remaining: 4,
    build: () => lp.buildSellInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, tokensIn: 1n, minSolOut: 0n, split: SPLIT_DEV }) },
  { ix: "sell", idl: lpIdl, via: "buildSellInstruction (split: team 10 / dev 20 / holders 20)", remaining: 5,
    build: () => lp.buildSellInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, tokensIn: 1n, minSolOut: 0n, split: SPLIT_TEAM }) },
  { ix: "claim_presale", idl: lpIdl, via: "buildClaimPresaleInstruction",
    build: () => lp.buildClaimPresaleInstruction({ mint: MINT, user: USER, userToken: TOKEN }) },
  // Review 2026-11-01: the fee-vault drain (both venues — the DEX's
  // ClaimFeeVault struct is identical, its vault derived under the DEX id) and
  // the failed-presale exits. No args: 8 bytes, the discriminator only.
  { ix: "claim_fee_vault", idl: lpIdl, via: "buildClaimFeeVaultInstruction (launchpad vault)",
    build: () => lp.buildClaimFeeVaultInstruction({ recipient: CREATOR }) },
  { ix: "claim_fee_vault", idl: dexIdl, via: "buildClaimFeeVaultInstruction (programId: the DEX — its own vault)",
    build: () => lp.buildClaimFeeVaultInstruction({ recipient: CREATOR, programId: new PublicKey(dexIdl.address) }) },
  { ix: "refund_presale", idl: lpIdl, via: "buildRefundPresaleInstruction",
    build: () => lp.buildRefundPresaleInstruction({ mint: MINT, user: USER }) },
  { ix: "close_contribution", idl: lpIdl, via: "buildCloseContributionInstruction",
    build: () => lp.buildCloseContributionInstruction({ mint: MINT, user: USER }) },
  /* ── set_launch_referral (spec §1.6) ──────────────────────────────────────
   * The launch referral's ONLY new instruction, and the only new wire format in
   * the pass: buy/sell/buy_v2/sell_v2 gained no named slot, because the two
   * referral accounts ride in REMAINING accounts exactly as Gold's do (§10a) —
   * so there is nothing for this gate to measure on them, and that is the point
   * of the choice.
   *
   * Four named accounts (market, launch_referral, creator, system_program) and
   * 40 data bytes: the 8-byte discriminator plus one raw `pubkey` arg. Both are
   * read from the IDL by sections 2 and 2c, not typed here — the wallet is a
   * fixed-size arg, so 2c holds it to EXACT equality and an added arg cannot
   * hide. No `remaining`: the instruction creates one PDA and reads nothing by
   * key.
   *
   * It is a CREATOR-SIGNED one-shot sent right after the launch confirms, so a
   * client that drifts here fails on the first referred launch and nowhere else
   * — the same late, invisible failure shape as the Big Red slots above. */
  { ix: "set_launch_referral", idl: lpIdl, via: "buildSetLaunchReferralInstruction",
    build: () => lp.buildSetLaunchReferralInstruction({ mint: MINT, creator: CREATOR, wallet: K(26) }) },
];

/* ── Big Red (spec §6.4) — the four creator/keeper instructions ──────────────
 * The first app surface to SEND these: the dashboard's Fire / Top up / Reclaim
 * and the AUTO keeper. configure_big_red is 5 named accounts and 19 data bytes
 * (bool + u16 + u64) — plus TWO trailing remaining accounts when `enabled`:
 * the MINT and the ["split", mint] record. With a split (every launch since
 * the pivot) the program requires a dev share to redirect — Big Red IS the
 * dev share's redirect (BigRedNothingToRedirect, 6067); a legacy mint with
 * no record is refused when it is Gold-hooked (`refuse_gold_mint_if_passed`,
 * GoldMarket). The disable wire
 * stays at the bare five, so both get a case. top_up / execute / reclaim each carry Phase I quote
 * slots as Anchor Optionals, so BOTH branches get a case — None on a SOL
 * market, the real leg on a quote market — and 2d below asserts the CONTENT
 * of those slots the way 2b does for the DEX, because the count alone passed
 * for three reviews while the DEX client could not trade a quote pool.
 *
 * ⚠️ execute_big_red's bare build is NOT sendable on a hooked mint: the hook's
 * accounts for BOTH the pool's and the vault's rows travel as REMAINING
 * accounts appended at send time (appendBigRedFireHookAccounts, an RPC read).
 * The IDL lists the 29 named accounts, so the bare builder is what to measure
 * — the same shape as the marketing claim/sweep/tax cases.
 */
const BR_TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const BR_QUOTE = { quoteMint: K(30), quoteTokenProgram: K(31) };
CASES.push(
  // `remaining` was 1 (the mint) until 2026-10-11; the split record is the
  // second, and 2d pins WHICH account sits in each tail slot.
  { ix: "configure_big_red", idl: lpIdl, via: "buildConfigureBigRedInstruction (enabled: true, + mint and split record as remaining)", remaining: 2,
    build: () => lp.buildConfigureBigRedInstruction({ mint: MINT, creator: CREATOR, enabled: true, buybackBps: 5000, targetSol: 0n }) },
  { ix: "configure_big_red", idl: lpIdl, via: "buildConfigureBigRedInstruction (enabled: false)",
    build: () => lp.buildConfigureBigRedInstruction({ mint: MINT, creator: CREATOR, enabled: false, buybackBps: 0, targetSol: 0n }) },
  { ix: "top_up_big_red", idl: lpIdl, via: "buildTopUpBigRedInstruction (SOL market)",
    build: () => lp.buildTopUpBigRedInstruction({ mint: MINT, payer: USER, amount: 1n }) },
  { ix: "top_up_big_red", idl: lpIdl, via: "buildTopUpBigRedInstruction (QUOTE market)",
    build: () => lp.buildTopUpBigRedInstruction({ mint: MINT, payer: USER, amount: 1n, quote: BR_QUOTE }) },
  // Review 2026-11-01: a SOL fire appends the creator's DEX fee vault.
  { ix: "execute_big_red", idl: lpIdl, via: "buildExecuteBigRedInstruction (SOL market, + the creator's DEX fee vault as remaining)", remaining: 1,
    build: () => lp.buildExecuteBigRedInstruction({ mint: MINT, creator: CREATOR, cranker: USER, dexTreasury: TREASURY, tokenProgram: BR_TOKEN_PROGRAM }) },
  { ix: "execute_big_red", idl: lpIdl, via: "buildExecuteBigRedInstruction (QUOTE market)",
    build: () => lp.buildExecuteBigRedInstruction({ mint: MINT, creator: CREATOR, cranker: USER, dexTreasury: TREASURY, tokenProgram: BR_TOKEN_PROGRAM, quote: BR_QUOTE }) },
  { ix: "reclaim_big_red", idl: lpIdl, via: "buildReclaimBigRedInstruction (no residue)",
    build: () => lp.buildReclaimBigRedInstruction({ mint: MINT, creator: CREATOR, tokenProgram: BR_TOKEN_PROGRAM }) },
  { ix: "reclaim_big_red", idl: lpIdl, via: "buildReclaimBigRedInstruction (token + LP residue)",
    build: () => lp.buildReclaimBigRedInstruction({ mint: MINT, creator: CREATOR, tokenProgram: BR_TOKEN_PROGRAM, residue: { tokens: true, lp: true } }) },
  { ix: "reclaim_big_red", idl: lpIdl, via: "buildReclaimBigRedInstruction (QUOTE market)",
    build: () => lp.buildReclaimBigRedInstruction({ mint: MINT, creator: CREATOR, tokenProgram: BR_TOKEN_PROGRAM, quote: BR_QUOTE }) },
);

for (const name of ["buildSwapInstruction", "buildAddLiquidityInstruction", "buildRemoveLiquidityInstruction"]) {
  if (typeof dex[name] !== "function") continue;
  const ix = name.replace(/^build|Instruction$/g, "").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  CASES.push({
    ix, idl: dexIdl, via: name,
    // A superset of every DEX builder's arg shape. If a builder gains a required
    // bigint the union does not cover, it throws "Cannot convert undefined to a
    // BigInt" and this gate FAILS rather than silently skipping that builder.
    build: () => dex[name]({
      mint: MINT, tokenMint: MINT, user: USER, userToken: TOKEN, userLp: K(7), treasury: TREASURY,
      amountIn: 1n, minOut: 0n, isBuy: true,
      solIn: 1n, maxTokenIn: 1n, minLpOut: 0n,
      lpIn: 1n, minSolOut: 0n, minTokenOut: 0n,
    }),
  });
}

/* ── The other three programs ─────────────────────────────────────────────────
 * Some of these builders return `{ ix, ... }` rather than a bare instruction, so
 * each case unwraps its own shape. Where a builder BRANCHES on an argument, both
 * branches get a case: prediction-escrow's SOL and USDC paths pass different
 * accounts into the same instruction (the token slots are Optional), and a
 * branch that drifts is invisible if only one side is measured.
 */
const ESC_FEED = "0".repeat(64);
const P1 = K(11), P2 = K(12), P3 = K(13);
const H32 = new Uint8Array(32); // every 32-byte hash these builders serialise

const MORE: Case[] = [
  // ── prediction-escrow (Predictions) ──
  { ix: "initialize_config", idl: predIdl, via: "ixInitializeConfig",
    build: () => esc.ixInitializeConfig({ payer: USER, authority: USER, platformWallet: P1,
      usdcMint: P2, platformFeeBps: 400, creatorFeeBps: 100, createFeeLamports: 1n,
      minBetLamports: 1n, minBetUsdc: 1n }) },
  { ix: "create_market", idl: predIdl, via: "ixCreateMarket (SOL, PRICE_PYTH)",
    build: () => esc.ixCreateMarket({ creator: CREATOR, marketCount: 0n, platformWallet: P1,
      currency: "SOL", resolution: "PRICE_PYTH", feedId: ESC_FEED, comparator: "GTE",
      thresholdE6: 1n, durationSecs: 3600 }).ix },
  { ix: "place_bet", idl: predIdl, via: "ixPlaceBet (SOL)",
    build: () => esc.ixPlaceBet({ user: USER, marketId: 0n, side: "YES", amount: 1n,
      currency: "SOL" }).ix },
  { ix: "place_bet", idl: predIdl, via: "ixPlaceBet (USDC)",
    build: () => esc.ixPlaceBet({ user: USER, marketId: 0n, side: "YES", amount: 1n,
      currency: "USDC", userToken: TOKEN }).ix },
  { ix: "claim", idl: predIdl, via: "ixClaim (SOL)",
    build: () => esc.ixClaim({ user: USER, marketId: 0n, side: "YES", currency: "SOL" }) },
  { ix: "resolve", idl: predIdl, via: "ixResolve (SOL, HOST)",
    build: () => esc.ixResolve({ signer: USER, marketId: 0n, currency: "SOL",
      hostOutcome: "YES", platformWallet: P1, creator: CREATOR }) },

  // ── bounty-escrow (Bag Work) ──
  { ix: "create_bounty", idl: bountyIdl, via: "ixCreateBounty (SOL)",
    build: () => bag.ixCreateBounty({ poster: USER, bountyId: "b1", amountRaw: 10n,
      winners: 1, refundAfter: 2_000_000_000, mint: null }) },
  { ix: "create_bounty", idl: bountyIdl, via: "ixCreateBounty (SPL)",
    build: () => bag.ixCreateBounty({ poster: USER, bountyId: "b1", amountRaw: 10n,
      winners: 1, refundAfter: 2_000_000_000, mint: MINT, posterToken: TOKEN }) },
  { ix: "approve_claim", idl: bountyIdl, via: "ixApproveClaim",
    build: () => bag.ixApproveClaim({ approver: USER, bountyId: "b1", claimer: P1 }) },
  { ix: "redeem", idl: bountyIdl, via: "ixRedeem (SOL)",
    build: () => bag.ixRedeem({ bountyId: "b1", claimer: P1, poster: USER, payer: USER, mint: null }) },
  { ix: "refund", idl: bountyIdl, via: "ixRefund (SOL)",
    build: () => bag.ixRefund({ bountyId: "b1", caller: USER, poster: USER, mint: null }) },
  { ix: "close_bounty", idl: bountyIdl, via: "ixCloseBounty (SOL)",
    build: () => bag.ixCloseBounty({ bountyId: "b1", caller: USER, poster: USER, mint: null }) },

  // ── diamonds-settlement (NFT listings/auctions) ──
  { ix: "initialize_config", idl: diamondsIdl, via: "buildInitializeConfigIx",
    build: () => dia.buildInitializeConfigIx({ authority: USER, treasury: TREASURY, platformFeeBps: 250 }) },
  { ix: "update_config", idl: diamondsIdl, via: "buildUpdateConfigIx",
    build: () => dia.buildUpdateConfigIx({ authority: USER, newTreasury: TREASURY }) },
  { ix: "update_authority", idl: diamondsIdl, via: "buildUpdateAuthorityIx",
    build: () => dia.buildUpdateAuthorityIx({ authority: USER, newAuthority: P1 }) },
  { ix: "set_paused", idl: diamondsIdl, via: "buildSetPausedIx",
    build: () => dia.buildSetPausedIx({ authority: USER, paused: true }) },
  { ix: "cancel_listing", idl: diamondsIdl, via: "buildCancelListingIx",
    build: () => dia.buildCancelListingIx({ seller: USER, assetId: P1 }) },
  // ⚠️ EMPTY `proof` ON PURPOSE. list_diamond and buy_diamond append the
  // canopy-truncated merkle proof as REMAINING ACCOUNTS after the declared
  // list, so a non-empty proof would make keys.length exceed the IDL count by
  // design. An empty proof measures exactly the declared prefix, which is the
  // part that can drift when an account is added to the instruction.
  { ix: "list_diamond", idl: diamondsIdl, via: "buildListDiamondIx (no proof)",
    build: () => dia.buildListDiamondIx({ seller: USER, assetId: P1, priceLamports: 1n,
      cnft: { treeConfig: P2, merkleTree: P3, previousLeafDelegate: USER, proof: [] },
      delegateArgs: { root: H32, dataHash: H32, creatorHash: H32, collectionHash: H32,
        assetDataHash: H32, flags: 0, nonce: 0n, index: 0 } }) },
  { ix: "buy_diamond", idl: diamondsIdl, via: "buildBuyDiamondIx (no proof)",
    build: () => dia.buildBuyDiamondIx({ buyer: USER, seller: P3, treasury: TREASURY,
      assetId: P1, maxPriceLamports: 1n,
      cnft: { treeConfig: P2, merkleTree: P3, coreCollection: P1, proof: [] },
      transferArgs: { root: H32, dataHash: H32, creatorHash: H32, assetDataHash: H32,
        flags: 0, nonce: 0n, index: 0 } }) },

  // ── The marketing bolt-on — LAUNCHPAD instructions (pivot §6.2) ──
  // No initialize_config / set_paused: the launchpad's own config gates the
  // authority instruction, and the allocation is born inside
  // create_launch_split (no create_allocation / init_allocation either).
  { ix: "set_marketing_authority", idl: lpIdl, via: "ixSetMarketingAuthority",
    build: () => mkt.ixSetMarketingAuthority({ authority: USER, newAuthority: P1 }) },
  { ix: "publish_marketing_snapshot", idl: lpIdl, via: "ixPublishSnapshot",
    build: () => mkt.ixPublishSnapshot({ authority: USER, mint: MINT,
      root: new Uint8Array(32).fill(1), totalPoints: 1n, participantCount: 1 }) },
  // ⚠️ NAMED ACCOUNTS ONLY for the two hooked instructions. claim_marketing_v2
  // and pay_paper_hands_tax end in Token-2022 transfers that invoke the
  // composite hook, whose five extras travel as REMAINING accounts the client
  // appends at send time (goldHookAccountMetas). The IDL lists the named
  // accounts only, so the bare builder is exactly what to measure here — the
  // same shape as diamonds' proof-less cases above. settle_marketing BURNS,
  // and a burn never runs a hook: its five are the whole wire. Empty proof:
  // `proof` is a Vec, so the arg check is a lower bound (2c).
  //
  // THE LIVE CLAIM IS v2 SINCE 2026-10-17 (the claim button → claimAllocation
  // → buildClaimInstruction → ixClaim): v1's twelve accounts, then the
  // allocation's ["mgate"] and the claimant's ["mmember"]. v1 is retired on
  // chain (MarketingClaimUseV2) and keeps ONE case below, through its renamed
  // builder, so the deployed wire it refuses on is still measured.
  { ix: "claim_marketing_v2", idl: lpIdl, via: "ixClaim",
    build: () => mkt.ixClaim({ mint: MINT, claimant: USER, points: 1n, proof: [] }) },
  { ix: "settle_marketing", idl: lpIdl, via: "ixSettle",
    build: () => mkt.ixSettle({ mint: MINT }) },
  { ix: "pay_paper_hands_tax", idl: lpIdl, via: "ixPayPaperHandsTax (no team share — team_token None)",
    build: () => mkt.ixPayPaperHandsTax({ mint: MINT, payer: USER, founder: CREATOR, teamWallet: null, excess: 1n }) },
  { ix: "pay_paper_hands_tax", idl: lpIdl, via: "ixPayPaperHandsTax (team share — the team wallet's ATA)",
    build: () => mkt.ixPayPaperHandsTax({ mint: MINT, payer: USER, founder: CREATOR, teamWallet: TEAM_WALLET, excess: 1n }) },
  // The same five through the launchpad module's own names — the ix* wrappers
  // above are one-liners over these, and section 3 enumerates BOTH modules.
  { ix: "set_marketing_authority", idl: lpIdl, via: "buildSetMarketingAuthorityInstruction",
    build: () => lp.buildSetMarketingAuthorityInstruction({ authority: USER, newAuthority: P1 }) },
  { ix: "publish_marketing_snapshot", idl: lpIdl, via: "buildPublishMarketingSnapshotInstruction",
    build: () => lp.buildPublishMarketingSnapshotInstruction({ authority: USER, mint: MINT, root: new Uint8Array(32).fill(1), totalPoints: 1n, participantCount: 1 }) },
  { ix: "claim_marketing_v2", idl: lpIdl, via: "buildClaimMarketingV2Instruction",
    build: () => lp.buildClaimMarketingV2Instruction({ mint: MINT, claimant: USER, points: 1n, proof: [] }) },
  { ix: "claim_marketing", idl: lpIdl, via: "buildClaimMarketingInstructionRetiredV1 (the retired v1 wire — used only by the retirement spec)",
    build: () => lp.buildClaimMarketingInstructionRetiredV1({ mint: MINT, claimant: USER, points: 1n, proof: [] }) },
  // ── Pre-launch marketing's founder writes (2026-10-17) — both modules ──
  { ix: "set_marketing_mode", idl: lpIdl, via: "buildSetMarketingModeInstruction",
    build: () => lp.buildSetMarketingModeInstruction({ founder: CREATOR, mint: MINT, expectedVersion: 0, mode: "WHITELIST" }) },
  { ix: "set_marketing_mode", idl: lpIdl, via: "ixSetMarketingMode",
    build: () => mkt.ixSetMarketingMode({ founder: CREATOR, mint: MINT, expectedVersion: 3, mode: "OPEN" }) },
  { ix: "set_marketing_member", idl: lpIdl, via: "buildSetMarketingMemberInstruction",
    build: () => lp.buildSetMarketingMemberInstruction({ founder: CREATOR, mint: MINT, wallet: K(27), status: "APPROVED" }) },
  { ix: "set_marketing_member", idl: lpIdl, via: "ixSetMarketingMember",
    build: () => mkt.ixSetMarketingMember({ founder: CREATOR, mint: MINT, wallet: K(27), status: "REMOVED" }) },
  { ix: "publish_curated_snapshot", idl: lpIdl, via: "buildPublishCuratedSnapshotInstruction",
    build: () => lp.buildPublishCuratedSnapshotInstruction({ founder: CREATOR, mint: MINT, root: new Uint8Array(32).fill(1), participantCount: 3, expectedTotalClaimed: 7n }) },
  { ix: "publish_curated_snapshot", idl: lpIdl, via: "ixPublishCuratedSnapshot",
    build: () => mkt.ixPublishCuratedSnapshot({ founder: CREATOR, mint: MINT, root: new Uint8Array(32).fill(1), participantCount: 3, expectedTotalClaimed: 7n }) },
  { ix: "settle_marketing", idl: lpIdl, via: "buildSettleMarketingInstruction",
    build: () => lp.buildSettleMarketingInstruction({ mint: MINT }) },
  { ix: "pay_paper_hands_tax", idl: lpIdl, via: "buildPayPaperHandsTaxInstruction",
    build: () => lp.buildPayPaperHandsTaxInstruction({ mint: MINT, payer: USER, founder: CREATOR, teamWallet: null, excess: 1n }) },
  /* ── Zero Capital (2026-11-06, docs/zero-capital-launch-2026-11-06.md §8.1) ──
   * create_launch_zerocap is v2's eleven args (91 B, EXACT by 2c) over v2's 17
   * accounts plus FOUR appended: zerocap_config (read), zerocap_grant (w),
   * zerocap_vault (w), zerocap_program, then quote_lock (w) — 22 named slots. Both optional
   * marketing branches get a case, as the split create does; 2g pins the
   * CONTENT of the four appended slots. The grant's claim is an instruction OF
   * sigma_zerocap: nine named slots, 8 data bytes (no args). Its Gold hook
   * extras are NOT in the builder — appendZerocapClaimHookAccounts adds them,
   * the claim_marketing_v2 precedent — so the bare prefix is what is measured. */
  { ix: "create_launch_zerocap", idl: lpIdl, via: "buildCreateLaunchZerocapInstruction (team 10 / dev 20 / holders 20, hour 9, no marketing — both optional slots None)",
    build: () => lp.buildCreateLaunchZerocapInstruction({ ...SPLIT_ARGS, hourUtc: 9, teamWallet: TEAM_WALLET, teamBps: 10, devBps: 20, holdersBps: 20, marketingBps: 0, marketingWindowSeconds: 0 }) },
  { ix: "create_launch_zerocap", idl: lpIdl, via: "buildCreateLaunchZerocapInstruction (dev 50, marketing 5% over 7 d — the allocation and its vault in the optional slots)",
    build: () => lp.buildCreateLaunchZerocapInstruction({ ...SPLIT_ARGS, hourUtc: 255, teamWallet: null, teamBps: 0, devBps: 50, holdersBps: 0, marketingBps: 500, marketingWindowSeconds: 7 * 86_400 }) },
  { ix: "claim", idl: zcIdl, via: "buildZerocapClaimInstruction",
    build: () => lp.buildZerocapClaimInstruction({ mint: MINT, creator: SIGNING_CREATOR }) },
  // The sustained-FDV hold (founder change 2, 2026-11-06): arm and challenge
  // share the program's `Arm` struct — caller (signer, NOT writable) · grant
  // (w) · mint · market — four slots, no args. The app sends arm; the indexer's
  // crank sends challenge; both wires are measured here so neither can drift.
  { ix: "arm", idl: zcIdl, via: "buildZerocapArmInstruction",
    build: () => lp.buildZerocapArmInstruction({ caller: SIGNING_CREATOR, mint: MINT }) },
  { ix: "challenge", idl: zcIdl, via: "buildZerocapChallengeInstruction",
    build: () => lp.buildZerocapChallengeInstruction({ caller: SIGNING_CREATOR, mint: MINT }) },
  /* Fee sharing (2026-11-15, pivot §6.9) — all three instructions OF
   * sigma_fee_sharing. create is fifteen named slots, no args, no tail (the
   * creator signs; the config is written by the program and is NOT a
   * transaction signer). The lock and the distribution are seven named slots
   * each, then ONE WRITABLE ACCOUNT PER SHAREHOLDER in the list's order — a
   * fixed tail for a fixed list, pinned as `remaining` so a builder that
   * stopped sending the recipients cannot pass on the prefix alone. 2i pins
   * the CONTENT of every slot and the lock's argument bytes exactly. */
  { ix: "create_fee_sharing_config", idl: fshIdl, via: "buildCreateFeeSharingConfigInstruction",
    build: () => fsh.buildCreateFeeSharingConfigInstruction({ mint: MINT, creator: SIGNING_CREATOR }) },
  { ix: "update_fee_shares_v2", idl: fshIdl, remaining: 3, via: "buildUpdateFeeSharesV2Instruction (three shareholders — 50% / 33.33% / 16.67% — one writable recipient each)",
    build: () => fsh.buildUpdateFeeSharesV2Instruction({ mint: MINT, admin: SIGNING_CREATOR, shareholders: [{ address: K(41), shareBps: 5_000 }, { address: K(42), shareBps: 3_333 }, { address: K(43), shareBps: 1_667 }] }) },
  { ix: "distribute_creator_fees_v2", idl: fshIdl, remaining: 3, via: "buildDistributeCreatorFeesV2Instruction (the same three recipients, any payer)",
    build: () => fsh.buildDistributeCreatorFeesV2Instruction({ mint: MINT, payer: USER, shareholders: [K(41), K(42), K(43)] }) },
];
CASES.push(...MORE);

console.log("\n── 2. Every builder matches its instruction's account list ──");
let compared = 0;
const rows: string[] = [];

for (const c of CASES) {
  const spec = c.idl.instructions.find((i) => i.name === c.ix);
  if (!spec) {
    check(false, `${c.via} → instruction "${c.ix}" is not in the IDL`,
      `The client builds an instruction the program does not declare. Either the builder is dead ` +
      `or the IDL is stale (\`anchor build\`).`);
    continue;
  }
  let built: TransactionInstruction;
  try {
    built = c.build();
  } catch (e) {
    check(false, `${c.via} → threw while building`, String((e as Error).message).slice(0, 220));
    continue;
  }
  compared += 1;

  const trailing = c.remaining ?? 0;
  const got = built.keys.length, want = spec.accounts.length + trailing;
  const ok = got === want;
  check(ok, `${c.ix.padEnd(14)} ${String(got).padStart(2)} accounts from ${c.via}`,
    ok ? undefined :
    `PROGRAM WANTS ${want}${trailing ? ` (${spec.accounts.length} declared + ${trailing} remaining by design)` : ""}, CLIENT SENDS ${got}. ` +
    `Anchor matches POSITIONALLY, so every slot from the\n` +
    `        first difference onward is wrong and the failure surfaces as a seed/constraint error naming\n` +
    `        an account that is not the problem.\n` +
    `        program: ${spec.accounts.map((a, i) => `${i}:${a.name}${a.optional ? "?" : ""}`).join(" ")}`);

  if (ok) {
    const bad: string[] = [];
    spec.accounts.forEach((a, i) => {
      const k = built.keys[i];
      if (!!a.signer !== k.isSigner) bad.push(`${i}:${a.name} signer idl=${!!a.signer} client=${k.isSigner}`);
      // An Anchor "None" optional is encoded as the program id and is never writable,
      // so a writable mismatch on an omitted optional is expected, not a defect.
      const isNone = a.optional && k.pubkey.equals(new PublicKey(c.idl.address));
      if (!isNone && !!a.writable !== k.isWritable) bad.push(`${i}:${a.name} writable idl=${!!a.writable} client=${k.isWritable}`);
    });
    check(bad.length === 0, `  └ and every slot's signer/writable role matches`, bad.join("\n        "));
    rows.push(`  ${bad.length === 0 ? "✓" : "✗"} ${c.ix.padEnd(14)} ${String(got).padStart(2)}/${String(want).padEnd(2)}  ${c.via}`);
  } else {
    rows.push(`  ✗ ${c.ix.padEnd(14)} ${String(got).padStart(2)}/${String(want).padEnd(2)}  ${c.via}`);
  }
}

console.log("\n── 2b. The quote slots carry the RIGHT ACCOUNTS, not just the right count ──");
{
  // ⚠️ THE COUNT BEING RIGHT IS WHAT HID THE BUG FOR THREE REVIEWS.
  // Every DEX builder sent its seven (or four) quote slots as OPTIONAL_NONE()
  // unconditionally. Section 2 above was GREEN — 19/19 on swap, 16/16 on both
  // liquidity builders — because it measures length and signer/writable roles,
  // and Anchor's None sentinel satisfies both. Meanwhile the client could not
  // trade a quote pool at all: the program reads ["pool_quote", mint], finds it
  // non-empty, takes the quote branch, and reverts with QuoteVaultMissing on the
  // first None it needs.
  //
  // So this section asserts CONTENT, in BOTH directions, which is the only way
  // the claim "the client has a quote path" can be measured:
  //   • SOL pool   -> every optional quote slot IS the program id (Anchor None)
  //   • QUOTE pool -> every quote slot is the SUPPLIED account, and NONE of them
  //                   is the program id
  // The second half is what a count check cannot see. The first half matters too:
  // without it, a builder that sent real accounts unconditionally would pass, and
  // that reverts on every SOL pool — the same defect mirrored.
  const QMINT = K(20), QPROG = K(21), UQ = K(22), TQ = K(23), CQ = K(24), RQ = K(25);
  const leg = {
    quoteMint: QMINT, quoteTokenProgram: QPROG, userQuote: UQ,
    treasuryQuote: TQ, creatorQuote: CQ, referrerQuote: RQ,
  };
  const pqVault = dex.deriveDexPoolQuoteVault(MINT);
  const DEXID = new PublicKey(dexIdl.address);

  // name -> the account the QUOTE build must carry in that slot.
  const EXPECT: Record<string, Record<string, PublicKey>> = {
    swap: {
      pool_quote_vault: pqVault, quote_mint: QMINT, user_quote: UQ,
      treasury_quote: TQ, creator_quote: CQ, referrer_quote: RQ,
      quote_token_program: QPROG,
    },
    add_liquidity: {
      pool_quote_vault: pqVault, quote_mint: QMINT, user_quote: UQ,
      quote_token_program: QPROG,
    },
    remove_liquidity: {
      pool_quote_vault: pqVault, quote_mint: QMINT, user_quote: UQ,
      quote_token_program: QPROG,
    },
  };

  const BUILD: Record<string, (q: unknown) => TransactionInstruction> = {
    swap: (q) => dex.buildSwapInstruction({
      mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY,
      creator: CREATOR, referrer: K(9),
      amountIn: 1n, minOut: 0n, solToToken: true, quote: q as never,
    }),
    add_liquidity: (q) => dex.buildAddLiquidityInstruction({
      mint: MINT, user: USER, userToken: TOKEN,
      solIn: 1n, maxTokenIn: 1n, minLpOut: 0n, quote: q as never,
    }),
    remove_liquidity: (q) => dex.buildRemoveLiquidityInstruction({
      mint: MINT, user: USER, userToken: TOKEN,
      lpIn: 1n, minSolOut: 0n, minTokenOut: 0n, quote: q as never,
    }),
  };

  for (const ixName of Object.keys(EXPECT)) {
    const spec = dexIdl.instructions.find((i) => i.name === ixName);
    if (!spec) { check(false, `${ixName}: not in the DEX IDL`); continue; }
    const idxOf = (n: string) => spec.accounts.findIndex((a) => a.name === n);

    // ── SOL pool: every optional quote slot must be None ──
    const solIx = BUILD[ixName](null);
    const notNone: string[] = [];
    for (const n of Object.keys(EXPECT[ixName])) {
      const i = idxOf(n);
      if (i < 0) { notNone.push(`${n} missing from the IDL`); continue; }
      if (!solIx.keys[i].pubkey.equals(DEXID)) notNone.push(`${i}:${n}`);
    }
    check(notNone.length === 0,
      `${ixName.padEnd(16)} SOL pool  — all ${Object.keys(EXPECT[ixName]).length} quote slots are Anchor None`,
      notNone.join(", ") + "\n        A real account here reverts every SOL-pool call.");

    // ── QUOTE pool: every slot must be the supplied account ──
    const qIx = BUILD[ixName](leg);
    const wrong: string[] = [];
    for (const [n, want] of Object.entries(EXPECT[ixName])) {
      const i = idxOf(n);
      if (i < 0) { wrong.push(`${n} missing from the IDL`); continue; }
      const got = qIx.keys[i].pubkey;
      if (got.equals(DEXID)) {
        wrong.push(`${i}:${n} is still Anchor None — the builder cannot express it`);
      } else if (!got.equals(want)) {
        wrong.push(`${i}:${n} got ${got.toBase58().slice(0, 8)}… want ${want.toBase58().slice(0, 8)}…`);
      }
    }
    check(wrong.length === 0,
      `  └ ${ixName.padEnd(14)} QUOTE pool — every quote slot carries its real account`,
      wrong.join("\n        "));

    // The vault and the trader's account must be WRITABLE or the transfer fails.
    const mustWrite = ["pool_quote_vault", "user_quote"];
    const notWritable = mustWrite
      .filter((n) => idxOf(n) >= 0 && !qIx.keys[idxOf(n)].isWritable)
      .map((n) => `${idxOf(n)}:${n}`);
    check(notWritable.length === 0,
      `  └ ${ixName.padEnd(14)} and the vault + trader slots are writable`,
      notWritable.join(", "));
  }
}

console.log("\n── 2d. Big Red's optional slots carry the RIGHT ACCOUNTS, both branches ──");
{
  // The 2b lesson, applied to the launchpad's Big Red instructions: every quote
  // slot is an Anchor Optional, so a builder that sent None unconditionally
  // (or a real account unconditionally) passes section 2 and fails on chain —
  // QuoteVaultMismatch on a quote market, or a revert on every SOL market.
  // Assert CONTENT in both directions, plus the residue slots on reclaim,
  // whose "pass only when the ATA exists" rule is the AccountNotInitialized
  // trap the builder's docblock describes.
  const LPID = new PublicKey(lpIdl.address);
  const idx = (ix: string, n: string) => {
    const spec = lpIdl.instructions.find((i) => i.name === ix)!;
    return spec.accounts.findIndex((a) => a.name === n);
  };
  const assertNone = (ix: string, built: TransactionInstruction, names: string[], label: string) => {
    const bad = names.filter((n) => idx(ix, n) < 0 || !built.keys[idx(ix, n)].pubkey.equals(LPID)).map((n) => `${idx(ix, n)}:${n}`);
    check(bad.length === 0, `${ix.padEnd(16)} ${label} — ${names.length} optional slot(s) are Anchor None`, bad.join(", "));
  };
  const assertReal = (ix: string, built: TransactionInstruction, names: string[], label: string) => {
    const bad = names
      .filter((n) => idx(ix, n) < 0 || built.keys[idx(ix, n)].pubkey.equals(LPID))
      .map((n) => `${idx(ix, n)}:${n}`);
    check(bad.length === 0, `  └ ${ix.padEnd(14)} ${label} — every slot carries a real account`, bad.join(", "));
  };
  const BR_QUOTE_SLOTS = {
    top_up_big_red: ["big_red_quote_vault", "payer_quote", "quote_mint", "quote_token_program"],
    execute_big_red: ["big_red_quote_vault", "pool_quote_vault", "quote_mint", "dex_treasury_quote", "creator_quote", "quote_token_program"],
    reclaim_big_red: ["big_red_quote_vault", "creator_quote", "quote_mint", "quote_token_program"],
  } as const;

  // configure_big_red: TWO trailing remaining accounts when enabling and none
  // otherwise. The program finds both BY KEY/CONTENT: the ["split", mint]
  // record, its only sight of the dev share — Big Red redirects the dev share
  // and nothing else (pivot O3), so a split that gives the dev 0 bps has
  // nothing to redirect (BigRedNothingToRedirect) — and the mint, which is
  // how a LEGACY market with no record is refused when its mint is
  // Gold-hooked (GoldMarket, the retired kind). A build that dropped the
  // record would enable an inert Big Red on a dev-0 split — the defect the
  // count check in section 2 cannot see on its own, since the declared prefix
  // would be intact. Both read-only and unsigned: the program only decodes a
  // TransferHook extension and a LaunchSplit. (`declared + 1` was the pin
  // until the split append; it is `declared + 2` now, deliberately.)
  {
    const cfgOn: TransactionInstruction = lp.buildConfigureBigRedInstruction({ mint: MINT, creator: CREATOR, enabled: true, buybackBps: 5000, targetSol: 0n });
    const cfgOff: TransactionInstruction = lp.buildConfigureBigRedInstruction({ mint: MINT, creator: CREATOR, enabled: false, buybackBps: 0, targetSol: 0n });
    const declared = lpIdl.instructions.find((i) => i.name === "configure_big_red")!.accounts.length;
    const SPLIT_PDA: PublicKey = lp.deriveLaunchSplit(MINT)[0];
    const mintTail = cfgOn.keys[declared];
    const cfgTail = cfgOn.keys[cfgOn.keys.length - 1];
    check(cfgOn.keys.length === declared + 2 && !!mintTail && mintTail.pubkey.equals(MINT) && !mintTail.isSigner && !mintTail.isWritable,
      `configure_big_red enabled=true  — the MINT is the first trailing remaining account, read-only, unsigned`,
      `keys=${cfgOn.keys.length} (declared ${declared}); keys[${declared}]=${mintTail?.pubkey.toBase58().slice(0, 8)}… signer=${mintTail?.isSigner} writable=${mintTail?.isWritable}`);
    check(cfgOn.keys.length === declared + 2 && cfgTail.pubkey.equals(SPLIT_PDA) && !cfgTail.isSigner && !cfgTail.isWritable,
      `  └ and the ["split", mint] record is the second (last), read-only, unsigned — the program's only sight of the dev share`,
      `tail=${cfgTail.pubkey.toBase58().slice(0, 8)}… want ${SPLIT_PDA.toBase58().slice(0, 8)}… signer=${cfgTail.isSigner} writable=${cfgTail.isWritable}`);
    check(cfgOff.keys.length === declared && !cfgOff.keys.some((k) => k.pubkey.equals(MINT) || k.pubkey.equals(SPLIT_PDA)),
      `  └ configure_big_red enabled=false — exactly the ${declared} declared accounts, no mint, no split record (nothing to refuse on the way off)`,
      `keys=${cfgOff.keys.length}`);
  }

  const topSol = lp.buildTopUpBigRedInstruction({ mint: MINT, payer: USER, amount: 1n });
  const topQ = lp.buildTopUpBigRedInstruction({ mint: MINT, payer: USER, amount: 1n, quote: BR_QUOTE });
  assertNone("top_up_big_red", topSol, [...BR_QUOTE_SLOTS.top_up_big_red], "SOL market");
  assertReal("top_up_big_red", topQ, [...BR_QUOTE_SLOTS.top_up_big_red], "QUOTE market");
  check(topQ.keys[idx("top_up_big_red", "quote_mint")].pubkey.equals(BR_QUOTE.quoteMint), "  └ top_up_big_red  quote_mint is the supplied mint");

  const exSol = lp.buildExecuteBigRedInstruction({ mint: MINT, creator: CREATOR, cranker: USER, dexTreasury: TREASURY, tokenProgram: BR_TOKEN_PROGRAM });
  const exQ = lp.buildExecuteBigRedInstruction({ mint: MINT, creator: CREATOR, cranker: USER, dexTreasury: TREASURY, tokenProgram: BR_TOKEN_PROGRAM, quote: BR_QUOTE });
  assertNone("execute_big_red", exSol, [...BR_QUOTE_SLOTS.execute_big_red, "referrer_quote"], "SOL market");
  assertReal("execute_big_red", exQ, [...BR_QUOTE_SLOTS.execute_big_red], "QUOTE market");
  // The fire never names a referrer (the program passes `referrer: None`), so
  // referrer_quote stays None on a quote market too — a real account there
  // would be paired with no referrer and wasted.
  check(exQ.keys[idx("execute_big_red", "referrer_quote")].pubkey.equals(LPID), "  └ execute_big_red referrer_quote stays None on a QUOTE market (the fire names no referrer)");
  // The two REQUIRED probes are real addresses on BOTH markets.
  check(!exSol.keys[idx("execute_big_red", "pool_quote")].pubkey.equals(LPID) && !exSol.keys[idx("execute_big_red", "quote_config")].pubkey.equals(LPID),
    "  └ execute_big_red pool_quote + quote_config probes are always real addresses");
  // dex_program is pinned by address on chain; the client must send the DEX id,
  // not the launchpad's. The gate pins both envs to the IDLs, so compare.
  check(exSol.keys[idx("execute_big_red", "dex_program")].pubkey.equals(new PublicKey(dexIdl.address)),
    "  └ execute_big_red dex_program is the DEX program id (not the launchpad's)");

  const recNone = lp.buildReclaimBigRedInstruction({ mint: MINT, creator: CREATOR, tokenProgram: BR_TOKEN_PROGRAM });
  const recRes = lp.buildReclaimBigRedInstruction({ mint: MINT, creator: CREATOR, tokenProgram: BR_TOKEN_PROGRAM, residue: { tokens: true, lp: true } });
  const recQ = lp.buildReclaimBigRedInstruction({ mint: MINT, creator: CREATOR, tokenProgram: BR_TOKEN_PROGRAM, quote: BR_QUOTE });
  assertNone("reclaim_big_red", recNone, [...BR_QUOTE_SLOTS.reclaim_big_red, "vault_token", "creator_token", "vault_lp", "creator_lp", "lp_mint"], "no residue, SOL");
  assertReal("reclaim_big_red", recRes, ["vault_token", "creator_token", "vault_lp", "creator_lp", "lp_mint"], "token + LP residue");
  assertReal("reclaim_big_red", recQ, [...BR_QUOTE_SLOTS.reclaim_big_red], "QUOTE market");
  // lp_mint rides with the LP slots and ONLY with them (LpMintRequired is the
  // program's error when it is missing; AccountNotInitialized when it is sent
  // for a market whose DEX pool was never created).
  const recTokOnly = lp.buildReclaimBigRedInstruction({ mint: MINT, creator: CREATOR, tokenProgram: BR_TOKEN_PROGRAM, residue: { tokens: true, lp: false } });
  check(recTokOnly.keys[idx("reclaim_big_red", "lp_mint")].pubkey.equals(LPID) && !recTokOnly.keys[idx("reclaim_big_red", "vault_token")].pubkey.equals(LPID),
    "  └ reclaim_big_red token-only residue passes the token slots and leaves lp_mint None");
}

console.log("\n── 2g. Pre-launch marketing (2026-10-17): the claim names THIS allocation's gate and THIS claimant's member; the founder's writes carry the wallet as an arg ──");
{
  // Section 2 sees claim_marketing_v2 as fourteen slots with the right roles;
  // it cannot see that the last two are the RIGHT PDAs. A builder that passed
  // another wallet's member (or another allocation's gate) would be refused
  // by the seeds on chain — after the prompt — and one that passed nothing
  // would not build. So assert content, as 2e/2f do.
  try {
    const alloc: PublicKey = lp.deriveMarketingAllocation(MINT)[0];
    const gate: PublicKey = lp.deriveMarketingGate(alloc)[0];
    const member: PublicKey = lp.deriveMarketingMember(alloc, USER)[0];
    const v2: TransactionInstruction = mkt.ixClaim({ mint: MINT, claimant: USER, points: 7n, proof: [new Uint8Array(32).fill(9)] });
    const v1: TransactionInstruction = lp.buildClaimMarketingInstructionRetiredV1({ mint: MINT, claimant: USER, points: 7n, proof: [new Uint8Array(32).fill(9)] });
    const g = v2.keys[12], m = v2.keys[13];
    check(v2.keys.length === 14 && !!g && g.pubkey.equals(gate) && !g.isWritable && !g.isSigner && !!m && m.pubkey.equals(member) && !m.isWritable && !m.isSigner,
      "the live claim (ixClaim) ends in ['mgate', allocation] and ['mmember', allocation, claimant] — read-only, unsigned",
      `slot 12 ${g?.pubkey.toBase58().slice(0, 8)}… slot 13 ${m?.pubkey.toBase58().slice(0, 8)}…`);
    check(v2.keys.slice(0, 12).every((k, i) => k.pubkey.equals(v1.keys[i]!.pubkey) && k.isWritable === v1.keys[i]!.isWritable && k.isSigner === v1.keys[i]!.isSigner),
      "  └ and its first twelve are v1's, slot for slot (the IDL's v2 list is v1's then the two)");
    check(Buffer.from(v2.data.subarray(8)).equals(Buffer.from(v1.data.subarray(8))),
      "  └ and its args are v1's byte for byte (points u64, proof Vec) — only the discriminator differs");
    const mem: TransactionInstruction = lp.buildSetMarketingMemberInstruction({ founder: CREATOR, mint: MINT, wallet: K(27), status: "REMOVED" });
    check(Buffer.from(mem.data.subarray(8, 40)).equals(K(27).toBuffer()) && mem.data[40] === 2 && mem.data.length === 41,
      "set_marketing_member: the 32 bytes after the discriminator are the WALLET, then status 2 (removed) — 41 bytes");
    check(mem.keys[2]!.pubkey.equals(lp.deriveMarketingMember(alloc, K(27))[0]) && mem.keys[1]!.pubkey.equals(gate),
      "  └ and its member slot is ['mmember', allocation, THAT wallet], its gate slot this allocation's gate");
    const signers = mem.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58());
    check(signers.length === 1 && signers[0] === CREATOR.toBase58(), "  └ and the founder is the one and only signer (it pays both rents)");
    let founderMsg = "";
    try { lp.buildSetMarketingMemberInstruction({ founder: CREATOR, mint: MINT, wallet: CREATOR, status: "APPROVED" }); } catch (e) { founderMsg = String((e as Error).message); }
    check(/MARKETING_FOUNDER_MEMBER/.test(founderMsg), "  └ the founder's own wallet is refused client-side (the program's MarketingFounderCannotClaim)", founderMsg || "built");
    const mode: TransactionInstruction = lp.buildSetMarketingModeInstruction({ founder: CREATOR, mint: MINT, expectedVersion: 0x01020304, mode: "WHITELIST" });
    check(mode.data.length === 13 && mode.data.readUInt32LE(8) === 0x01020304 && mode.data[12] === 1,
      "set_marketing_mode: expected_version u32 LE then mode 1 (whitelist) — 13 bytes");
    // MOVED BY DESIGN (review fix, 2026-10-17): 44 → 52 bytes — the
    // undeployed instruction took expected_total_claimed, the compare-and-swap
    // a claim landing mid-publish trips (MarketingCuratedClaimsMoved, 6102).
    const pub: TransactionInstruction = lp.buildPublishCuratedSnapshotInstruction({ founder: CREATOR, mint: MINT, root: new Uint8Array(32).fill(5), participantCount: 9, expectedTotalClaimed: 0x0a0b_0c0d_0e0f_1011n });
    check(pub.keys[0]!.pubkey.equals(alloc) && pub.keys[0]!.isWritable && pub.keys[1]!.pubkey.equals(CREATOR) && pub.keys[1]!.isSigner && pub.data.length === 52 && pub.data.readUInt32LE(40) === 9 && pub.data.readBigUInt64LE(44) === 0x0a0b_0c0d_0e0f_1011n,
      "publish_curated_snapshot: the allocation (writable) and the FOUNDER signing; root, participant_count, then expected_total_claimed u64 LE — 52 bytes");
    let casMsg = "";
    try { lp.buildPublishCuratedSnapshotInstruction({ founder: CREATOR, mint: MINT, root: new Uint8Array(32).fill(5), participantCount: 9, expectedTotalClaimed: -1n }); } catch (e) { casMsg = String((e as Error).message); }
    check(/expectedTotalClaimed must be a bigint/.test(casMsg), "  └ a negative compare-and-swap figure is refused client-side, never wrapped into a u64", casMsg || "built");
  } catch (e) {
    check(false, "the pre-launch marketing builders are callable",
      `${String((e as Error).message).slice(0, 200)}\n` +
      `        programs.ts must export buildClaimMarketingV2Instruction, buildClaimMarketingInstructionRetiredV1, ` +
      `buildSetMarketingModeInstruction, buildSetMarketingMemberInstruction, buildPublishCuratedSnapshotInstruction, ` +
      `deriveMarketingGate and deriveMarketingMember — docs/pre-launch-marketing-2026-10-17.md §3.4.`);
  }
}

console.log("\n── 2e. set_launch_referral carries the PARTNER's wallet, not some other key ──");
{
  // The 2b/2d lesson again: a count and a length cannot tell a correct builder
  // from one that serialises the wrong 32 bytes. Four of this instruction's five
  // keys are PDAs or fixed program ids, so the only thing a client can get
  // wrong is WHICH pubkey goes in the arg — and the two most plausible wrong
  // answers are the creator (the program refuses it, `SelfReferral`) and the
  // mint (which refuses nothing: it would silently route 10 bps of every trade
  // to an address nobody can spend from, for the life of the curve, with no
  // setter to correct it). So assert the arg IS the wallet, positionally.
  //
  // Wrapped because a missing builder must FAIL here rather than throw and take
  // the rest of the gate's output with it.
  const WALLET = K(26);
  try {
    const ix: TransactionInstruction = lp.buildSetLaunchReferralInstruction({
      mint: MINT, creator: CREATOR, wallet: WALLET,
    });
    const arg = Buffer.from(ix.data.subarray(8, 40));
    check(arg.equals(WALLET.toBuffer()),
      "the 32 bytes after the discriminator are the referral WALLET",
      `got ${new PublicKey(arg).toBase58()}; wallet ${WALLET.toBase58()}, creator ${CREATOR.toBase58()}, mint ${MINT.toBase58()}`);
    // The creator pays the PDA's rent and signs the one-shot; nothing else may.
    const signers = ix.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58());
    check(signers.length === 1 && signers[0] === CREATOR.toBase58(),
      "and the creator is the one and only signer",
      `signers: ${signers.join(", ") || "none"}`);
    check(!ix.keys.some((k) => k.pubkey.equals(WALLET)),
      "and the wallet travels as an ARG, not as an account (the program stores it; it is never touched here)");
  } catch (e) {
    check(false, "buildSetLaunchReferralInstruction is callable",
      `${String((e as Error).message).slice(0, 200)}\n` +
      `        src/lib/solana/programs.ts must export buildSetLaunchReferralInstruction ` +
      `({ mint, creator, wallet }) — spec §1.6. The instruction is in the IDL.`);
  }
}

console.log("\n── 2f. The split (pivot §6.3): the create carries the ['split', mint] record, and trades append launchSplitKeys — the record, the team destination when the team has a share, the Gold pair ──");
{
  // The 2b/2d lesson once more, for THE create since the pivot. Section 2
  // sees create_launch_split as 17 slots with the right flags; it cannot see
  // that slot 10 is THIS market's ["split", mint] (a stranger's PDA fails on
  // chain as a seeds violation, after the prompt), or that the marketing
  // slots are None exactly when marketing_bps is 0. And buy/sell gained no
  // named slot — the record rides in REMAINING accounts like the referral
  // did — so nothing in section 2 measures WHICH accounts the builders
  // append. A client that silently stopped appending the record would not
  // trade green: the program refuses a hooked mint without it (SplitMissing)
  // — but only on chain, after a signature. So assert CONTENT here.
  try {
    const spec = lpIdl.instructions.find((i) => i.name === "create_launch_split")!;
    const idx = (n: string) => spec.accounts.findIndex((a) => a.name === n);
    const SPLIT_PDA: PublicKey = lp.deriveLaunchSplit(MINT)[0];
    const lpId = new PublicKey(lpIdl.address);
    const { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } = require("@solana/spl-token");
    const bare = { ...SPLIT_ARGS, hourUtc: 255, teamWallet: null, teamBps: 0, devBps: 50, holdersBps: 0, marketingBps: 0, marketingWindowSeconds: 0 };
    const ix: TransactionInstruction = lp.buildCreateLaunchSplitInstruction(bare);
    const rec = ix.keys[idx("launch_split")];
    check(idx("launch_split") >= 0 && !!rec && rec.pubkey.equals(SPLIT_PDA) && rec.isWritable && !rec.isSigner,
      `create_launch_split slot ${idx("launch_split")} (launch_split) is the derived ["split", mint] PDA — writable (created here), unsigned`,
      `slot=${rec?.pubkey.toBase58().slice(0, 8)}… want ${SPLIT_PDA.toBase58().slice(0, 8)}… signer=${rec?.isSigner} writable=${rec?.isWritable}`);
    const mintSlot = ix.keys[idx("mint")]!;
    check(!mintSlot.isSigner && mintSlot.isWritable,
      "  └ the mint is writable and NOT a signer — the client creates it with its hook extension earlier in the same transaction");
    check(ix.keys[idx("token_program")]!.pubkey.equals(TOKEN_2022_PROGRAM_ID),
      "  └ token_program is Token-2022, pinned — every split mint carries the composite hook");
    check(ix.keys[idx("gold_program")]!.pubkey.equals(goldPda.goldProgramId()) && ix.keys[idx("gold_config")]!.pubkey.equals(goldPda.goldConfigPda(MINT)) && ix.keys[idx("gold_vault")]!.pubkey.equals(goldPda.goldVaultPda(MINT)) && ix.keys[idx("extra_account_meta_list")]!.pubkey.equals(goldPda.extraAccountMetasPda(MINT)),
      "  └ gold_program / gold_config / gold_vault / extra_account_meta_list are the Gold program and its three PDAs for THIS mint (the create CPIs sigma_gold::initialize)");
    check(ix.keys[idx("marketing_allocation")]!.pubkey.equals(lpId) && ix.keys[idx("marketing_vault")]!.pubkey.equals(lpId) && !ix.keys[idx("marketing_allocation")]!.isWritable,
      "  └ marketing_allocation / marketing_vault are Anchor None (the program id, read-only) when marketing_bps is 0");
    const mk: TransactionInstruction = lp.buildCreateLaunchSplitInstruction({ ...bare, marketingBps: 2000, marketingWindowSeconds: 7 * 86_400 });
    check(mk.keys[idx("marketing_allocation")]!.pubkey.equals(lp.deriveMarketingAllocation(MINT)[0]) && mk.keys[idx("marketing_allocation")]!.isWritable
      && mk.keys[idx("marketing_vault")]!.pubkey.equals(lp.deriveMarketingVault(MINT)[0]) && mk.keys[idx("marketing_vault")]!.isWritable,
      "  └ …and the ['allocation', mint] ledger and ['marketing_vault', mint] vault, writable, when it is not");
    // Refusals BEFORE a signature — the one rule (validateLaunchSplit) the
    // form, the routes and the EVM hook apply, applied by the builder too.
    const refuse = (label: string, args: Record<string, unknown>, re: RegExp) => {
      let msg = "";
      try { lp.buildCreateLaunchSplitInstruction({ ...bare, ...args }); } catch (e) { msg = String((e as Error).message); }
      check(re.test(msg), `  └ ${label} is refused client-side (${re.source})`, msg || "built without complaint");
    };
    refuse("team + dev + holders ≠ 50", { devBps: 40 }, /SPLIT_SUM/);
    refuse("a team share without a wallet", { teamBps: 10, devBps: 40 }, /SPLIT_TEAM_WALLET_REQUIRED/);
    refuse("a wallet without a team share", { teamWallet: TEAM_WALLET }, /SPLIT_TEAM_WALLET_REQUIRED/);
    refuse("the creator as team wallet", { teamBps: 10, devBps: 40, teamWallet: CREATOR }, /SPLIT_TEAM_WALLET_REQUIRED/);
    refuse("a holders share without an hour", { devBps: 30, holdersBps: 20 }, /SPLIT_HOUR/);
    refuse("an hour without a holders share", { hourUtc: 9 }, /SPLIT_HOUR/);
    refuse("a holders share on a pair market", { devBps: 30, holdersBps: 20, hourUtc: 9, pairMarket: true }, /SPLIT_HOLDERS_ON_PAIR/);
    refuse("a marketing allocation above 20 %", { marketingBps: 2100, marketingWindowSeconds: 7 * 86_400 }, /MARKETING_BPS/);
    refuse("a marketing window under 24 h", { marketingBps: 1000, marketingWindowSeconds: 3600 }, /MARKETING_WINDOW/);
    // Pre-launch marketing's modes (2026-10-17): Founder-curated without an
    // allocation is the program's MarketingModeInvalid, refused here first;
    // a mode off the roster likewise.
    refuse("Founder-curated with no allocation", { marketingBps: 0, marketingWindowSeconds: 0, marketingMode: "CURATED" }, /MARKETING_MODE/);
    refuse("a marketing mode off the roster", { marketingBps: 1000, marketingWindowSeconds: 7 * 86_400, marketingMode: "FARMED" }, /MARKETING_MODE/);
    // WHICH create each mode sends — by discriminator and length, against the
    // IDL. A curated launch on v1 would be silently FARMED by the program
    // (Anchor ignores trailing bytes; v1 has no mode arg): the one mistake a
    // count cannot see.
    {
      const v1Disc = Buffer.from(spec.discriminator ?? []);
      const v2Spec = lpIdl.instructions.find((i) => i.name === "create_launch_split_v2");
      const v2Disc = Buffer.from(v2Spec?.discriminator ?? []);
      const farmed = { ...bare, marketingBps: 1000, marketingWindowSeconds: 7 * 86_400 };
      for (const mode of [undefined, "OPEN", "WHITELIST"] as const) {
        const f: TransactionInstruction = lp.buildCreateLaunchSplitInstruction({ ...farmed, ...(mode ? { marketingMode: mode } : {}) });
        check(Buffer.from(f.data.subarray(0, 8)).equals(v1Disc) && f.data.length === 90,
          `  └ marketing mode ${mode ?? "(default)"} sends create_launch_split v1 — the deployed 90-byte wire`,
          `disc ${Array.from(f.data.subarray(0, 8)).join(",")} length ${f.data.length}`);
      }
      const c: TransactionInstruction = lp.buildCreateLaunchSplitInstruction({ ...farmed, marketingMode: "CURATED" });
      check(!!v2Spec && Buffer.from(c.data.subarray(0, 8)).equals(v2Disc) && c.data.length === 91 && c.data[90] === 1
        && v2Spec.accounts.map((a) => a.name).join(",") === spec.accounts.map((a) => a.name).join(","),
        "  └ Founder-curated sends create_launch_split_v2 — the same 17 accounts as v1, the ten args, then marketing_mode = 1 (91 bytes)",
        `disc ${Array.from(c.data.subarray(0, 8)).join(",")} length ${c.data.length} last byte ${c.data[c.data.length - 1]}`);
      check(c.keys[idx("marketing_allocation")]!.pubkey.equals(lp.deriveMarketingAllocation(MINT)[0]) && c.keys[idx("marketing_vault")]!.isWritable,
        "  └ …and carries the allocation and its vault, writable — curated is a mode OF an allocation");
    }

    // The trade side. launchSplitKeys is the ONE helper the trade builders
    // use: the record (read-only), the team destination (writable, only with
    // a team share), then the Gold config and vault (writable — the venue
    // credits the holders' leg in the same transaction).
    const base = { mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR };
    const declaredBuy = lpIdl.instructions.find((i) => i.name === "buy")!.accounts.length;
    const declaredSell = lpIdl.instructions.find((i) => i.name === "sell")!.accounts.length;
    const trades: [string, TransactionInstruction, number, boolean][] = [
      ["buy (dev 50)", lp.buildBuyInstruction({ ...base, solIn: 1n, minTokensOut: 0n, proof: [], split: SPLIT_DEV }), declaredBuy, false],
      ["sell (dev 50)", lp.buildSellInstruction({ ...base, tokensIn: 1n, minSolOut: 0n, split: SPLIT_DEV }), declaredSell, false],
      ["buy (team 10)", lp.buildBuyInstruction({ ...base, solIn: 1n, minTokensOut: 0n, proof: [], split: SPLIT_TEAM }), declaredBuy, true],
      ["sell (team 10)", lp.buildSellInstruction({ ...base, tokensIn: 1n, minSolOut: 0n, split: SPLIT_TEAM }), declaredSell, true],
    ];
    // Review 2026-11-01: the team destination is ["fee_vault", team] under the
    // launchpad id, and the creator's ["fee_vault", creator] closes the tail.
    const teamVault: PublicKey = lp.deriveFeeVault(TEAM_WALLET)[0];
    const creatorVault: PublicKey = lp.deriveFeeVault(CREATOR)[0];
    for (const [label, trade, declared, team] of trades) {
      const tail = trade.keys.slice(declared);
      const want = team ? 5 : 4;
      const rec0 = tail[0], dest = team ? tail[1] : null, cfg = tail[team ? 2 : 1], vault = tail[team ? 3 : 2], cv = tail[team ? 4 : 3];
      check(tail.length === want && !!rec0 && rec0.pubkey.equals(SPLIT_PDA) && !rec0.isWritable && !rec0.isSigner
        && (!team || (!!dest && dest.pubkey.equals(teamVault) && dest.isWritable && !dest.isSigner))
        && !!cfg && cfg.pubkey.equals(goldPda.goldConfigPda(MINT)) && cfg.isWritable
        && !!vault && vault.pubkey.equals(goldPda.goldVaultPda(MINT)) && vault.isWritable
        && !!cv && cv.pubkey.equals(creatorVault) && cv.isWritable && !cv.isSigner,
        `${label}: exactly ${want} trailing remaining accounts — the ["split", mint] record (read-only)${team ? ", the TEAM's FEE VAULT (writable)" : ""}, the Gold config and vault (writable), then the creator's fee vault (writable)`,
        `tail=${tail.map((k) => `${k.pubkey.toBase58().slice(0, 6)}…${k.isWritable ? "w" : "-"}`).join(" ")}`);
    }
    const buyOff: TransactionInstruction = lp.buildBuyInstruction({ ...base, solIn: 1n, minTokensOut: 0n, proof: [] });
    check(buyOff.keys.length === declaredBuy + 1 && buyOff.keys[declaredBuy]!.pubkey.equals(creatorVault) && buyOff.keys[declaredBuy]!.isWritable,
      "buy with no split read → the declared accounts plus the creator's fee vault (a legacy plain mint; a HOOKED mint traded without its record is refused on chain with SplitMissing, never routed around)");
    const keysQ: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] = lp.launchSplitKeys(MINT, SPLIT_TEAM, { quoteMint: K(30), quoteTokenProgram: BR_TOKEN_PROGRAM });
    check(keysQ.length === 4 && keysQ[1]!.pubkey.equals(getAssociatedTokenAddressSync(K(30), TEAM_WALLET, true, BR_TOKEN_PROGRAM)) && keysQ[1]!.isWritable,
      "launchSplitKeys(mint, split, quote): on a pair market the team destination is the team wallet's QUOTE ATA — creator fees accrue in the paired asset");
  } catch (e) {
    check(false, "the split builders are callable",
      `${String((e as Error).message).slice(0, 200)}\n` +
      `        src/lib/solana/programs.ts must export buildCreateLaunchSplitInstruction, deriveLaunchSplit, ` +
      `deriveMarketingAllocation / deriveMarketingVault and launchSplitKeys, and buildBuy/SellInstruction must take \`split?: LaunchSplitSnapshot | null\` — pivot §6.3/§6.6.`);
  }
}

/* ── 2c. ARGUMENT BYTES ────────────────────────────────────────────────────────
 *
 * ⚠️ THE DIMENSION THIS GATE DID NOT HAVE, AND THE BREAK THAT PROVED IT.
 * Everything above compares ACCOUNTS. `create_launch` gained `delay_seconds: u32`
 * and `buildCreateLaunchInstruction` was not moved, so it emitted 41 bytes of
 * instruction data — disc(8) + LaunchMode(1) + [u8;32](32) — against a program
 * that wanted 45. Anchor deserialises args with borsh `try_from_slice`, which
 * needs the exact arg bytes, so EVERY launch from the web app failed on chain.
 * Sections 1, 2, 2b and 3 were all green: the account list never changed.
 *
 * It is the same failure shape the header of this file describes for the Big Red
 * slots, one dimension across — hand-written wire format against a program that
 * moved — so it belongs in the same gate rather than a new one.
 *
 * ⚠️ AND IT MEASURES A BOUND, NOT ALWAYS AN EQUALITY, WHICH IS REPORTED.
 * `option` payloads, `vec` lengths and `string` bytes depend on the VALUES a
 * builder is handed, so an instruction carrying one is lower-bounded only and
 * says so in its row. A fully fixed-size arg list is checked for EXACT equality.
 * A type the sizer cannot compute is a FAILURE asking for the sizer to be
 * extended — never a skip, because a skipped case is indistinguishable from a
 * passing one.
 */
console.log("\n── 2c. Every builder emits the ARG BYTES its instruction declares ──");
{
  /** Borsh size of a fixed-width IDL type, or null when it depends on a value. */
  function fixedSize(t: IdlType, idl: Idl): number | null {
    if (typeof t === "string") {
      switch (t) {
        case "bool": case "u8": case "i8": return 1;
        case "u16": case "i16": return 2;
        case "u32": case "i32": case "f32": return 4;
        case "u64": case "i64": case "f64": return 8;
        case "u128": case "i128": return 16;
        case "pubkey": case "publicKey": return 32;
        default: return null;
      }
    }
    if ("array" in t) {
      const inner = fixedSize(t.array[0], idl);
      return inner === null ? null : inner * t.array[1];
    }
    if ("defined" in t) {
      const def = (idl.types ?? []).find((d) => d.name === t.defined.name);
      if (!def) return null;
      if (def.type.kind === "enum" && def.type.variants) {
        // A C-like enum is one discriminant byte. A variant carrying fields is
        // not, and falls through to null → reported as unsizable.
        return def.type.variants.every((v) => v.fields === undefined) ? 1 : null;
      }
      if (def.type.kind === "struct" && def.type.fields) {
        // ⚠️ ADDED BECAUSE THE SIZER REFUSED RATHER THAN SKIPPED, which is the
        // whole design: diamonds' `DelegateV2Args` (173 bytes) and
        // `TransferV2Args` (141) are plain fixed-size structs, and the first run
        // of this section FAILED on both with "extend fixedSize()". A sizer that
        // had returned null-as-skip would have left the two biggest hand-rolled
        // arg blobs in the repo measured by nothing at all.
        let total = 0;
        for (const f of def.type.fields) {
          const n = fixedSize(f.type, idl);
          if (n === null) return null;
          total += n;
        }
        return total;
      }
      return null;
    }
    return null; // option / vec — variable, handled by the caller
  }

  /** [minimum bytes, exact?] for one instruction's whole arg list. */
  function argBytes(args: IdlArg[], idl: Idl): { min: number; exact: boolean; unsizable: string[] } {
    let min = 0;
    let exact = true;
    const unsizable: string[] = [];
    for (const a of args) {
      const t = a.type;
      if (typeof t === "object" && "option" in t) {
        min += 1; // the None discriminant; Some adds its payload
        exact = false;
        continue;
      }
      if (typeof t === "object" && "vec" in t) {
        min += 4; // the u32 element count; elements add their own bytes
        exact = false;
        continue;
      }
      if (t === "string" || t === "bytes") {
        min += 4;
        exact = false;
        continue;
      }
      const n = fixedSize(t, idl);
      if (n === null) {
        unsizable.push(`${a.name}: ${JSON.stringify(t)}`);
        exact = false;
        continue;
      }
      min += n;
    }
    return { min, exact, unsizable };
  }

  const argRows: string[] = [];
  let argCases = 0;
  let exactCases = 0;
  for (const c of CASES) {
    const spec = c.idl.instructions.find((i) => i.name === c.ix);
    if (!spec) continue; // already failed in section 2
    let built: TransactionInstruction;
    try {
      built = c.build();
    } catch {
      continue; // already failed in section 2
    }
    const { min, exact, unsizable } = argBytes(spec.args ?? [], c.idl);
    if (unsizable.length > 0) {
      check(false, `${c.ix.padEnd(14)} arg types this gate cannot size`,
        `${unsizable.join(", ")}\n` +
        `        EXTEND fixedSize() in this file. An arg the sizer skips is an arg\n` +
        `        nothing checks, which is how create_launch lost delay_seconds.`);
      continue;
    }
    argCases += 1;
    // The eight bytes in FRONT of the args. Several launchpad builders carry
    // their discriminator as a pasted constant (create_launch_marketing joined
    // them in v2), and a pasted constant can be pasted wrong; the length check
    // below cannot see that, the program can only say "InstructionFallbackNotFound".
    if (spec.discriminator) {
      const gotDisc = Array.from(built.data.subarray(0, 8));
      const discOk = gotDisc.length === 8 && gotDisc.every((b, i) => b === spec.discriminator![i]);
      check(discOk, `${c.ix.padEnd(14)} discriminator matches the IDL (${c.via})`,
        discOk ? undefined : `client [${gotDisc.join(", ")}] vs IDL [${spec.discriminator.join(", ")}]`);
    }
    const want = 8 + min; // 8-byte Anchor discriminator
    const got = built.data.length;
    const ok = exact ? got === want : got >= want;
    if (exact) exactCases += 1;
    check(ok,
      `${c.ix.padEnd(14)} ${String(got).padStart(3)} data bytes from ${c.via}` +
        (exact ? "" : "  (lower bound)"),
      ok ? undefined :
      `PROGRAM WANTS ${exact ? "EXACTLY" : "AT LEAST"} ${want} BYTES, CLIENT SENDS ${got}. Anchor deserialises\n` +
      `        args with borsh try_from_slice, so a short or long buffer fails the whole\n` +
      `        instruction on chain with no hint about which arg moved.\n` +
      `        program args: ${(spec.args ?? []).map((a) => `${a.name}:${JSON.stringify(a.type)}`).join(" ")}`);
    argRows.push(`  ${ok ? "✓" : "✗"} ${c.ix.padEnd(14)} ${String(got).padStart(3)}/${exact ? "=" : "≥"}${String(want).padEnd(3)}  ${c.via}`);
  }
  for (const r of argRows) console.log(r);
  // NON-VACUITY, both halves. A sizer that quietly returned null for everything
  // would leave zero cases measured and every check above unexecuted; a run with
  // no EXACT case would be lower bounds only, which cannot catch an added arg.
  check(argCases >= 6, `  └ ${argCases} builder(s) had their arg bytes measured`,
    `expected at least the 6 sigma-launchpad/dex cases that existed when this was written`);
  check(exactCases >= 1, `  └ and ${exactCases} of them are EXACT, not lower bounds`,
    `every case is variable-length, so nothing here can catch an arg being ADDED`);
}

console.log("\n── 2h. Zero Capital (2026-11-06 §8.1 + the hold): the create's five appended slots are THIS mint's zerocap PDAs, the zerocap program and the quote lock; the claim's hook extras ride separately; arm/challenge are four slots; the row layouts match the IDL ──");
{
  // The 2f lesson applied to the newest create. Section 2 sees 22 slots with
  // the right flags; it cannot see that slot 18 is THIS mint's ["zerocap",
  // mint] grant row rather than a stranger's (a seeds violation on chain,
  // after the prompt), or that the create still sends v2's wire under its own
  // discriminator — a client that sent the split discriminator with four
  // extra keys would be a plain Gold launch with no grant and no error.
  try {
    const spec = lpIdl.instructions.find((i) => i.name === "create_launch_zerocap")!;
    const v2Spec = lpIdl.instructions.find((i) => i.name === "create_launch_split_v2")!;
    const idx = (n: string) => spec.accounts.findIndex((a) => a.name === n);
    const args = { ...SPLIT_ARGS, hourUtc: 9, teamWallet: TEAM_WALLET, teamBps: 10, devBps: 20, holdersBps: 20, marketingBps: 0, marketingWindowSeconds: 0 };
    const ix: TransactionInstruction = lp.buildCreateLaunchZerocapInstruction(args);
    // The split builder emits the v2 wire only for a curated allocation, so the
    // byte comparison is made on a curated pair with the SAME inputs.
    const curated = { ...args, marketingBps: 1000, marketingWindowSeconds: 7 * 86_400, marketingMode: "CURATED" };
    const zcCurated: TransactionInstruction = lp.buildCreateLaunchZerocapInstruction(curated);
    const v2: TransactionInstruction = lp.buildCreateLaunchSplitInstruction(curated);
    check(Buffer.from(ix.data.subarray(0, 8)).equals(Buffer.from(spec.discriminator ?? [])) && ix.data.length === 91,
      "create_launch_zerocap sends its OWN discriminator over v2's 91-byte wire (marketing_mode byte always present)",
      `disc=${Array.from(ix.data.subarray(0, 8))} len=${ix.data.length}`);
    check(!Buffer.from(ix.data.subarray(0, 8)).equals(Buffer.from(v2Spec.discriminator ?? [])) && v2.data.length === 91 && zcCurated.data.subarray(8).equals(v2.data.subarray(8)),
      "  └ and the 83 arg bytes after the discriminator are byte-identical to create_launch_split_v2's for the same inputs — the eleven args in v2's order",
      `zerocap=${Buffer.from(zcCurated.data.subarray(8)).toString("hex").slice(0, 40)}… v2=${Buffer.from(v2.data.subarray(8)).toString("hex").slice(0, 40)}…`);
    // 22 since the review fix of 2026-11-06 (§8 F2b): slot 21 is the native-SOL
    // quote lock the launchpad `init`s, so init_quote_config can never
    // re-denominate a Zero Capital market's reserves away from lamports.
    check(ix.keys.length === 22, `  └ 22 slots: the split create's 17, four zerocap slots appended (17–20), then the quote lock (21)`, `got ${ix.keys.length}`);
    // The first 17 are the split create's own — same keys, same flags — except
    // the two optional marketing slots, which this case leaves None.
    const splitBare: TransactionInstruction = lp.buildCreateLaunchSplitInstruction(args);
    check(ix.keys.slice(0, 17).every((k, i) => k.pubkey.equals(splitBare.keys[i]!.pubkey) && k.isWritable === splitBare.keys[i]!.isWritable && k.isSigner === splitBare.keys[i]!.isSigner),
      "  └ slots 0–16 equal the split create's for the same inputs — keys and flags");
    const cfg = ix.keys[idx("zerocap_config")]!, grant = ix.keys[idx("zerocap_grant")]!, vault = ix.keys[idx("zerocap_vault")]!, prog = ix.keys[idx("zerocap_program")]!;
    check(idx("zerocap_config") === 17 && cfg.pubkey.equals(zcPda.zerocapConfigPda()) && !cfg.isWritable && !cfg.isSigner,
      "  └ slot 17 zerocap_config is the ['zerocap_config'] PDA, read-only",
      `slot=${cfg?.pubkey.toBase58().slice(0, 8)}… want ${zcPda.zerocapConfigPda().toBase58().slice(0, 8)}… writable=${cfg?.isWritable}`);
    check(idx("zerocap_grant") === 18 && grant.pubkey.equals(zcPda.zerocapGrantPda(MINT)) && grant.isWritable && !grant.isSigner,
      "  └ slot 18 zerocap_grant is THIS mint's ['zerocap', mint] row — writable (record_grant inits it), unsigned");
    check(idx("zerocap_vault") === 19 && vault.pubkey.equals(zcPda.zerocapVaultPda(MINT)) && vault.isWritable && !vault.isSigner,
      "  └ slot 19 zerocap_vault is THIS mint's ['zerocap_vault', mint] — writable (inited by the CPI, then minted into)");
    check(idx("zerocap_program") === 20 && prog.pubkey.equals(zcPda.zerocapProgramId()) && prog.pubkey.toBase58() === zcIdl.address && !prog.isWritable,
      "  └ slot 20 zerocap_program is sigma_zerocap's id (the IDL's address), read-only");
    const qlock = ix.keys[idx("quote_lock")]!;
    check(idx("quote_lock") === 21 && qlock.pubkey.equals(lp.deriveZerocapQuoteLock(MINT)) && qlock.isWritable && !qlock.isSigner,
      "  └ slot 21 quote_lock is THIS mint's ['quote_vault', mint] under the launchpad — writable (the create inits the NativeQuoteLock), unsigned",
      `slot=${qlock?.pubkey.toBase58().slice(0, 8)}… want ${lp.deriveZerocapQuoteLock(MINT).toBase58().slice(0, 8)}… writable=${qlock?.isWritable}`);
    // The claim: nine named slots, then SEVEN hook extras appended by
    // appendZerocapClaimHookAccounts — the Gold hook's resolution for a
    // vault→creator transfer (source owner = grant PDA, destination = creator).
    const claim: TransactionInstruction = lp.buildZerocapClaimInstruction({ mint: MINT, creator: SIGNING_CREATOR });
    const before = claim.keys.length;
    lp.appendZerocapClaimHookAccounts(claim, MINT, SIGNING_CREATOR);
    check(before === 9 && claim.keys.length === 16,
      `  └ the claim builder emits 9 named slots and appendZerocapClaimHookAccounts adds the Gold hook's 7 (${before} → ${claim.keys.length})`);
    check(claim.keys[0]!.pubkey.equals(SIGNING_CREATOR) && claim.keys[0]!.isSigner && claim.keys[1]!.pubkey.equals(zcPda.zerocapGrantPda(MINT)) && claim.keys[3]!.pubkey.equals(zcPda.zerocapVaultPda(MINT)) && claim.programId.toBase58() === zcIdl.address,
      "  └ claim: creator signs, slot 1 is the grant row, slot 3 its vault, and the instruction is addressed to sigma_zerocap");
    // The hold's two instructions (founder change 2): section 2 sees four
    // slots with the right flags; it cannot see that slot 1 is THIS mint's
    // grant row and slot 3 THIS mint's launchpad Market, or that the caller is
    // a signer the program never debits (not writable — a writable caller
    // would be a wire the program did not declare, and a stale pin here would
    // pass a builder that silently started sending one).
    for (const [name, ix] of [
      ["arm", lp.buildZerocapArmInstruction({ caller: SIGNING_CREATOR, mint: MINT })],
      ["challenge", lp.buildZerocapChallengeInstruction({ caller: SIGNING_CREATOR, mint: MINT })],
    ] as [string, TransactionInstruction][]) {
      const k = ix.keys;
      check(k.length === 4 && k[0]!.pubkey.equals(SIGNING_CREATOR) && k[0]!.isSigner && !k[0]!.isWritable,
        `  └ ${name}: four slots; slot 0 caller signs and is NOT writable (pays nothing but the fee)`);
      check(k[1]!.pubkey.equals(zcPda.zerocapGrantPda(MINT)) && k[1]!.isWritable && !k[1]!.isSigner,
        `  └ ${name}: slot 1 is THIS mint's ['zerocap', mint] row — writable (armed_at moves), unsigned`);
      check(k[2]!.pubkey.equals(MINT) && !k[2]!.isWritable && k[3]!.pubkey.equals(lp.deriveSigmaMarket(MINT)[0]) && !k[3]!.isWritable,
        `  └ ${name}: slot 2 is the mint (read, supply) and slot 3 THIS mint's launchpad Market (read by offset)`);
      check(ix.data.length === 8 && ix.programId.toBase58() === zcIdl.address,
        `  └ ${name}: a bare discriminator, addressed to sigma_zerocap`);
    }
    // The grant and config LAYOUTS the client decodes (src/lib/zerocap/pda.ts)
    // against the IDL's own struct types — derived, not pasted, so an
    // appended field the client has not learned fails here, not on a card.
    // 59 / 132 since founder change 2 (window, band, armed_at, armed_fdv
    // appended after the bumps; both accounts undeployed, so the sizes moved).
    const scalar: Record<string, number> = { pubkey: 32, u64: 8, i64: 8, u32: 4, u16: 2, u8: 1, bool: 1 };
    const layoutOf = (typeName: string): { size: number; offsets: Record<string, number> } | null => {
      const t = zcIdl.types?.find((x) => x.name === typeName);
      if (!t || t.type.kind !== "struct") return null;
      let at = 8;
      const offsets: Record<string, number> = {};
      for (const f of t.type.fields ?? []) {
        const w = typeof f.type === "string" ? scalar[f.type] : undefined;
        if (w === undefined) return null;
        offsets[f.name.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = at;
        at += w;
      }
      return { size: at, offsets };
    };
    const grantLayout = layoutOf("ZeroCapGrant"), cfgLayout = layoutOf("ZeroCapConfig");
    check(!!grantLayout && grantLayout.size === 132 && zcPda.ZEROCAP_GRANT_ACCOUNT_SIZE === 132 && JSON.stringify(grantLayout.offsets) === JSON.stringify(zcPda.ZEROCAP_GRANT_OFFSETS),
      "  └ ZeroCapGrant is 132 bytes and the client's twelve offsets equal the IDL's field order (… bump 104, vault_bump 105, unlock_window_seconds 106, challenge_band_bps 114, armed_at 116, armed_fdv_lamports 124)",
      `idl=${JSON.stringify(grantLayout)} client=${zcPda.ZEROCAP_GRANT_ACCOUNT_SIZE}/${JSON.stringify(zcPda.ZEROCAP_GRANT_OFFSETS)}`);
    check(!!cfgLayout && cfgLayout.size === 59 && zcPda.ZEROCAP_CONFIG_ACCOUNT_SIZE === 59 && JSON.stringify(cfgLayout.offsets) === JSON.stringify(zcPda.ZEROCAP_CONFIG_OFFSETS),
      "  └ ZeroCapConfig is 59 bytes and the client's five offsets equal the IDL's field order (authority 8, unlock 40, bump 48, unlock_window_seconds 49, challenge_band_bps 57)",
      `idl=${JSON.stringify(cfgLayout)} client=${zcPda.ZEROCAP_CONFIG_ACCOUNT_SIZE}/${JSON.stringify(zcPda.ZEROCAP_CONFIG_OFFSETS)}`);
    const discOf = (n: string) => zcIdl.accounts?.find((a) => a.name === n)?.discriminator ?? [];
    check(Buffer.from(discOf("ZeroCapGrant")).equals(Buffer.from(zcPda.ZEROCAP_GRANT_ACCOUNT_DISCRIMINATOR)) && Buffer.from(discOf("ZeroCapConfig")).equals(Buffer.from(zcPda.ZEROCAP_CONFIG_ACCOUNT_DISCRIMINATOR)),
      "  └ the two account discriminators the client pins are the IDL's");
  } catch (e) {
    check(false, "2h ran without throwing", String((e as Error).stack ?? e));
  }
}

console.log("\n── 2i. Fee sharing (2026-11-15, pivot §6.9): the create names THIS mint's config, record and both venue vaults; the lock and the distribution carry the shareholders in order, writable; a handed-over trade swaps the creator's and team's vaults for the handoff record and the config's vault; the layouts match the IDLs ──");
{
  // Section 2 measured COUNT and ROLE of the three builders. It cannot see
  // that slot 2 is THIS mint's config rather than any writable account, that
  // the two fee vaults are derived under two DIFFERENT program ids from the
  // same seed bytes (swap them and both are still "writable, unsigned"), or
  // that a handed-over trade stopped sending the vaults it no longer credits.
  // The fee program binds every foreign slot by seeds::program, so a wrong
  // address is refused on chain — at the creator's first click, on a
  // one-shot path. Derived here INDEPENDENTLY of src/lib/feeSharing/pda.ts,
  // from the seed literals and the three IDLs' own addresses.
  try {
    const FEE_ID = new PublicKey(fshIdl.address), LP_ID = new PublicKey(lpIdl.address), DEX_ID = new PublicKey(dexIdl.address);
    const pda = (seeds: (Buffer | Uint8Array)[], id: PublicKey): PublicKey => PublicKey.findProgramAddressSync(seeds, id)[0];
    const CONFIG = pda([Buffer.from("sharing-config"), MINT.toBuffer()], FEE_ID);
    const HANDOFF = pda([Buffer.from("creator_handoff"), MINT.toBuffer()], LP_ID);
    const SPLIT_PDA = pda([Buffer.from("split"), MINT.toBuffer()], LP_ID);
    const SYSTEM = new PublicKey("11111111111111111111111111111111");
    const QUOTE_LOCK = pda([Buffer.from("quote_vault"), MINT.toBuffer()], LP_ID);
    const LP_VAULT = pda([Buffer.from("fee_vault"), CONFIG.toBuffer()], LP_ID);
    const DEX_VAULT = pda([Buffer.from("fee_vault"), CONFIG.toBuffer()], DEX_ID);
    check(!LP_VAULT.equals(DEX_VAULT) && fshPda.SIGMA_FEE_SHARING_PROGRAM_ID.equals(FEE_ID) && fshPda.isFeeSharingProgramConfigured(),
      "the fee program id the client resolved is the IDL's address, and the two venue vaults of one config are two different addresses (same seed, two program ids)");
    const addrs = fshPda.feeSharingAddresses(MINT);
    check(addrs.config.equals(CONFIG) && addrs.creatorHandoff.equals(HANDOFF) && addrs.launchpadFeeVault.equals(LP_VAULT) && addrs.dexFeeVault.equals(DEX_VAULT)
      && lp.deriveCreatorHandoff(MINT)[0].equals(HANDOFF)
      && addrs.quoteLock.equals(QUOTE_LOCK) && lp.deriveNativeQuoteLock(MINT).equals(QUOTE_LOCK) && lp.deriveZerocapQuoteLock(MINT).equals(QUOTE_LOCK)
      && !QUOTE_LOCK.equals(lp.deriveSigmaQuoteConfig(MINT)[0]),
      "  └ feeSharingAddresses(mint) derives the config under the FEE program, the handoff record under the LAUNCHPAD, each venue's ['fee_vault', config] under THAT venue's id, and the SOL lock at the launchpad's ['quote_vault', mint] — the Zero Capital lock's address, and NOT ['quote', mint] (occupying that one would make the market read as a pair market)");

    // ── create_fee_sharing_config ──
    const create: TransactionInstruction = fsh.buildCreateFeeSharingConfigInstruction({ mint: MINT, creator: SIGNING_CREATOR });
    const cSpec = fshIdl.instructions.find((i) => i.name === "create_fee_sharing_config")!;
    const ci = (n: string) => cSpec.accounts.findIndex((a) => a.name === n);
    const at = (n: string) => create.keys[ci(n)]!;
    check(create.programId.equals(FEE_ID) && create.keys.length === 15 && fsh.CREATE_FEE_SHARING_CONFIG_ACCOUNT_COUNT === 15 && cSpec.accounts.length === 15
      && create.data.length === 8 && Buffer.from(create.data).equals(Buffer.from(cSpec.discriminator ?? [])),
      "  └ create: addressed to sigma_fee_sharing, fifteen named slots, a bare discriminator (no args), no remaining accounts");
    check(ci("creator") === 0 && at("creator").pubkey.equals(SIGNING_CREATOR) && at("creator").isSigner && at("creator").isWritable
      && ci("mint") === 1 && at("mint").pubkey.equals(MINT) && !at("mint").isWritable
      && ci("sharing_config") === 2 && at("sharing_config").pubkey.equals(CONFIG) && at("sharing_config").isWritable && !at("sharing_config").isSigner,
      "  └ create: slot 0 the creator signs and pays; slot 1 the mint; slot 2 is THIS mint's ['sharing-config', mint] under the fee program — writable, and NOT a transaction signer (the program signs for it in the CPI)");
    check(at("market").pubkey.equals(lp.deriveSigmaMarket(MINT)[0]) && !at("market").isWritable
      && at("launch_split").pubkey.equals(lp.deriveLaunchSplit(MINT)[0]) && !at("launch_split").isWritable
      && at("big_red_state").pubkey.equals(lp.deriveBigRedState(MINT)[0]) && at("big_red_state").isWritable
      && at("quote_config").pubkey.equals(lp.deriveSigmaQuoteConfig(MINT)[0]) && !at("quote_config").isWritable
      && at("creator_handoff").pubkey.equals(HANDOFF) && at("creator_handoff").isWritable,
      "  └ create: the launchpad's Market and LaunchSplit ride READ-ONLY (the split record is never written), BigRedState writable (it takes the handed-over flag), the ['quote', mint] probe read-only, the handoff record writable (the launchpad inits it)");
    check(at("launchpad_fee_vault").pubkey.equals(LP_VAULT) && at("launchpad_fee_vault").isWritable
      && at("dex_fee_vault").pubkey.equals(DEX_VAULT) && at("dex_fee_vault").isWritable
      && at("dex_pool").pubkey.equals(dex.deriveDexPool(MINT)[0]) && at("dex_pool").pubkey.equals(pda([Buffer.from("pool"), MINT.toBuffer()], DEX_ID)) && at("dex_pool").isWritable
      && at("launchpad_program").pubkey.equals(LP_ID) && at("dex_program").pubkey.equals(DEX_ID) && at("system_program").pubkey.equals(SYSTEM),
      "  └ create: the LAUNCHPAD's vault of the config, then the DEX's, then the DEX pool (named whether or not the market migrated), then the three programs");
    check(ci("quote_lock") === 14 && at("quote_lock").pubkey.equals(QUOTE_LOCK) && at("quote_lock").isWritable && !at("quote_lock").isSigner,
      "  └ create: slot 14, LAST, is THIS mint's ['quote_vault', mint] under the launchpad — writable (the handover creates the NativeQuoteLock there, or finds a Zero Capital launch's), unsigned: the account init_quote_config must `init`, taken so a shared market stays on SOL",
      `slot=${ci("quote_lock")} ${create.keys[14]?.pubkey.toBase58().slice(0, 8)}… want ${QUOTE_LOCK.toBase58().slice(0, 8)}… writable=${create.keys[14]?.isWritable}`);
    // The CPI inside it. A program cannot add privileges in a CPI: every
    // account the launchpad's hand_over_creator_fees declares writable must
    // already be writable on the fee program's create, slot for slot by name
    // (only recipient_fee_vault is renamed). A read-only one fails the CPI
    // with a privilege-escalation error that names neither program's bug.
    const hSpec = lpIdl.instructions.find((i) => i.name === "hand_over_creator_fees");
    const rename: Record<string, string> = { recipient_fee_vault: "launchpad_fee_vault" };
    const escalations = (hSpec?.accounts ?? []).filter((a) => {
      const k = create.keys[ci(rename[a.name] ?? a.name)];
      return !k || (!!a.writable && !k.isWritable);
    }).map((a) => a.name);
    check(!!hSpec && hSpec.accounts.length === 14 && hSpec.accounts[13]?.name === "quote_lock" && !!hSpec.accounts[13]?.writable && (hSpec.args ?? []).length === 0 && escalations.length === 0
      && hSpec.accounts.filter((a) => a.signer).map((a) => a.name).join(",") === "creator,sharing_config",
      "  └ and it covers the launchpad's hand_over_creator_fees: all fourteen of its accounts (quote_lock last, writable) are among the create's, every one it writes is writable there, and its two signers are the creator (signs the transaction) and the config (signed by the fee program) — no client builds the handover directly",
      `not covered / would escalate: ${escalations.join(", ")}`);
    check(typeof lp.buildHandOverCreatorFeesInstruction === "undefined",
      "  └ (the launchpad module exports no hand_over_creator_fees builder — the instruction is unreachable without the fee program's signature, so a direct builder would be a wire that can only fail)");

    // ── update_fee_shares_v2 (the lock) and distribute_creator_fees_v2 ──
    const HOLDERS = [{ address: K(41), shareBps: 5_000 }, { address: K(42), shareBps: 3_333 }, { address: K(43), shareBps: 1_667 }];
    const lock: TransactionInstruction = fsh.buildUpdateFeeSharesV2Instruction({ mint: MINT, admin: SIGNING_CREATOR, shareholders: HOLDERS });
    const dist: TransactionInstruction = fsh.buildDistributeCreatorFeesV2Instruction({ mint: MINT, payer: USER, shareholders: HOLDERS.map((h) => h.address) });
    const six = (ix: TransactionInstruction): boolean =>
      ix.keys[1]!.pubkey.equals(CONFIG) && ix.keys[1]!.isWritable && !ix.keys[1]!.isSigner
      && ix.keys[2]!.pubkey.equals(LP_VAULT) && ix.keys[2]!.isWritable
      && ix.keys[3]!.pubkey.equals(DEX_VAULT) && ix.keys[3]!.isWritable
      && ix.keys[4]!.pubkey.equals(LP_ID) && !ix.keys[4]!.isWritable
      && ix.keys[5]!.pubkey.equals(DEX_ID) && !ix.keys[5]!.isWritable
      && ix.keys[6]!.pubkey.equals(SYSTEM);
    const tailIs = (ix: TransactionInstruction): boolean => {
      const tail = ix.keys.slice(7);
      return tail.length === HOLDERS.length && tail.every((k, i) => k.pubkey.equals(HOLDERS[i]!.address) && k.isWritable && !k.isSigner);
    };
    check(fsh.FEE_SHARES_NAMED_ACCOUNT_COUNT === 7 && lock.programId.equals(FEE_ID) && lock.keys[0]!.pubkey.equals(SIGNING_CREATOR) && lock.keys[0]!.isSigner && lock.keys[0]!.isWritable && six(lock) && tailIs(lock),
      "  └ lock: the admin signs and is WRITABLE (they are paid everything accrued before the lock); then the config, the launchpad's vault, the DEX's vault and the three programs; then one account per shareholder IN THE LIST'S ORDER, each writable and unsigned");
    const wantArgs = Buffer.alloc(4 + HOLDERS.length * 34);
    wantArgs.writeUInt32LE(HOLDERS.length, 0);
    HOLDERS.forEach((h, i) => { h.address.toBuffer().copy(wantArgs, 4 + i * 34); wantArgs.writeUInt16LE(h.shareBps, 4 + i * 34 + 32); });
    const lockSpec = fshIdl.instructions.find((i) => i.name === "update_fee_shares_v2")!;
    const shType = fshIdl.types?.find((t) => t.name === "Shareholder");
    check(Buffer.from(lock.data.subarray(0, 8)).equals(Buffer.from(lockSpec.discriminator ?? [])) && Buffer.from(lock.data.subarray(8)).equals(wantArgs)
      && JSON.stringify(lockSpec.args) === JSON.stringify([{ name: "shareholders", type: { vec: { defined: { name: "Shareholder" } } } }])
      && JSON.stringify(shType?.type.fields?.map((f) => ({ name: f.name, type: f.type }))) === JSON.stringify([{ name: "address", type: "pubkey" }, { name: "share_bps", type: "u16" }]),
      `  └ lock: the data is the discriminator, a u32 count, then address + u16 share per entry (${8 + wantArgs.length} bytes for three) — EXACT, where 2c could only give a Vec a lower bound`,
      `got ${lock.data.length} bytes; args ${JSON.stringify(lockSpec.args)}; Shareholder ${JSON.stringify(shType?.type.fields)}`);
    check(dist.programId.equals(FEE_ID) && dist.keys[0]!.pubkey.equals(USER) && dist.keys[0]!.isSigner && !dist.keys[0]!.isWritable && six(dist) && tailIs(dist) && dist.data.length === 8,
      "  └ distribute: the payer signs and is NOT writable (it carries no authority and is never credited); the same six; every shareholder in the config's order, writable — a read-only recipient is a hard error on chain, never a deferral; a bare discriminator");
    const throws = (f: () => unknown): boolean => { try { f(); return false; } catch { return true; } };
    const eleven = Array.from({ length: 11 }, (_, i) => ({ address: K(60 + i), shareBps: 1 }));
    check(throws(() => fsh.buildUpdateFeeSharesV2Instruction({ mint: MINT, admin: SIGNING_CREATOR, shareholders: [] }))
      && throws(() => fsh.buildUpdateFeeSharesV2Instruction({ mint: MINT, admin: SIGNING_CREATOR, shareholders: eleven }))
      && throws(() => fsh.buildUpdateFeeSharesV2Instruction({ mint: MINT, admin: SIGNING_CREATOR, shareholders: [{ address: K(41), shareBps: 0 }] }))
      && throws(() => fsh.buildUpdateFeeSharesV2Instruction({ mint: MINT, admin: SIGNING_CREATOR, shareholders: [{ address: K(41), shareBps: 65_536 }] })),
      "  └ and the lock builder refuses a list the wire cannot carry — empty, eleven entries, a zero share, a share past u16 — before a transaction exists (the one write cannot be retried)");

    // ── A handed-over TRADE (the launchpad's buy and sell) ──
    // 2f pins the ordinary tails and is untouched: with no `handoff` the
    // builders must go out byte for byte as before. With one, the program
    // pays the WHOLE leg to the launchpad's ["fee_vault", handoff.recipient]
    // and refuses a trade that hides the record (HandoffAccountsMissing 6119),
    // so the record (read-only) and that vault (writable) are appended, and
    // the creator's and the team's vaults — which no arm of a handed-over
    // trade credits — are gone. The split record and the Gold pair STAY: the
    // SplitMissing check and the hook run before the handed-over arm.
    const base = { mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR };
    const handoff = { mint: MINT, recipient: CONFIG, bump: 255 };
    const declaredBuy = lpIdl.instructions.find((i) => i.name === "buy")!.accounts.length;
    const declaredSell = lpIdl.instructions.find((i) => i.name === "sell")!.accounts.length;
    const creatorVault: PublicKey = lp.deriveFeeVault(CREATOR)[0];
    const teamVault: PublicKey = lp.deriveFeeVault(TEAM_WALLET)[0];
    const same = (a: TransactionInstruction, b: TransactionInstruction): boolean =>
      a.keys.length === b.keys.length && a.keys.every((k, i) => k.pubkey.equals(b.keys[i]!.pubkey) && k.isSigner === b.keys[i]!.isSigner && k.isWritable === b.keys[i]!.isWritable)
      && Buffer.from(a.data).equals(Buffer.from(b.data));
    for (const [label, split] of [["dev 50", SPLIT_DEV], ["team 10", SPLIT_TEAM]] as const) {
      const pairs: [string, TransactionInstruction, TransactionInstruction, TransactionInstruction, number][] = [
        [`buy (${label})`,
          lp.buildBuyInstruction({ ...base, solIn: 1n, minTokensOut: 0n, proof: [], split }),
          lp.buildBuyInstruction({ ...base, solIn: 1n, minTokensOut: 0n, proof: [], split, handoff: null }),
          lp.buildBuyInstruction({ ...base, solIn: 1n, minTokensOut: 0n, proof: [], split, handoff }), declaredBuy],
        [`sell (${label})`,
          lp.buildSellInstruction({ ...base, tokensIn: 1n, minSolOut: 0n, split }),
          lp.buildSellInstruction({ ...base, tokensIn: 1n, minSolOut: 0n, split, handoff: null }),
          lp.buildSellInstruction({ ...base, tokensIn: 1n, minSolOut: 0n, split, handoff }), declaredSell],
      ];
      for (const [name, plain, withNull, handed, declared] of pairs) {
        check(same(plain, withNull), `${name}: \`handoff: null\` is byte for byte the trade with no handoff — a market that was never handed over is unaffected`);
        const tail = handed.keys.slice(declared);
        const prefixSame = handed.keys.slice(0, declared).every((k, i) => k.pubkey.equals(plain.keys[i]!.pubkey) && k.isSigner === plain.keys[i]!.isSigner && k.isWritable === plain.keys[i]!.isWritable);
        const has = (pk: PublicKey) => handed.keys.some((k) => k.pubkey.equals(pk));
        check(prefixSame && Buffer.from(handed.data).equals(Buffer.from(plain.data)) && tail.length === 5
          && tail[0]!.pubkey.equals(SPLIT_PDA) && !tail[0]!.isWritable
          && tail[1]!.pubkey.equals(goldPda.goldConfigPda(MINT)) && tail[2]!.pubkey.equals(goldPda.goldVaultPda(MINT))
          && tail[3]!.pubkey.equals(HANDOFF) && !tail[3]!.isWritable && !tail[3]!.isSigner
          && tail[4]!.pubkey.equals(LP_VAULT) && tail[4]!.isWritable && !tail[4]!.isSigner
          && !has(creatorVault) && !has(teamVault) && !has(DEX_VAULT),
          `${name}, HANDED OVER: the declared ${declared} slots and the data are unchanged (the deployed trade wire did not move); the tail is the split record, the Gold pair, the ['creator_handoff', mint] record (read-only) and the LAUNCHPAD's ['fee_vault', config] (writable) — the creator's and the team's vaults are gone`,
          `tail=${tail.map((k) => `${k.pubkey.toBase58().slice(0, 6)}…${k.isWritable ? "w" : "-"}`).join(" ")}`);
      }
    }

    // ── The appended slots no client builds ──
    // migrate gained ONE required account, last (+creator_handoff).
    // init_quote_config gained NONE: it is deployed, its nine accounts are
    // frozen (verify-quote-registry §13c), and the handover closes it by
    // occupying its quote vault instead — pinned here at nine so a tenth
    // cannot come back through this file. src/ exports a builder for neither
    // (the keeper and the localnet suites call them through Anchor, which
    // verify-caller-accounts reads), so there is no positional key list here
    // to drift — pinned, so the day one appears §3 demands its case and this
    // line says which slot it must end with.
    const tailOf = (name: string) => { const a = lpIdl.instructions.find((i) => i.name === name)?.accounts ?? []; return { n: a.length, last: a[a.length - 1] }; };
    const mig = tailOf("migrate"), iqc = tailOf("init_quote_config");
    check(mig.n === 20 && mig.last?.name === "creator_handoff" && !mig.last.writable && !mig.last.signer && !mig.last.optional
      && iqc.n === 9 && iqc.last?.name === "system_program" && !(lpIdl.instructions.find((i) => i.name === "init_quote_config")?.accounts ?? []).some((a) => a.name === "big_red_state")
      && Object.keys(lp).filter((k) => /^build.*(Migrate|InitQuoteConfig).*Instruction$/.test(k)).length === 0,
      "migrate ends with a REQUIRED read-only creator_handoff (20 slots); init_quote_config is the NINE accounts it was deployed with, ending in system_program, no big_red_state (its wire is frozen — the handover squats its quote vault) — and the client module exports a builder for neither, so no hand-rolled key list is one slot short",
      `migrate ${mig.n}/${mig.last?.name} init_quote_config ${iqc.n}/${iqc.last?.name}`);

    // ── The layouts the client decodes ──
    const scalar: Record<string, number> = { pubkey: 32, u64: 8, i64: 8, u32: 4, u16: 2, u8: 1, bool: 1 };
    const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    /** Offsets of the struct's fields up to and INCLUDING the first
     *  variable-length one (whose offset is still fixed); null if the type is
     *  missing. `fixed` is the byte count when every field was scalar. */
    const layoutOf = (idl: Idl, typeName: string): { offsets: Record<string, number>; fixed: number | null; rest: string[] } | null => {
      const t = idl.types?.find((x) => x.name === typeName);
      if (!t || t.type.kind !== "struct") return null;
      let at = 8;
      const offsets: Record<string, number> = {};
      const fields = t.type.fields ?? [];
      for (let i = 0; i < fields.length; i++) {
        const f = fields[i]!;
        offsets[camel(f.name)] = at;
        const w = typeof f.type === "string" ? scalar[f.type] : undefined;
        if (w === undefined) return { offsets, fixed: null, rest: fields.slice(i + 1).map((x) => x.name) };
        at += w;
      }
      return { offsets, fixed: at, rest: [] };
    };
    const cfgLayout = layoutOf(fshIdl, "SharingConfig");
    const cfgType = fshIdl.types?.find((t) => t.name === "SharingConfig");
    const rustFeeConsts = fs.readFileSync(path.join(ROOT, "programs/sigma-fee-sharing/src/constants.rs"), "utf8");
    const rustNum = (name: string) => Number((new RegExp(`^pub const ${name}: \\w+ = ([0-9_]+);`, "m").exec(rustFeeConsts)?.[1] ?? "NaN").replace(/_/g, ""));
    check(!!cfgLayout && cfgLayout.fixed === null && JSON.stringify(cfgLayout.offsets) === JSON.stringify(fshDecode.SHARING_CONFIG_OFFSETS)
      && JSON.stringify(cfgLayout.rest) === JSON.stringify(["owed"])
      && JSON.stringify(cfgType?.type.fields?.slice(-2).map((f) => ({ name: f.name, type: f.type }))) === JSON.stringify([{ name: "shareholders", type: { vec: { defined: { name: "Shareholder" } } } }, { name: "owed", type: { vec: "u64" } }])
      && cfgLayout.offsets.mint === 11,
      "SharingConfig: the client's seven offsets equal the IDL's field order (bump 8, version 9, status 10, mint 11 — where the DEX's fallback reader would look — admin 43, admin_revoked 75, the shareholders vector at 76), followed by exactly one more field, the owed vector",
      `idl=${JSON.stringify(cfgLayout)} client=${JSON.stringify(fshDecode.SHARING_CONFIG_OFFSETS)}`);
    check(fshConst.SHARING_CONFIG_SPACE === 1024 && rustNum("CONFIG_SPACE") === 1024 && fshConst.MAX_SHAREHOLDERS === 10 && rustNum("MAX_SHAREHOLDERS") === 10
      && fshConst.SHARE_BPS_TOTAL === 10_000 && rustNum("BPS") === 10_000
      && 8 + 3 + 32 + 32 + 1 + 4 + fshConst.MAX_SHAREHOLDERS * 34 + 4 + fshConst.MAX_SHAREHOLDERS * 8 <= fshConst.SHARING_CONFIG_SPACE,
      "  └ and the client's three figures are the program's: a 1024-byte config (CONFIG_SPACE), at most 10 shareholders (MAX_SHAREHOLDERS), shares out of 10,000 (BPS) — and the longest list still fits the allocation",
      `client ${fshConst.SHARING_CONFIG_SPACE}/${fshConst.MAX_SHAREHOLDERS}/${fshConst.SHARE_BPS_TOTAL} rust ${rustNum("CONFIG_SPACE")}/${rustNum("MAX_SHAREHOLDERS")}/${rustNum("BPS")}`);
    const cfgDisc = fshIdl.accounts?.find((a) => a.name === "SharingConfig")?.discriminator ?? [];
    // Executed, not read: a config serialized the way the program writes it
    // must come back out of the client's decoder field for field.
    const raw = Buffer.alloc(fshConst.SHARING_CONFIG_SPACE);
    Buffer.from(cfgDisc).copy(raw, 0);
    raw[8] = 254; raw[9] = 1; raw[10] = 0;
    MINT.toBuffer().copy(raw, 11); SIGNING_CREATOR.toBuffer().copy(raw, 43); raw[75] = 1;
    raw.writeUInt32LE(HOLDERS.length, 76);
    HOLDERS.forEach((h, i) => { h.address.toBuffer().copy(raw, 80 + i * 34); raw.writeUInt16LE(h.shareBps, 80 + i * 34 + 32); });
    const owedAt = 80 + HOLDERS.length * 34;
    raw.writeUInt32LE(HOLDERS.length, owedAt);
    [0n, 7n, 2n ** 63n].forEach((o, i) => raw.writeBigUInt64LE(o, owedAt + 4 + i * 8));
    const decoded = fshDecode.decodeSharingConfigAccount(raw);
    check(cfgDisc.length === 8 && Buffer.from(cfgDisc).equals(Buffer.from(fshDecode.SHARING_CONFIG_ACCOUNT_DISCRIMINATOR))
      && !!decoded && decoded.bump === 254 && decoded.version === 1 && decoded.status === 0 && decoded.mint.equals(MINT) && decoded.admin.equals(SIGNING_CREATOR) && decoded.adminRevoked === true
      && decoded.shareholders.length === 3 && decoded.shareholders.every((s: { address: PublicKey; shareBps: number }, i: number) => s.address.equals(HOLDERS[i]!.address) && s.shareBps === HOLDERS[i]!.shareBps)
      && JSON.stringify(decoded.owed.map(String)) === JSON.stringify(["0", "7", String(2n ** 63n)])
      && fshDecode.decodeSharingConfigAccount(raw.subarray(0, 1023)) === null
      && fshDecode.decodeSharingConfigAccount(Buffer.concat([Buffer.from([0]), raw.subarray(1)])) === null,
      "  └ the account discriminator the client pins is the IDL's, and a locked three-shareholder config written the way the program writes it decodes field for field — the lock flag, the list in order, the earmarks as u64 — while 1023 bytes or a foreign discriminator decode to null");
    const hoLayout = layoutOf(lpIdl, "CreatorHandoff");
    const hoDisc = lpIdl.accounts?.find((a) => a.name === "CreatorHandoff")?.discriminator ?? [];
    const hoRaw = Buffer.concat([Buffer.from(hoDisc), MINT.toBuffer(), CONFIG.toBuffer(), Buffer.from([253])]);
    const ho = lp.decodeCreatorHandoffAccount(hoRaw);
    check(!!hoLayout && hoLayout.fixed === 73 && lp.CREATOR_HANDOFF_ACCOUNT_SIZE === 73 && JSON.stringify(hoLayout.offsets) === JSON.stringify({ mint: 8, recipient: 40, bump: 72 })
      && hoDisc.length === 8 && !!ho && ho.mint.equals(MINT) && ho.recipient.equals(CONFIG) && ho.bump === 253
      && lp.decodeCreatorHandoffAccount(hoRaw.subarray(0, 72)) === null,
      "CreatorHandoff is 73 bytes (mint 8, recipient 40, bump 72) in the launchpad IDL and the client decodes exactly that, by the IDL's discriminator — the recipient it reads is what the trade builders derive the vault from",
      `idl=${JSON.stringify(hoLayout)} client size ${lp.CREATOR_HANDOFF_ACCOUNT_SIZE}`);
    // The flag. BigRedState's layout did not move; the VALUE u16::MAX at the
    // buyback_bps offset is what every trade reads as "handed over".
    const brLayout = layoutOf(lpIdl, "BigRedState");
    const brDisc = lpIdl.accounts?.find((a) => a.name === "BigRedState")?.discriminator ?? [];
    const rustLpConsts = fs.readFileSync(path.join(ROOT, "programs/sigma-launchpad/src/constants.rs"), "utf8");
    const brRaw = (bps: number, enabled: number) => { const b = Buffer.alloc(53); Buffer.from(brDisc).copy(b, 0); MINT.toBuffer().copy(b, 8); b[40] = enabled; b.writeUInt16LE(bps, 41); b[52] = 255; return b; };
    const handed = lp.decodeBigRedStateAccount(brRaw(65_535, 0)), armed = lp.decodeBigRedStateAccount(brRaw(10_000, 1));
    check(!!brLayout && brLayout.fixed === 53 && brLayout.offsets.buybackBps === 41 && brLayout.offsets.enabled === 40
      && /^pub const BIG_RED_HANDED_OVER_SENTINEL: u16 = u16::MAX;/m.test(rustLpConsts) && fshConst.BIG_RED_HANDED_OVER_SENTINEL === 0xffff
      && !!handed && handed.handedOver === true && handed.enabled === false && !!armed && armed.handedOver === false && armed.buybackBps === 10_000
      && fshConst.isCreatorFeesHandedOver(65_535) && !fshConst.isCreatorFeesHandedOver(10_000) && !fshConst.isCreatorFeesHandedOver(0)
      && fshConst.displayableBuybackBps(65_535) === null && fshConst.displayableBuybackBps(2_500) === 2_500,
      "the handed-over flag is BigRedState.buyback_bps (offset 41, a 53-byte account that did not change) == u16::MAX — the launchpad's BIG_RED_HANDED_OVER_SENTINEL and the client's 65,535 — decoded as `handedOver`, and never rendered as a buyback share (a full-scale 10,000 is not the flag)",
      `idl=${JSON.stringify(brLayout)} handed=${JSON.stringify(handed && { h: handed.handedOver, e: handed.enabled })}`);
  } catch (e) {
    check(false, "2i ran without throwing", String((e as Error).stack ?? e));
  }
}

console.log("\n── 3. The comparison is not vacuous ──");
check(compared > 0, `${compared} builder(s) were actually built and compared`);
{
  // ⚠️ EVERY EXPORTED BUILDER IN EVERY CLIENT MODULE MUST HAVE A CASE.
  // If a new builder is exported and not listed above, the gate would stay green
  // while covering less — the exact way the LAUNCHPAD_BIGRED break stayed
  // invisible. It used to enumerate only the launchpad module, which is how
  // seventeen builders across three programs went unmeasured while this gate
  // printed green: it was not wrong about what it checked, it was silent about
  // what it did not.
  //
  // The three naming conventions are the modules' own, not a choice here —
  // `build*Instruction` (launchpad/dex), `ix*` (escrow/bagwork),
  // `build*Ix` (diamonds). Matching all three is what stops a module being
  // enumerated as empty, which would read as "all covered".
  const covered = new Set(CASES.map((c) => c.via.split(" ")[0]));
  // The launchpad module's retired v1 claim builder ends in `RetiredV1`, so
  // the `Instruction$` pattern does not enumerate it; it is listed by name so
  // it can never lose its one case unnoticed.
  check(typeof lp.buildClaimMarketingInstructionRetiredV1 === "function" && covered.has("buildClaimMarketingInstructionRetiredV1"),
    "the retired v1 claim builder (buildClaimMarketingInstructionRetiredV1) still has its one case",
    "the deployed claim_marketing wire must stay measured while the program refuses it (MarketingClaimUseV2)");
  check(typeof lp.buildClaimMarketingInstruction !== "function",
    "and nothing still exports the old name buildClaimMarketingInstruction — no call site can keep sending v1");
  const MODULES: { label: string; mod: any; re: RegExp }[] = [
    { label: "launchpad", mod: lp, re: /^build.*Instruction$/ },
    { label: "dex", mod: dex, re: /^build.*Instruction$/ },
    { label: "prediction-escrow", mod: esc, re: /^ix[A-Z]/ },
    { label: "bounty-escrow", mod: bag, re: /^ix[A-Z]/ },
    { label: "diamonds", mod: dia, re: /^build.*Ix$/ },
    { label: "marketing bolt-on (launchpad)", mod: mkt, re: /^ix[A-Z]/ },
    // Fee sharing's own module, in the launchpad's naming convention. Listed
    // so a fourth builder there cannot go out unmeasured (the fee program
    // itself is pinned to three instructions by verify-fee-invariants §4e).
    { label: "fee sharing", mod: fsh, re: /^build.*Instruction$/ },
  ];
  let totalExported = 0;
  for (const m of MODULES) {
    const exported = Object.keys(m.mod).filter((k) => m.re.test(k) && typeof m.mod[k] === "function");
    totalExported += exported.length;
    // An empty enumeration is a FAILURE. A regex that matches nothing would
    // otherwise report "all 0 covered" — vacuously green, and indistinguishable
    // from a module whose builders are all measured.
    check(exported.length > 0, `${m.label}: found ${exported.length} exported builder(s) to check`,
      exported.length > 0 ? undefined :
      `matched NOTHING with ${m.re}. Either the module renamed its builders or the ` +
      `pattern is stale — both mean this gate has stopped measuring that program.`);
    const missing = exported.filter((e) => !covered.has(e));
    check(missing.length === 0,
      missing.length === 0
        ? `  └ and all ${exported.length} are covered by a case`
        : `  └ ${missing.length} exported builder(s) are NOT covered`,
      missing.join(", ") + "\n        Add a case to CASES/MORE in scripts/verify-client-ordinals.ts.");
  }
  check(totalExported >= 27, `${totalExported} builder(s) enumerated across ${MODULES.length} modules`,
    `expected at least the 24 that existed when this was written plus fee sharing's three; a smaller number ` +
    `means a module stopped being enumerated.`);
}

console.log("\n════ CLIENT ACCOUNT LISTS vs PROGRAM IDL ════\n");
for (const r of rows) console.log(r);
console.log(
  `\n  ⚠ LENGTH AND ROLE ONLY. This gate cannot tell you slot N holds the RIGHT\n` +
  `    pubkey — the program's seed constraints do that on chain. What it catches\n` +
  `    is a dropped, inserted or reordered slot, which is what actually happens\n` +
  `    when an account is added to an instruction and one builder is forgotten.\n`
);
console.log(
  `  ⚠ AND IT MEASURES SOURCE, NOT PRODUCTION. target/idl/*.json comes from the\n` +
  `    LOCAL build. Between editing a program and deploying it, the client and the\n` +
  `    local IDL agree while the DEPLOYED program disagrees with both — this gate\n` +
  `    is green and production is not. Run \`npm run verify:client-ordinals -- --deployed\`\n` +
  `    (or RPC=… ) to ask whether the live bytecode is the one measured here.\n`
);

if (DEPLOYED) {
  console.log(`── 5. Is the IDL measured above the one actually deployed? (${RPC}) ──`);
  const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
  // Trailing zero padding differs between a dump and a build artefact; strip it
  // so the comparison is of CODE, not of however much slack the loader left.
  const strip = (b: Buffer) => { let e = b.length; while (e > 0 && b[e - 1] === 0) e--; return b.subarray(0, e); };
  for (const [name, idl, so] of [
    ["sigma_launchpad", lpIdl, "target/deploy/sigma_launchpad.so"],
    ["sigma_dex", dexIdl, "target/deploy/sigma_dex.so"],
  ] as const) {
    const local = path.join(ROOT, so);
    if (!fs.existsSync(local)) { check(false, `${name}: ${so} is missing`, "run `anchor build`"); continue; }
    let dumped: Buffer;
    const tmp = path.join(ROOT, ".anchor", `${name}-deployed.so`);
    try {
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      execFileSync(solanaBin(), ["program", "dump", "-u", RPC, idl.address, tmp], { stdio: "pipe" });
      dumped = fs.readFileSync(tmp);
    } catch (e) {
      check(false, `${name}: could not read the deployed program at ${idl.address}`,
        String((e as Error).message).slice(0, 200));
      continue;
    }
    const a = sha(strip(dumped)), b = sha(strip(fs.readFileSync(local)));
    check(a === b,
      `${name}: live bytecode ${a === b ? "IS" : "is NOT"} the build this gate measured`,
      a === b ? undefined :
      `deployed ${a.slice(0, 16)}…  local ${b.slice(0, 16)}…\n` +
      `        The account lists above describe your SOURCE. The program running at\n` +
      `        ${idl.address}\n` +
      `        is different, so a client that matches the table above may still be\n` +
      `        mis-aligned against production. Deploy, or expect a mismatch.`);
    fs.rmSync(tmp, { force: true });
  }
  console.log("");
}
// ── 6. Account SIZES the client hardcodes vs the built IDL ───────────────────
//
// THE BUG THIS EXISTS FOR, and it is section 2's shape in a different place.
// Market grew by 16 bytes when `created_at` and `trading_starts_at` were
// appended: payload 190 -> 206, account 198 -> 214.
// src/lib/solana/marketDecode.ts was updated. scripts/backfill-bigred-state.ts
// was not — it kept `MARKET_LEN = 198` and passed it to getProgramAccounts as
// an EXACT `{ dataSize }` filter, so it matched none of the three live
// 214-byte markets on devnet and reported success over zero rows. The gate that
// had pinned the layout, verify-fork-parity, was deleted with the Big Red fork
// crate in 5768bf17, which is how the number got loose.
//
// A WRONG SIZE IN A dataSize FILTER CANNOT FAIL LOUDLY. It silently narrows the
// result set to nothing, which is indistinguishable from "there was no work to
// do" — the one failure a run cannot tell from success. So it is pinned here,
// DERIVED FROM THE BUILT IDL rather than from any copy, for the same reason
// section 2 refuses a checked-in ordinals table: a third copy of the layout is
// a third thing to forget.
console.log("── 6. Hardcoded account sizes vs the built IDL ──");
{
  const PRIM: Record<string, number> = {
    pubkey: 32, publicKey: 32, u64: 8, i64: 8, u32: 4, i32: 4, u16: 2, i16: 2, u8: 1, i8: 1, bool: 1,
  };
  const sizeOfDef = (d: any, idl: any): number => {
    if (d.type?.kind === "struct") {
      return (d.type.fields ?? []).reduce((n: number, f: any) => n + sizeOf(f.type, idl), 0);
    }
    if (d.type?.kind === "enum") return 1; // single-byte discriminant; no payload variants here
    throw new Error(`unsupported type def ${d.name}`);
  };
  function sizeOf(t: unknown, idl: any): number {
    if (typeof t === "string") {
      if (PRIM[t] !== undefined) return PRIM[t]!;
      const d = (idl.types ?? []).find((x: any) => x.name === t);
      if (!d) throw new Error(`unknown type ${t}`);
      return sizeOfDef(d, idl);
    }
    const o = t as any;
    if (o.array) return sizeOf(o.array[0], idl) * o.array[1];
    if (o.defined) return sizeOf(typeof o.defined === "string" ? o.defined : o.defined.name, idl);
    throw new Error(`unsupported type ${JSON.stringify(t)}`);
  }

  // [exported TS constant name, its value, the IDL account, the file to edit]
  const PINS: Array<[string, number, string, string]> = [
    ["MARKET_ACCOUNT_LEN", MARKET_ACCOUNT_LEN, "Market", "src/lib/solana/marketDecode.ts"],
  ];
  for (const [name, declared, account, file] of PINS) {
    const def = (lpIdl.types ?? []).find((x: any) => x.name === account);
    if (!def) {
      check(false, `${account} is present in the built IDL`, "run `anchor build` first");
      continue;
    }
    const derived = 8 + sizeOfDef(def, lpIdl);
    check(
      declared === derived,
      `${name} = ${declared} matches 8 + ${account}'s IDL field sum = ${derived}`,
      `${file} declares ${declared}; the program's ${account} is ${derived} bytes with its\n` +
        `        discriminator. If the struct grew, every hardcoded copy must grow with it — and\n` +
        `        a size used as a getProgramAccounts dataSize filter will match NOTHING rather\n` +
        `        than erroring, so nothing downstream will tell you.`,
    );
  }
  console.log("");
}

console.log("═════════════════════════════════════════════\n");

if (failures > 0) {
  console.log(`${failures} failure(s). The client and the program disagree about an account list.\n`);
  process.exit(1);
}
console.log("Client account lists match the program IDLs.\n");
process.exit(0);
