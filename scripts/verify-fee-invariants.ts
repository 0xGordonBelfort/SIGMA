// The Solana fee economics are set ON CHAIN. This proves TypeScript still agrees.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS EXISTS
// ══════════════════════════════════════════════════════════════════════════
// A cross-chain fee tier is being added alongside the Solana ones. The
// requirement is that the Solana economics — bonding 1.30%, DEX standard 1.25%,
// DEX large 0.30% — do not move by accident while that happens.
//
// File separation would not give that guarantee; a pinning check does. And the
// real authority is not this repo's TypeScript at all: the bonding curve and
// the DEX charge what their DEPLOYED PROGRAMS charge. src/lib/launchpad/fees.ts
// is a MIRROR used for quoting, display and accounting. So the failure this
// guards against is DRIFT — the mirror disagreeing with the program — which
// shows up as quotes that do not match what a trade actually costs.
//
// Rather than pin to copied literals (which drift silently in exactly the same
// way), this PARSES the Rust and compares. A change on either side fails.
//
//   npm run verify:fees
//
// Exit code 1 on any mismatch.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEE_TIERS, type FeeTier } from "../src/lib/launchpad/fees";

const ROOT = join(__dirname, "..");
const LAUNCHPAD_RS = join(ROOT, "programs/sigma-launchpad-bigred/src/constants.rs");
const DEX_RS = join(ROOT, "programs/sigma-dex/src/constants.rs");

let failures = 0;
function check(ok: boolean, msg: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
}

/** Pull `pub const NAME: u16 = 123;` out of a Rust source file. */
function rustConst(file: string, name: string): number | null {
  const src = readFileSync(file, "utf8");
  const m = src.match(new RegExp(`pub const ${name}\\s*:\\s*u16\\s*=\\s*(\\d+)`));
  return m ? Number(m[1]) : null;
}

function splitSum(t: FeeTier): number {
  return t.split.creator + t.split.referral + t.split.house + t.split.lp;
}

function main() {
  console.log("\nSolana fee invariants\n");

  // ── 1. Every tier's split must sum to its total ──
  // Not a style rule: computeTradeFeesForTier pays out per-recipient, so a split
  // that does not sum means someone is over- or under-paid on every trade.
  for (const t of Object.values(FEE_TIERS)) {
    check(
      splitSum(t) === t.totalBps,
      `${t.id}: split sums to ${splitSum(t)} == totalBps ${t.totalBps}`
    );
  }

  // ── 2. The three Solana tiers are exactly what shipped ──
  // These are the numbers the founder signed off. If a change is INTENDED, this
  // is the one place to change it — deliberately, and in the same commit as the
  // program that enforces it.
  const EXPECTED = {
    bonding: { total: 130, creator: 45, referral: 15, house: 70, lp: 0 },
    dex_standard: { total: 125, creator: 35, referral: 15, house: 50, lp: 25 },
    dex_large: { total: 30, creator: 5, referral: 0, house: 5, lp: 20 },
  } as const;

  for (const [id, e] of Object.entries(EXPECTED)) {
    const t = FEE_TIERS[id as keyof typeof FEE_TIERS];
    check(!!t, `${id}: tier still exists`);
    if (!t) continue;
    check(t.totalBps === e.total, `${id}: totalBps ${t.totalBps} == ${e.total}`);
    check(
      t.split.creator === e.creator && t.split.referral === e.referral &&
        t.split.house === e.house && t.split.lp === e.lp,
      `${id}: split ${JSON.stringify(t.split)} unchanged`
    );
  }

  // ── 3. The mirror must match the DEPLOYED PROGRAMS ──
  // This is the check that actually protects a trader: the program decides, and
  // a UI quoting a different number is lying about the price.
  console.log("");
  const b = FEE_TIERS.bonding;
  const pairsLaunchpad: Array<[string, number]> = [
    ["TRADE_FEE_BPS", b.totalBps],
    ["CREATOR_FEE_BPS", b.split.creator],
    ["REFERRAL_FEE_BPS", b.split.referral],
    ["HOUSE_FEE_BPS", b.split.house],
  ];
  for (const [name, ts] of pairsLaunchpad) {
    const rs = rustConst(LAUNCHPAD_RS, name);
    check(rs === ts, `launchpad program ${name}=${rs} matches fees.ts ${ts}`);
  }

  const d = FEE_TIERS.dex_standard;
  const l = FEE_TIERS.dex_large;
  const pairsDex: Array<[string, number]> = [
    ["DEFAULT_FEE_BPS", d.totalBps],
    ["STD_CREATOR_FEE_BPS", d.split.creator],
    ["STD_REFERRAL_FEE_BPS", d.split.referral],
    ["STD_HOUSE_FEE_BPS", d.split.house],
    ["STD_LP_FEE_BPS", d.split.lp],
    ["LARGE_FEE_BPS", l.totalBps],
    ["LARGE_CREATOR_FEE_BPS", l.split.creator],
    ["LARGE_REFERRAL_FEE_BPS", l.split.referral],
  ];
  for (const [name, ts] of pairsDex) {
    const rs = rustConst(DEX_RS, name);
    check(rs === ts, `dex program ${name}=${rs} matches fees.ts ${ts}`);
  }

  // ── 4. A cross-chain tier must never be reachable as a SOLANA tier ──
  // The whole point of adding one is that it stays on its own side of the
  // routing seam. If resolveFeeTier can ever return it, a Solana trade would be
  // priced with cross-chain economics.
  console.log("");
  const solanaTierIds = ["bonding", "dex_standard", "dex_large"];
  const extra = Object.keys(FEE_TIERS).filter((k) => !solanaTierIds.includes(k));
  if (extra.length === 0) {
    console.log("  --    no non-Solana tiers defined yet");
  } else {
    for (const id of extra) {
      const t = FEE_TIERS[id as keyof typeof FEE_TIERS];
      check(
        (t.stage as string) !== "bonding" && (t.stage as string) !== "dex",
        `${id}: stage "${t.stage}" is not a Solana stage, so resolveFeeTier cannot return it`
      );
    }
  }

  console.log("");
  if (failures) {
    console.log(
      `${failures} invariant(s) broken.\n\n` +
        `If this is INTENTIONAL, change the program and this file together — the\n` +
        `deployed program is what a trader actually pays.\n`
    );
    process.exit(1);
  }
  console.log("All Solana fee invariants hold.\n");
}

main();
