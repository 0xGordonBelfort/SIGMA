// Fee invariants: the Solana economics, and the cross-chain schedule.
//
// The Solana side is set ON CHAIN — this proves TypeScript still agrees with the
// deployed programs. The cross-chain side has no program behind it, so it is
// pinned here directly, along with the two properties that are easy to break by
// accident: continuity at the breakpoints, and never pricing below rail cost.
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

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import { readSolResolved } from "./lib/sol-libs.mjs";
import { CHAINS } from "../src/lib/marketTokens/dexscreener";
import {
  bondingTierFor,
  computeCrossChainFeeMicroUsd,
  computeTradeFeesForTier,
  creatorFeeLabelFor,
  creatorLegBpsFor,
  creatorNetFeeLabelFor,
  devFeeLabelFor,
  feeChainOfTier,
  goldHourTradeFeeLabelFor,
  holdersFeeLabelFor,
  launchReferralBpsFor,
  legacySplitFor,
  referralFeeLabelFor,
  splitCutsForTier,
  splitSumIsValid,
  splitSummaryLabelFor,
  teamFeeLabelFor,
  CROSS_CHAIN_BANDS,
  FEE_TIERS,
  feeLabel,
  PLATFORM_FEE_BPS,
  PLATFORM_NET_FEE_BPS,
  platformFeeLabelFor,
  resolveFeeTier,
  toFeeChain,
  type FeeTier,
  type LaunchSplitBps,
} from "../src/lib/launchpad/fees";
import { resolveTokenBadges, splitBadgeInfo } from "../src/lib/launchpad/badges";

const ROOT = join(__dirname, "..");
// ⚠️ WAS POINTED AT THE FORK. programs/sigma-launchpad-bigred is not deployed
// and is not what the app targets (.env NEXT_PUBLIC_SIGMA_PROGRAM_ID resolves to
// the ORIGINAL, Fzxqunrg…). Verifying the mirror against the fork meant this
// guard certified a split the deployed program did not implement — the exact
// failure its own section header warns about ("the program decides, and a UI
// quoting a different number is lying about the price").
const LAUNCHPAD_RS = join(ROOT, "programs/sigma-launchpad/src/constants.rs");
const CURVE_SOL = join(ROOT, "contracts/evm/SigmaBondingCurve.sol");
// The EVM fee arithmetic's ONE source since the per-token split (stage 1): the
// legs, the split cuts, the Golden Hour waiver and the split rules live in
// this inlined library, and every venue calls it. Body checks read the
// formula HERE and the venue's CALL there (scripts/lib/sol-libs.mjs resolves
// the venues' constant aliases to this file's literals).
const FEE_LIB_SOL = join(ROOT, "contracts/evm/SigmaFeeSplit.sol");
const solFn = (src: string, name: string) => src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n    \\}`))?.[0] ?? "";
const DEX_RS = join(ROOT, "programs/sigma-dex/src/constants.rs");

let failures = 0;
function check(ok: boolean, msg: string, detail?: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
}

/** Pull `pub const NAME: u16 = 123;` out of a Rust source file.
 *
 * ⚠️ STRIPPED. This read the file RAW and `String.match` returns the FIRST hit,
 * so a commented-out `// legacy: pub const CREATOR_FEE_BPS: u16 = 50;` above a
 * live declaration of any other value satisfied every comparison below. That is
 * the whole point of section 3 — the program decides, and a UI quoting a
 * different number is lying about the price — defended by a regex a comment
 * could answer. */
function rustConst(file: string, name: string): number | null {
  const src = stripComments(readFileSync(file, "utf8"), ".rs");
  const m = src.match(new RegExp(`pub const ${name}\\s*:\\s*u16\\s*=\\s*(\\d+)`));
  return m ? Number(m[1]) : null;
}

/** The same, for `uint16 public constant NAME = 123;` in Solidity. */
function solConst(file: string, name: string): number | null {
  // Library aliases resolved first (scripts/lib/sol-libs.mjs): the venues
  // declare `X = SigmaFeeSplit.X`, and the literal lives in the library.
  const src = stripComments(readSolResolved(file), ".sol");
  const m = src.match(new RegExp(`uint16 public constant ${name}\\s*=\\s*(\\d+)`));
  return m ? Number(m[1]) : null;
}

/** What a tier's split adds up to — and the two referral rules are not the same
 *  sum.
 *
 *  ⚠️ `referral` IS NOT ALWAYS A LEG (§1.6). On a launch-referral tier
 *  (`referralInsideCreator`, both BONDING tiers) the 10 bps is a SLICE of the
 *  creator's leg, carved at the point of payment — so counting it here would
 *  demand a 140 bps total and the honest 1.30% would fail. On every other tier
 *  (the DEX's per-trade referrer, D8) it is a recipient of its own and folds
 *  into the House on an unattributed trade, so it counts.
 *
 *  The flag therefore decides what this function MEANS, which is why §1b pins
 *  the flag per tier instead of trusting it: set it on a per-trade tier and
 *  10 bps quietly leaves the only sum that was checking it. */
function splitSum(t: FeeTier): number {
  const countedAsItsOwnLeg = t.referralInsideCreator === true ? 0 : t.split.referral;
  return t.split.creator + countedAsItsOwnLeg + t.split.house + t.split.lp;
}

function main() {
  console.log("\nFee invariants\n");

  // ── 1. Every tier's split must sum to its total ──
  // Not a style rule: computeTradeFeesForTier pays out per-recipient, so a split
  // that does not sum means someone is over- or under-paid on every trade.
  for (const t of Object.values(FEE_TIERS)) {
    check(
      splitSum(t) === t.totalBps,
      `${t.id}: split sums to ${splitSum(t)} == totalBps ${t.totalBps}` +
        (t.referralInsideCreator === true ? " (creator + house + lp — the referral is inside the creator)" : "")
    );
    // On a launch-referral tier the slice must FIT in the leg it is carved
    // from, or `creator − referral` goes negative on every referred launch.
    // The same bound programs/sigma-launchpad/src/constants.rs asserts at
    // COMPILE time (§3d reads that assert); this is the mirror's copy of it.
    if (t.referralInsideCreator === true) {
      check(
        t.split.referral > 0 && t.split.referral < t.split.creator,
        `${t.id}: the referral slice ${t.split.referral} fits inside the creator's ${t.split.creator} bps`
      );
    }
  }

  // ── 1b. WHICH TIERS CARVE THE SLICE FROM THE CREATOR, AND WHICH DO NOT ──
  // The flag decides what `splitSum` means, so it is pinned per tier.
  //
  // ⚠️ THIS LIST WAS `["bonding", "bonding_evm"]` AND IT PINNED THE DEFECT.
  // The comment said "Nothing else may: the DEX tiers keep their PER-TRADE
  // referrer (D8) as a leg of its own" — so the flag was FORBIDDEN on exactly
  // the two tiers that needed it, and this gate failed anyone who fixed
  // fees.ts. The per-trade ATTRIBUTION is indeed unchanged (D8); what was
  // wrong is the claim that it implies a house-funded leg. Neither AMM funds
  // it from house: sigma-dex pays STD_HOUSE_FEE_BPS = 60 and SigmaPool
  // HOUSE_FEE_BPS = 40 on every swap, attributed or not, and the unattributed
  // slice returns to the creator's leg (§3/§3b read both from source).
  //
  // The rule that replaces the hardcoded pair: a tier carves the slice from
  // the creator IFF it has a creator leg to carve it from AND a non-zero slice.
  // `nonplatform_*` has `creator: 0` — nothing to fold back to, so Sigma takes
  // the slice when unattributed. `dex_large`/`cross_chain` have `referral: 0`
  // — no slice at all. Derived rather than listed, so a new tier cannot be
  // added on the wrong side of this by omission.
  for (const [id, t] of Object.entries(FEE_TIERS)) {
    const want = t.split.referral > 0 && t.split.creator > 0;
    check(
      (t.referralInsideCreator === true) === want,
      `${id}: referralInsideCreator=${t.referralInsideCreator === true} == ${want}` +
        (want
          ? " — a slice of the creator's own leg, so Sigma's leg cannot move with attribution"
          : " — no creator leg to carve from, or no slice to carve")
    );
  }
  // NON-VACUITY FOR THE RULE ABOVE: it must actually DISCRIMINATE. A predicate
  // that came out the same for every tier would pin nothing — which is how the
  // hardcoded list passed while naming the wrong two tiers.
  {
    const flagged = Object.values(FEE_TIERS).filter((t) => t.referralInsideCreator === true);
    const unflagged = Object.values(FEE_TIERS).filter((t) => t.referralInsideCreator !== true);
    // ⚠️ 4/4 BECAME 2/6 WITH THE FEE-SPLIT PIVOT (2026-10-11), DELIBERATELY.
    // The two EVM tiers carried the flag while their contracts declared a
    // fixed REFERRAL_FEE_BPS. Those contracts were undeployed, the pivot
    // retired the constant outright, and the team share on EVM is a per-launch
    // ratio of the gross 70 — so no EVM market ever paid a fixed slice and the
    // mirror's `referral` there is a real 0 with no flag (§1b's own rule). The
    // two SOLANA tiers with a creator keep theirs: the launchpad and the DEX
    // are deployed and every pre-pivot market still pays the 10.
    check(
      flagged.length === 2 && unflagged.length === 6,
      `1b is discriminating: ${flagged.length} tiers carve from the creator ` +
        `(${flagged.map((t) => t.id).join(", ")}), ${unflagged.length} do not ` +
        `(${unflagged.map((t) => t.id).join(", ")})`
    );
    // And specifically that the Solana AMM is on the carve-out side, named —
    // the regression the 2026-10-03 pass fixed was exactly it being absent.
    check(
      FEE_TIERS.dex_standard.referralInsideCreator === true,
      "  and dex_standard is on the carve-out side — the AMM slice comes out of the CREATOR, not the House"
    );
    // And that the EVM tiers carry NO fixed slice — a real 0, no flag — because
    // the fee-split pivot retired it before any EVM market existed.
    for (const id of ["bonding_evm", "dex_evm"] as const) {
      check(
        FEE_TIERS[id].split.referral === 0 && FEE_TIERS[id].referralInsideCreator !== true,
        `  and ${id} carries no fixed slice (referral 0, unflagged) — the team share on EVM is the launch's split, a ratio of the gross ${FEE_TIERS[id].split.creator}`
      );
    }
  }

  // ── 2. The three Solana tiers are exactly what shipped ──
  // These are the numbers the founder signed off. If a change is INTENDED, this
  // is the one place to change it — deliberately, and in the same commit as the
  // program that enforces it.
  const EXPECTED = {
    // Founder-locked 2026-09-06. Changed together with
    // programs/sigma-launchpad/src/constants.rs and its split_trade_fee, in the
    // same commit — which is what this pin exists to force.
    //
    // ⚠️ UPDATED DELIBERATELY (docs/TOKEN_CONTRACTS_SPEC.md §1.6, 2026-10-03):
    // house 50 -> 60, and the referral LEG is retired from this split.
    //
    // SIGMA'S TAKE DID NOT MOVE, and that is the point. It was 50 plus the 10
    // bps `split_trade_fee` routed to the treasury "until a referral programme
    // ships" — 60 bps collected while the constants and the docblocks said 50.
    // The launch referral gives that 10 a real destination OUT OF THE CREATOR's
    // 50, so TREASURY_FEE_BPS is now the honest 60 it always collected.
    //
    // The referral keeps its 10 and STOPS BEING A LEG: it is a slice of
    // `creator`, carved at the point of payment, which is what
    // `referralInsideCreator` says and what makes creator + house + lp — not
    // all four — the sum that must be 130. `creator` is therefore the GROSS 50,
    // what the creator is owed before they choose to delegate 10 of it, which
    // is the figure §0.1 locks ("0.5 creator") and the one every creator-facing
    // disclosure must quote. The trader pays the same 1.30% either way.
    bonding: { total: 130, creator: 50, referral: 10, house: 60, lp: 20 },
    // Robinhood / EVM. Different split, same total — deliberate, not drift.
    // ⚠️ THE COMMENT SAID "Enforced on chain by SigmaBondingCurve.sol" AND
    // NOTHING READ THAT FILE. Every other tier here is anchored to a constant
    // the chain actually enforces — bonding to constants.rs, the DEX legs to
    // SigmaPool.sol via solConst — and bonding_evm was pinned only against this
    // table. Editing fees.ts and this line together, in one commit, moved the
    // published EVM split away from what the contract charges and the gate
    // exited 0. The anchor is section 2b below; the comment is now true.
    //
    // ⚠️ AND THE SAME DELIBERATE UPDATE, FOR THE SAME REASON (§1.6). This was
    // `creator: 60, referral: 10` — the creator leg stated NET of a referral
    // that had not been named yet. Under the launch referral an undelegated
    // Robinhood creator receives the WHOLE 70 (`_routeFee` folds the slice back
    // into their cut), so a 0.60% creator label understated the default case by
    // 10 bps — which is the exact failure this tier was added to prevent, one
    // chain over. `creator` is the gross cut on both chains now.
    //
    // ⚠️ AND `referral` WENT 10 → 0 WITH THE FEE-SPLIT PIVOT (2026-10-11). The
    // contract was undeployed, so the pivot retired REFERRAL_FEE_BPS outright:
    // the team share on EVM is a per-launch ratio of the gross 70, read from
    // `splits[token]`, and no EVM market ever paid a fixed 10. A real 0, like
    // dex_large's; §2b and §4c pin the retirement against the contract.
    bonding_evm: { total: 130, creator: 70, referral: 0, house: 40, lp: 20 },
    // Robinhood AMM. Same total, same LP share AND the same referral leg as
    // dex_standard — the EVM referral is real on chain (SigmaPool.sol credits
    // claimable[referrer] per swap). It is carved out of the CREATOR's leg,
    // not house: the creator funds it (70 -> 60) and Sigma stays whole at 40.
    //
    // ⚠️ THE CREATOR/HOUSE SPLIT DIFFERS FROM dex_standard ON PURPOSE, AND THE
    // ASYMMETRY IS NOT DRIFT. EVM house was already 40 and never funded a
    // referral, so it stays; Solana house HAD been funding one, so it returns
    // to 60 as its creator drops to 40. Same rule, two starting points. Do not
    // reconcile these to a single pair of numbers.
    //
    // BOTH unpayable cases fold back to the CREATOR, and house is its own 40
    // in every one of them. An absent referrer — no team wallet named, which is
    // every pool whose creator has not delegated — leaves the creator their
    // full 70. A SELF-REFERRAL returns the same 70, so the trader gains
    // nothing. House folding the slice is the retired behaviour: it made
    // Sigma's realised leg 50 on the unreferred path and the creator 10 short.
    //
    // ⚠️ AND THESE TWO LINES SAID 60 AND 40 WHILE THE PARAGRAPH ABOVE SPELLED
    // OUT 70. The pin stated the creator leg NET of a slice nobody had named —
    // the contract's own encoding — so the mirror published the delegated
    // figure as every creator's figure, and `computeTradeFeesForTier` added
    // the difference to Sigma. `creator` is the GROSS cut on all four tiers
    // that have one now; §3 and §3b tie each one to the program constant that
    // enforces it, in whichever encoding that program uses.
    //
    // ⚠️ `referral` 10 → 0 with the fee-split pivot (2026-10-11), as on
    // bonding_evm: SigmaPool's fixed REFERRAL_FEE_BPS is retired and
    // `_routeFee` divides the gross 70 by the launch's split instead.
    dex_evm: { total: 130, creator: 70, referral: 0, house: 40, lp: 20 },
    dex_standard: { total: 130, creator: 50, referral: 10, house: 60, lp: 20 },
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
  // ⚠️ THESE FIVE STILL PAIR UP ONE-TO-ONE, BUT REFERRAL_FEE_BPS NO LONGER
  // MEANS WHAT IT MEANT (§1.6). Both sides moved it inside the creator's leg in
  // the same pass — the program's docblock calls it "a slice of
  // CREATOR_FEE_BPS", the tier carries `referralInsideCreator` — so the two
  // numbers describe the same 10 bps and the comparison is still exact. What
  // changed is that it is no longer a term in either side's SUM: §1 skips it on
  // a launch-referral tier and §3d reads the program's compile-time assert that
  // leaves it out. Pairing it here and summing it there is what the old model
  // did, and that is how Sigma came to collect 60 while the constants said 50.
  const pairsLaunchpad: Array<[string, number]> = [
    ["TRADE_FEE_BPS", b.totalBps],
    ["CREATOR_FEE_BPS", b.split.creator],
    ["REFERRAL_FEE_BPS", b.split.referral],
    ["TREASURY_FEE_BPS", b.split.house],
    ["LP_FEE_BPS", b.split.lp],
  ];
  for (const [name, ts] of pairsLaunchpad) {
    const rs = rustConst(LAUNCHPAD_RS, name);
    check(rs === ts, `launchpad program ${name}=${rs} matches fees.ts ${ts}`);
  }
  // And the three the program splits a trade into must still exhaust the fee —
  // read from the program, so a leg moved into the referral's old slot fails
  // here rather than in a trader's wallet.
  {
    const c = rustConst(LAUNCHPAD_RS, "CREATOR_FEE_BPS");
    const l = rustConst(LAUNCHPAD_RS, "LP_FEE_BPS");
    const h = rustConst(LAUNCHPAD_RS, "TREASURY_FEE_BPS");
    const t = rustConst(LAUNCHPAD_RS, "TRADE_FEE_BPS");
    check(
      c !== null && l !== null && h !== null && t !== null && c + l + h === t,
      `launchpad program CREATOR+LP+TREASURY (${c}+${l}+${h}) == TRADE_FEE_BPS ${t} — three legs, no fourth`
    );
  }

  const d = FEE_TIERS.dex_standard;
  const l = FEE_TIERS.dex_large;
  // ⚠️ STD_CREATOR_FEE_BPS IS THE **NET** CREATOR LEG, AND THE MIRROR STATES
  // THE GROSS ONE. sigma-dex declares four legs summing to DEFAULT_FEE_BPS
  // (40 + 10 + 60 + 20), with the creator's constant stated net of the slice —
  // the same encoding SigmaPool uses and the OPPOSITE of the launchpad's,
  // which states the creator gross and sums three. fees.ts publishes gross on
  // every tier, because gross is what a creator is quoted. So the pairing is
  // `STD_CREATOR + STD_REFERRAL == tier.creator`, asserted below as two
  // constants against one — not `STD_CREATOR == tier.creator`, which is what
  // this line said and what forced the mirror to publish 40.
  const pairsDex: Array<[string, number]> = [
    ["DEFAULT_FEE_BPS", d.totalBps],
    ["STD_CREATOR_FEE_BPS", d.split.creator - d.split.referral],
    ["STD_REFERRAL_FEE_BPS", d.split.referral],
    ["STD_HOUSE_FEE_BPS", d.split.house],
    ["STD_LP_FEE_BPS", d.split.lp],
    ["LARGE_FEE_BPS", l.totalBps],
    ["LARGE_CREATOR_FEE_BPS", l.split.creator],
    ["LARGE_REFERRAL_FEE_BPS", l.split.referral],
    // ⚠️ THESE TWO WERE MISSING. The section's stated contract is "the mirror
    // must match the DEPLOYED PROGRAMS", and two of dex_large's four legs were
    // never compared against the program at all — LARGE_HOUSE_FEE_BPS and
    // LARGE_LP_FEE_BPS could drift with this gate green. harness-fee-split
    // happens to pin both against literals, which is redundancy nobody
    // documented and not a substitute for the check that claims to do it.
    ["LARGE_HOUSE_FEE_BPS", l.split.house],
    ["LARGE_LP_FEE_BPS", l.split.lp],
  ];
  for (const [name, ts] of pairsDex) {
    const rs = rustConst(DEX_RS, name);
    check(rs === ts, `dex program ${name}=${rs} matches fees.ts ${ts}`);
  }
  // ── 3a2. THE SOLANA AMM'S CREATOR LEG, STATED AS THE PROGRAM STATES IT ──
  // The pairing above is net-vs-net; this is the gross identity it implies,
  // spelled out, plus the half that actually protects a creator: Sigma's leg is
  // a CONSTANT, so the slice has nowhere to come from except the creator's.
  {
    const stdCreator = rustConst(DEX_RS, "STD_CREATOR_FEE_BPS");
    const stdReferral = rustConst(DEX_RS, "STD_REFERRAL_FEE_BPS");
    const stdHouse = rustConst(DEX_RS, "STD_HOUSE_FEE_BPS");
    const stdLp = rustConst(DEX_RS, "STD_LP_FEE_BPS");
    const stdTotal = rustConst(DEX_RS, "DEFAULT_FEE_BPS");
    check(
      stdCreator !== null && stdReferral !== null && stdHouse !== null && stdLp !== null && stdTotal !== null,
      "sigma-dex declares all five Tier-1 constants in a form this gate can read"
    );
    if (stdCreator !== null && stdReferral !== null && stdHouse !== null && stdLp !== null && stdTotal !== null) {
      check(
        stdCreator + stdReferral === d.split.creator,
        `dex program STD_CREATOR ${stdCreator} + STD_REFERRAL ${stdReferral} == fees.ts dex_standard creator ${d.split.creator} — the GROSS cut, which is what a creator is quoted`
      );
      // The creator's gross cut is whatever the fee leaves after Sigma and LP.
      // Derived from the program's own four constants, so a leg moved between
      // creator and house fails here even if both sides were edited together.
      check(
        stdTotal - stdHouse - stdLp === d.split.creator,
        `dex program total ${stdTotal} − house ${stdHouse} − lp ${stdLp} == the creator's ${d.split.creator} bps — the slice is INSIDE that, not beside it`
      );
      check(
        stdHouse === d.split.house,
        `dex program STD_HOUSE ${stdHouse} == Sigma's published ${d.split.house} bps — one constant, so attribution cannot move it`
      );
      check(
        stdReferral > 0 && stdReferral < stdCreator + stdReferral,
        `dex program STD_REFERRAL ${stdReferral} is a real, non-zero slice that fits inside the creator's cut`
      );
    }
  }

  // ── 3d. THE LAUNCH REFERRAL IS CARVED FROM THE CREATOR, ON BOTH CHAINS ──
  // docs/TOKEN_CONTRACTS_SPEC.md §1.6, and §0.1's one hard rule about money:
  // "Sigma's portion is never touched by any contract." The launch referral is
  // the first mechanism that pays a THIRD party out of a curve trade, so it is
  // the first one that could take its 10 bps from the wrong leg — and the
  // launchpad is where that had already happened once, in the other direction:
  // `split_trade_fee` booked the 10 as a fourth leg and every call site added it
  // straight onto the treasury's cut, so Sigma collected 60 while the constants
  // said 50 and the docblocks promised the difference to a referral programme
  // that did not exist. §1.6 gives the 10 a real destination out of the
  // CREATOR's leg and makes TREASURY_FEE_BPS the honest 60.
  //
  // WHAT CAN AND CANNOT BE MEASURED FROM HERE, STATED. A lamport-exact proof
  // that the treasury leg is identical with and without a partner is a TRADE,
  // and it lives where trades are: `cargo test -p sigma-launchpad --lib`
  // (fee_split_tests sweeps every fee 0..20_000), tests/launch-referral.ts pays
  // a real partner on localnet, test/evm/LaunchReferral.t.sol does the EVM side.
  // What this gate adds is the half none of those can see — that the CONSTANTS
  // leave the referral nowhere to come from except the creator, that the mirror
  // publishes the same arrangement, and that no source line has quietly
  // reconnected the slice to the treasury. The greps are labelled as greps.
  console.log("\n── 3d. The launch referral comes out of the CREATOR — Sigma is never touched ──");
  {
    // Founder-locked, spec §0.1 + §1.6. The only literals in this section;
    // everything else is read from a program, a contract or fees.ts.
    const MODEL = {
      solana: {
        label: "launchpad",
        creatorCut: 50, // the creator's WHOLE cut — the slice lives INSIDE it
        slice: 10, //      delegated out of that cut, never added to it
        creatorWhenDelegated: 40,
        sigma: 60,
        lp: 20,
        total: 130,
        tier: FEE_TIERS.bonding,
      },
      // ⚠️ NO FIXED SLICE ON EVM (fee-split pivot, 2026-10-11): the contracts
      // were undeployed, REFERRAL_FEE_BPS is retired, and the team share is a
      // per-launch ratio of the gross 70. The legacy arithmetic below still
      // runs for this chain with slice 0 — which makes every "delegated"
      // figure equal the gross — and the checks that only make sense with a
      // slice are gated on `slice > 0`.
      robinhood: {
        label: "SigmaBondingCurve",
        creatorCut: 70,
        slice: 0,
        creatorWhenDelegated: 70,
        sigma: 40,
        lp: 20,
        total: 130,
        tier: FEE_TIERS.bonding_evm,
      },
    } as const;

    // ⚠️ THE EVM SLICE IS THE MIRROR'S, NOT THE CONTRACT'S (fee-split pivot,
    // 2026-10-11). Both EVM contracts were undeployed, so the pivot changed
    // them outright: CREATOR_FEE_BPS became the GROSS 70 — the launchpad's
    // encoding — and the fixed REFERRAL_FEE_BPS was RETIRED, because a split
    // launch's team share is a per-launch ratio of the 70 and no EVM market
    // ever traded the fixed slice. fees.ts keeps `bonding_evm.split.referral`
    // as the LEGACY slice so the pre-pivot arithmetic below still describes
    // one model on both chains; on Robinhood that figure has no chain
    // constant to be compared with, and §4c pins the retirement instead. On
    // Solana the slice is DEPLOYED (every pre-pivot market still pays it) and
    // is read from the program as before.
    const DECLARED = {
      solana: {
        total: rustConst(LAUNCHPAD_RS, "TRADE_FEE_BPS"),
        creator: rustConst(LAUNCHPAD_RS, "CREATOR_FEE_BPS"),
        referral: rustConst(LAUNCHPAD_RS, "REFERRAL_FEE_BPS"),
        lp: rustConst(LAUNCHPAD_RS, "LP_FEE_BPS"),
        treasury: rustConst(LAUNCHPAD_RS, "TREASURY_FEE_BPS"),
      },
      robinhood: {
        total: solConst(CURVE_SOL, "TRADE_FEE_BPS"),
        creator: solConst(CURVE_SOL, "CREATOR_FEE_BPS"),
        referral: FEE_TIERS.bonding_evm.split.referral,
        lp: solConst(CURVE_SOL, "LP_FEE_BPS"),
        treasury: solConst(CURVE_SOL, "TREASURY_FEE_BPS"),
      },
    };
    check(
      solConst(CURVE_SOL, "REFERRAL_FEE_BPS") === null,
      "SigmaBondingCurve declares NO REFERRAL_FEE_BPS — retired with the split: the team share is a per-launch ratio of the gross 70, not a constant leg"
    );

    for (const chain of ["solana", "robinhood"] as const) {
      const m = MODEL[chain];
      const d = DECLARED[chain];
      const unreadable = Object.entries(d)
        .filter(([, v]) => v === null)
        .map(([k]) => k);
      check(
        unreadable.length === 0,
        `${m.label}: declares all five fee constants in a form this gate can read`,
        `${unreadable.join(", ")} — a constant this gate cannot parse is a constant ` +
          `nothing below is checking, so this is a HARD failure, not a skip`
      );
      if (unreadable.length > 0) continue;
      const total = d.total!,
        creatorConst = d.creator!,
        referral = d.referral!,
        lp = d.lp!,
        treasury = d.treasury!;

      // THE CREATOR'S WHOLE CUT, DERIVED FROM THE CHAIN'S OWN NUMBERS: whatever
      // is left of the trade fee once the LP and Sigma are paid. Derived rather
      // than read off CREATOR_FEE_BPS on purpose — that is what makes the checks
      // below independent of how each chain chose to ENCODE the carve-out, and
      // it is the identity the old Solana model failed: with TREASURY at 50 this
      // came out at 60 against a CREATOR_FEE_BPS of 50, and the missing 10 was
      // the referral leg the treasury was absorbing.
      const grossCreator = total - lp - treasury;
      check(total === m.total, `  ${chain}: total ${total} == ${m.total} bps`);
      check(lp === m.lp, `  ${chain}: liquidity ${lp} == ${m.lp} bps`);
      check(treasury === m.sigma, `  ${chain}: SIGMA ${treasury} == ${m.sigma} bps — untouched by the referral`);
      check(
        grossCreator === m.creatorCut,
        `  ${chain}: the creator's whole cut is ${grossCreator} == ${m.creatorCut} bps (total − lp − sigma)`
      );

      // THE SLICE, AND THAT IT IS REAL WHERE IT EXISTS. On Solana `> 0` is the
      // non-vacuity: a zeroed referral satisfies every identity in this section
      // and pays nobody. On EVM the slice is a real 0 by the pivot — asserted
      // as such, so a fixed slice cannot quietly return.
      check(referral === m.slice, `  ${chain}: the partner's slice is ${referral} == ${m.slice} bps`);
      if (m.slice > 0) {
        check(
          referral > 0,
          `  ${chain}: and it is NOT zero — a 0 bps slice satisfies every identity here and pays no partner`
        );
      } else {
        check(
          referral === 0,
          `  ${chain}: and it is ZERO — no fixed slice exists on this chain; the team share is the launch's split`
        );
      }
      check(
        referral < grossCreator,
        `  ${chain}: the slice FITS INSIDE the creator's cut (${referral} < ${grossCreator}) — "creator − referral" cannot underflow`
      );

      // ⚠️ THE TWO CHAINS ENCODED THE CARVE-OUT DIFFERENTLY, AND THAT WAS NOT
      // DRIFT. The launchpad's CREATOR_FEE_BPS is the GROSS 50 with the slice
      // inside it (the program subtracts at the point of payment); the curve's
      // WAS the NET 60 with REFERRAL_FEE_BPS declared beside it — until the
      // pivot retired the slice and made CREATOR_FEE_BPS the gross 70 too. Both
      // describe a creator owed `grossCreator`, so demand exactly ONE of the
      // two readings where a slice exists — a CREATOR_FEE_BPS coherent with
      // neither means some leg is short by the slice, which is the pre-
      // 2026-10-03 state of the launchpad. With no slice the two readings are
      // one: the constant must simply BE the gross.
      const sliceInsideCreatorConst = creatorConst === grossCreator;
      const creatorConstNetOfSlice = creatorConst + referral === grossCreator;
      check(
        referral === 0 ? sliceInsideCreatorConst : sliceInsideCreatorConst !== creatorConstNetOfSlice,
        `  ${chain}: CREATOR_FEE_BPS=${creatorConst} is coherent with exactly one encoding ` +
          `(${referral === 0 ? "the GROSS leg — no slice to encode" : sliceInsideCreatorConst ? "slice INSIDE it" : creatorConstNetOfSlice ? "declared NET of it" : "NEITHER"})`,
        `${creatorConst} is neither ${grossCreator} nor ${grossCreator - referral}. The creator is ` +
          `owed ${grossCreator} bps (total − lp − sigma) and the slice is ${referral}, so some ` +
          `recipient is short or over by the difference on every trade.`
      );
      // CREATOR + REFERRAL == THE CREATOR-LEG CONSTANT (§1.6's own words), in
      // whichever encoding this chain uses. Ties the DECLARED constant back to
      // the derived cut, so neither can move alone.
      const creatorWhenDelegated = sliceInsideCreatorConst ? creatorConst - referral : creatorConst;
      check(
        creatorWhenDelegated + referral === grossCreator,
        `  ${chain}: creator ${creatorWhenDelegated} + referral ${referral} == the creator-leg constant ${grossCreator} — the slice is MOVED, never minted`
      );
      check(
        creatorWhenDelegated === m.creatorWhenDelegated,
        `  ${chain}: delegated, the creator keeps ${creatorWhenDelegated} == ${m.creatorWhenDelegated} bps and the partner ${referral}`
      );

      // THE MIRROR PUBLISHES THE SAME ARRANGEMENT — the slice inside the
      // creator's leg, not beside it, and the trader's total unmoved.
      const t = m.tier;
      check(t.totalBps === total, `  ${chain}: fees.ts ${t.id} total ${t.totalBps} == ${total}`);
      check(
        t.split.creator === grossCreator,
        `  ${chain}: fees.ts ${t.id} creator ${t.split.creator} == the GROSS cut ${grossCreator} — what a creator is quoted before they delegate`
      );
      check(
        (t.referralInsideCreator === true) === (m.slice > 0),
        m.slice > 0
          ? `  ${chain}: fees.ts ${t.id} marks the slice as INSIDE the creator's leg, not a fifth recipient`
          : `  ${chain}: fees.ts ${t.id} carries NO carve-out flag — there is no fixed slice on this chain`
      );
      check(
        t.split.referral === referral,
        `  ${chain}: fees.ts ${t.id} slice ${t.split.referral} == the chain's own ${referral} bps`
      );
      check(t.split.house === treasury, `  ${chain}: fees.ts ${t.id} house ${t.split.house} == ${treasury}`);
      check(t.split.lp === lp, `  ${chain}: fees.ts ${t.id} lp ${t.split.lp} == ${lp}`);
      check(
        t.split.creator + t.split.house + t.split.lp === total,
        `  ${chain}: fees.ts ${t.id} creator + house + lp == the trader's ${total} bps — the slice is NOT a fourth term`
      );

      // THE LABELS, EXECUTED — the strings a creator and a trader actually read,
      // against the chain's own constants rather than a typed percentage.
      check(
        creatorFeeLabelFor(chain) === feeLabel(grossCreator),
        `  ${chain}: creatorFeeLabelFor -> ${creatorFeeLabelFor(chain)} == the creator's whole cut ${feeLabel(grossCreator)}`
      );
      check(
        platformFeeLabelFor(chain) === feeLabel(treasury),
        `  ${chain}: platformFeeLabelFor -> ${platformFeeLabelFor(chain)} == the program's own treasury leg ${feeLabel(treasury)}`,
        `Sigma's published take must BE the treasury constant. Adding the referral to it ` +
          `(the "held in treasury until the programme ships" model) presents the partner's ` +
          `10 bps as Sigma revenue; subtracting it understates Sigma by the same 10.`
      );
      // The create form prints these two BESIDE each other under the referral
      // field — "0.10% of your 0.50% goes to your partner, you keep 0.40%" —
      // so they are the copy a creator decides on, and they must come to the
      // creator's whole cut or the field is describing a fee that does not
      // exist. Anchored to the chain, never to a typed percentage (§8a).
      check(
        launchReferralBpsFor(chain) === referral,
        `  ${chain}: launchReferralBpsFor -> ${launchReferralBpsFor(chain)} == the chain's slice ${referral} bps`
      );
      check(
        referralFeeLabelFor(chain) === feeLabel(referral),
        `  ${chain}: referralFeeLabelFor -> ${referralFeeLabelFor(chain)} == ${feeLabel(referral)}`
      );
      check(
        creatorNetFeeLabelFor(chain) === feeLabel(grossCreator - referral),
        `  ${chain}: creatorNetFeeLabelFor -> ${creatorNetFeeLabelFor(chain)} == ${feeLabel(grossCreator - referral)} (what the creator keeps once they delegate)`
      );
      check(
        (creatorNetFeeLabelFor(chain) !== creatorFeeLabelFor(chain)) === (m.slice > 0),
        m.slice > 0
          ? `  ${chain}: and the two creator labels are DIFFERENT strings — a surface that mixed them up would quote the delegated figure to every creator`
          : `  ${chain}: and the two creator labels are the SAME string (${creatorFeeLabelFor(chain)}) — nothing is delegated by constant on this chain`
      );

      // THE TREASURY LEG IS IDENTICAL WITH AND WITHOUT A REFERRAL — executed on
      // the quoting path, which is the half of the claim that lives in TS.
      // computeTradeFeesForTier folds `split.referral` into the house when a
      // trade is unreferred; with the leg retired there is nothing to fold, so
      // Sigma's quoted leg is the same number in both worlds. The witness below
      // proves this check has teeth.
      const referred = computeTradeFeesForTier(t, { hasReferrer: true });
      const unreferred = computeTradeFeesForTier(t, { hasReferrer: false });
      check(
        referred.recipients.house === unreferred.recipients.house && referred.recipients.house === treasury,
        `  ${chain}: Sigma's quoted leg is ${referred.recipients.house} bps delegated and ${unreferred.recipients.house} not — identical, and == TREASURY ${treasury}`
      );
      check(
        referred.recipients.lp === unreferred.recipients.lp && referred.recipients.lp === lp,
        `  ${chain}: and the liquidity leg never moves (${lp} bps)`
      );
      // The ONLY thing delegation moves: the creator's leg down by the slice and
      // the partner's up by it. Both halves, or "nothing changed" would pass a
      // breakdown that quietly paid the partner nothing.
      check(
        unreferred.recipients.creator === grossCreator && unreferred.recipients.referral === 0,
        `  ${chain}: with no partner the creator is quoted the whole ${grossCreator} and nobody else is paid`
      );
      check(
        referred.recipients.creator === grossCreator - referral && referred.recipients.referral === referral,
        `  ${chain}: with one, the creator is quoted ${grossCreator - referral} and the partner ${referral} — moved, not minted`
      );
      for (const [world, br] of [["delegated", referred], ["undelegated", unreferred]] as const) {
        const r = br.recipients;
        check(
          r.creator + r.referral + r.holders + r.house + r.lp === total && r.holders === 0 && r.waived === 0,
          `  ${chain}: and the ${world} breakdown still sums to the trader's ${total} bps (a legacy row: no holders cut, nothing waived)`
        );
      }
    }

    // NON-VACUITY FOR THE TWO CHECKS ABOVE. With `split.referral` at 0 the fold
    // is a no-op, so "identical referred and unreferred" would also hold for a
    // tier that had no referral mechanism at all. The witness has to rule that
    // out — and it has to do so WITHOUT asserting the retired fold.
    //
    // ⚠️ THIS WITNESS USED TO ASSERT THE DEFECT, IN SO MANY WORDS: "dex_standard
    // DOES fold its per-trade referral into the house (60 -> 70)". It was a
    // deliberate, well-reasoned witness for a model that has since been
    // repealed on chain — sigma-dex pays STD_HOUSE_FEE_BPS = 60 on every swap
    // and returns the unattributed slice to the creator's 50 — so the gate was
    // REQUIRING the client to misquote both legs, and fixing fees.ts alone
    // turned this red for the right reason. Both had to move together.
    //
    // WHAT MAKES THE INVERTED FORM A REAL WITNESS AND NOT A TAUTOLOGY. Three
    // independent facts, and the first two are what a single `wUn === wRef`
    // would have missed:
    //   1. the slice is NON-ZERO, so there is something that could have moved;
    //   2. `hasReferrer` is WIRED — flipping it moves the creator's leg by
    //      exactly the slice, in the right direction. A `computeTradeFeesForTier`
    //      that ignored the flag entirely would pass "house unchanged" and fail
    //      this;
    //   3. Sigma's leg does NOT move, and equals the program's own constant.
    // Together they say: attribution demonstrably changes the breakdown, and
    // the one leg it does not change is Sigma's.
    {
      const w = FEE_TIERS.dex_standard;
      const wRef = computeTradeFeesForTier(w, { hasReferrer: true }).recipients;
      const wUn = computeTradeFeesForTier(w, { hasReferrer: false }).recipients;
      const stdHouse = rustConst(DEX_RS, "STD_HOUSE_FEE_BPS");
      check(
        w.split.referral > 0,
        `witness: dex_standard's slice is a real ${w.split.referral} bps — something could have moved`
      );
      check(
        wUn.creator === wRef.creator + w.split.referral &&
          wUn.referral === 0 &&
          wRef.referral === w.split.referral,
        `witness: attribution MOVES the creator's leg by exactly the slice ` +
          `(${wUn.creator} undelegated -> ${wRef.creator} + ${wRef.referral} delegated) — ` +
          `so hasReferrer is wired and the check above is not reading a dead parameter`
      );
      check(
        wUn.house === wRef.house && wUn.house === stdHouse,
        `witness: and Sigma's leg does NOT move with it (${wRef.house} == ${wUn.house} == STD_HOUSE_FEE_BPS ${stdHouse}) — ` +
          `the AMM renders the creator's FULL leg unreferred; the retired fold would read ${wRef.house + w.split.referral}`
      );
      check(
        wUn.creator === w.split.creator,
        `witness: unreferred, dex_standard renders the creator's whole ${w.split.creator} bps — not the delegated ${w.split.creator - w.split.referral}`
      );
    }
    // AND THE FOLD BRANCH IS STILL LIVE SOMEWHERE, which is what keeps the flag
    // load-bearing rather than cosmetic. `nonplatform_solana` has `creator: 0`
    // — Sigma routes a pair it did not launch, so there is no creator leg to
    // return an unattributed slice to and the House does take it. If NO tier
    // took the else branch, `insideCreator` would be dead code and every
    // "identical referred and unreferred" check above would be vacuous by
    // construction.
    {
      const f = FEE_TIERS.nonplatform_solana;
      const fRef = computeTradeFeesForTier(f, { hasReferrer: true }).recipients;
      const fUn = computeTradeFeesForTier(f, { hasReferrer: false }).recipients;
      check(
        f.referralInsideCreator !== true &&
          f.split.referral > 0 &&
          f.split.creator === 0 &&
          fUn.house === fRef.house + f.split.referral,
        `witness: the fold branch is LIVE — nonplatform_solana has no creator leg, so its ` +
          `unattributed slice does reach the House (${fRef.house} -> ${fUn.house}); ` +
          `referralInsideCreator therefore selects between two real behaviours`
      );
    }

    // SIGMA'S SOLANA TAKE DID NOT MOVE ACROSS THIS CHANGE. The claim §0.1 makes
    // and the one a reader is most likely to doubt, since TREASURY_FEE_BPS went
    // 50 -> 60 in the same commit. Literals, because they are history: the
    // pre-pass source is gone, so there is nothing left to read them from.
    const SIGMA_BEFORE_BOOKED = 50; // TREASURY_FEE_BPS as it was declared
    const SIGMA_BEFORE_ABSORBED = 10; // the referral leg every call site added to it
    check(
      DECLARED.solana.treasury === SIGMA_BEFORE_BOOKED + SIGMA_BEFORE_ABSORBED,
      `TREASURY_FEE_BPS ${DECLARED.solana.treasury} == the ${SIGMA_BEFORE_BOOKED} it booked + the ${SIGMA_BEFORE_ABSORBED} it absorbed — Sigma's take is unchanged, only honest`
    );
    // ⚠️ AND THE GROSS/NET PAIR MUST STAY ONE NUMBER. fees.ts exported
    // PLATFORM_FEE_BPS ("house + referral — what the treasury actually receives
    // today") and PLATFORM_NET_FEE_BPS ("once referrals ship and the 0.10% is
    // paid out") — two Sigma figures 10 bps apart, which existed ONLY to
    // describe the held-in-treasury model. The referral is the creator's now,
    // so there is one Sigma number and both names must be it. Pinned because
    // the pair is still exported and a surface reaching for the "gross" one
    // would overstate Sigma by the partner's slice — the same 10 bps, the same
    // mistake, from the other end.
    check(
      PLATFORM_FEE_BPS === PLATFORM_NET_FEE_BPS && PLATFORM_FEE_BPS === DECLARED.solana.treasury,
      `and Sigma has ONE published figure: PLATFORM_FEE_BPS ${PLATFORM_FEE_BPS} == PLATFORM_NET_FEE_BPS ${PLATFORM_NET_FEE_BPS} == TREASURY_FEE_BPS ${DECLARED.solana.treasury}`,
      `a gross/net pair 10 bps apart is the retired model: the referral is not held in the treasury any more`
    );

    // ── BY SOURCE: the launchpad never pays the referral to the treasury ──
    // Greps, and labelled as such. They are here because the property is about
    // code SHAPE: there is no input that makes a treasury leg computed as
    // `fee − creator − lp` depend on the referral, so the thing to assert is
    // that it is still computed that way and that no call site adds it back.
    const LIB_RS = join(ROOT, "programs/sigma-launchpad/src/lib.rs");
    const libSrc = stripComments(readFileSync(LIB_RS, "utf8"), ".rs");
    const constsSrc = stripComments(readFileSync(LAUNCHPAD_RS, "utf8"), ".rs");

    check(
      /CREATOR_FEE_BPS\s*\+\s*LP_FEE_BPS\s*\+\s*TREASURY_FEE_BPS\s*==\s*TRADE_FEE_BPS/.test(constsSrc),
      "BY SOURCE: constants.rs proves CREATOR + LP + TREASURY == TRADE at COMPILE time"
    );
    check(
      !/REFERRAL_FEE_BPS\s*\+[^;]*==\s*TRADE_FEE_BPS/.test(constsSrc) &&
        !/\+\s*REFERRAL_FEE_BPS[^;]*==\s*TRADE_FEE_BPS/.test(constsSrc),
      "  └ and the referral is NOT one of the legs that sum to the total"
    );
    check(
      /REFERRAL_FEE_BPS\s*<\s*CREATOR_FEE_BPS/.test(constsSrc),
      "  └ and REFERRAL_FEE_BPS < CREATOR_FEE_BPS, so `creator − referral` cannot underflow on any trade"
    );
    // POSITIVE, AND BOUNDED BY A REAL DELIMITER — the contiguous run of `///`
    // lines immediately above the declaration, not a character window. A
    // blocklist is useless here: house style quotes the superseded model in
    // order to repudiate it, so the thing to assert is what the docblock SAYS.
    {
      const constsRaw = readFileSync(LAUNCHPAD_RS, "utf8").split("\n");
      const declAt = constsRaw.findIndex((l) => /^pub const REFERRAL_FEE_BPS\b/.test(l));
      let top = declAt;
      while (top > 0 && /^\s*\/\/\//.test(constsRaw[top - 1])) top -= 1;
      const doc = declAt < 0 ? "" : constsRaw.slice(top, declAt).join(" ");
      check(declAt >= 0 && doc.trim().length > 0, "the REFERRAL_FEE_BPS docblock was found (the run of /// lines above it)");
      check(
        /out of (?:the )?creator/i.test(doc),
        "  └ and it says in words that the slice is taken OUT OF the creator's leg",
        doc.replace(/\s+/g, " ").trim().slice(0, 170)
      );
    }

    // split_trade_fee's treasury leg: `fee`, less the creator and the LP, and
    // NOTHING ELSE. A `checked_sub(referral)` reappearing here is the whole
    // regression this section exists to catch.
    {
      const at = libSrc.indexOf("fn split_trade_fee");
      const end = at < 0 ? -1 : libSrc.indexOf("\n}", at);
      const fn = at < 0 || end < 0 ? "" : libSrc.slice(at, end);
      check(fn.length > 0, "split_trade_fee was found in lib.rs and bounded by its own closing brace");
      const expr = /let\s+treasury\s*=\s*fee([\s\S]*?);/.exec(fn)?.[1] ?? "";
      check(expr.length > 0, "  └ and its treasury leg is derived from `fee`");
      check(
        /checked_sub\(creator\)/.test(expr) && /checked_sub\(lp\)/.test(expr),
        "  └ by subtracting the creator's leg and the LP's"
      );
      check(
        !/referral/i.test(expr),
        "  └ and NOTHING else — no referral term, so Sigma's leg is a function of the fee alone",
        expr.replace(/\s+/g, " ").trim().slice(0, 160)
      );
    }

    const reconnected = libSrc.match(/legs\.referral\s*\+\s*legs\.treasury|legs\.treasury\s*\+\s*legs\.referral/g) ?? [];
    check(
      reconnected.length === 0,
      "BY SOURCE: no handler adds the referral back onto the treasury's cut (the retired `legs.referral + legs.treasury`)",
      `${reconnected.length} site(s) still do`
    );
    const treasuryCutSites = libSrc.match(/let\s+treasury_cut\s*=\s*legs\.treasury\s*;/g) ?? [];
    check(
      treasuryCutSites.length === 4,
      `BY SOURCE: all four trade handlers take Sigma's cut as the leg itself (${treasuryCutSites.length}/4 — buy, sell, buy_v2, sell_v2)`
    );
    const otherTreasuryWrites = libSrc.match(/\btreasury_cut\b\s*=(?!=)(?!\s*legs\.treasury\s*;)/g) ?? [];
    check(
      otherTreasuryWrites.length === 0,
      `  └ and nothing else ever writes treasury_cut (${otherTreasuryWrites.length} other assignment(s))`
    );
    // The slice is paid ONLY to a partner that exists, and ONLY out of the
    // creator's leg. Four of each: one per trade handler.
    const gated =
      libSrc.match(
        /let\s+referral_cut\s*=\s*if\s+referral_dest\.is_some\(\)\s*\{\s*legs\.referral\s*\}\s*else\s*\{\s*0\s*\}\s*;/g
      ) ?? [];
    check(
      gated.length === 4,
      `BY SOURCE: all four handlers pay the slice only when a partner exists (${gated.length}/4); no partner means 0 and the creator keeps the lot`
    );
    const fromCreator = libSrc.match(/checked_sub\(referral_cut\)/g) ?? [];
    check(
      fromCreator.length === 4,
      `  └ and all four take it OUT OF the creator's leg (${fromCreator.length}/4 subtract it from the creator's slice)`
    );

    // ── BY SOURCE: the EVM curve's treasury is the remainder of the FEE ──
    // The contract computes the creator LEG and lp, then `treasury = fee − the
    // two`; the leg is divided team / dev / holders AFTER that line (§4c pins
    // the division), so no share — named or not, 0 or the whole leg — can
    // reach the remainder. That statement IS the "identical with and without"
    // property on this chain, which is why the single write is pinned.
    {
      const curveSrc = stripComments(readFileSync(CURVE_SOL, "utf8"), ".sol");
      const feeLibSrc = stripComments(readFileSync(FEE_LIB_SOL, "utf8"), ".sol");
      // The remainder is SigmaFeeSplit.legs; the curve must take its legs
      // from there and write treasuryCut nowhere itself.
      const LEGS_CALL = "(uint256 creatorLeg, uint256 lpCut, uint256 treasuryCut) = SigmaFeeSplit.legs(fee);";
      check(
        curveSrc.split(LEGS_CALL).length === 2 && !/fee \* (?:CREATOR|LP|TREASURY)_FEE_BPS/.test(solFn(curveSrc, "_routeFee")),
        "BY SOURCE: SigmaBondingCurve._routeFee takes its three legs from SigmaFeeSplit.legs(fee) — once — and re-derives none locally"
      );
      const remainder = feeLibSrc.match(/treasuryCut\s*=\s*fee\s*-\s*creatorLeg\s*-\s*lpCut\s*;/g) ?? [];
      check(
        remainder.length === 1,
        `BY SOURCE: SigmaFeeSplit.legs takes the treasury as the remainder after the creator LEG + lp (${remainder.length} site) — before the leg is divided`
      );
      // ⚠️ COMPOUND ASSIGNMENTS COUNT. This matched `treasuryCut =` only, so a
      // `treasuryCut -= x;` would have passed it while the sentence it prints
      // was false. Widened to every assignment operator; the count stays ONE.
      // The split (2026-10-11) divides the CREATOR leg and never touches this
      // remainder, which is exactly what the single write proves.
      const anyTreasuryWrite = [
        ...(feeLibSrc.match(/\btreasuryCut\b\s*[-+*/]?=(?!=)/g) ?? []),
        ...(curveSrc.replace(LEGS_CALL, "").match(/\btreasuryCut\b\s*[-+*/]?=(?!=)/g) ?? []),
      ];
      check(
        anyTreasuryWrite.length === 1,
        `  └ and that remainder is the ONLY write to treasuryCut (${anyTreasuryWrite.length}, compound assignments included) — nothing re-cuts Sigma's leg afterwards, no share of the split included`
      );
      check(
        /devCut\s*=\s*creatorLeg\s*-\s*teamCut\s*-\s*holdersCut\s*;/.test(solFn(feeLibSrc, "cuts")) &&
          /SigmaFeeSplit\.cuts\(creatorLeg, s\.teamBps, s\.holdersBps\)/.test(curveSrc) &&
          !/referralCut/.test(curveSrc + feeLibSrc),
        "  └ and the leg is divided INSIDE itself — the dev share is the leg less team and holders — with no referral term left anywhere in the contract"
      );
    }
  }

  // ── 3b. AN EXTERNAL PAIR MUST NOT CARRY A SIGMA PLATFORM RATE ──
  // Every DEX-screener row comes from /api/market-tokens with isSigma:false and
  // a "new"/"mid" bucket — never "graduated" — so resolveFeeStage returned
  // "bonding" for 100% of them and toFeeChain folded ethereum/base/bsc/hyperevm
  // to solana. Hovering Buy on a real Base pair rendered "Trading fee 1.30% ·
  // Bonding curve · Sigma 0.50% / Creator 0.50% / Liquidity 0.20% / Referral
  // 0.10%" and "Auto-switches to the DEX fee when $X graduates". None of it
  // exists for a token Sigma never launched.
  console.log("\n── 3b. Non-platform pairs get the non-platform schedule ──");
  {
    // The fixture IS the bug: without the flag these resolve to the platform
    // bonding tier, which is what the screener was showing.
    for (const chain of ["ethereum", "base", "bsc", "hyperevm"] as const) {
      const asPlatform = resolveFeeTier({ bucket: "mid", chain: toFeeChain(chain) });
      check(
        asPlatform.id === "bonding_evm" || asPlatform.id === "bonding",
        `${chain}: WITHOUT the flag it still resolves to a platform bonding tier (${asPlatform.id}) — the defect is real`
      );
      const external = resolveFeeTier({
        bucket: "mid",
        chain: toFeeChain(chain),
        isPlatformLaunch: false,
      });
      check(
        external.id === "nonplatform_evm",
        `${chain}: with it, the EVM non-platform tier (${external.id})`
      );
      check(
        external.totalBps === 50,
        `${chain}: 0.50% total, not 1.30% (${external.totalBps} bps)`
      );
    }
// ── 2b. bonding_evm against the contract that actually charges it ──
    // The one tier in EXPECTED whose numbers nothing on chain was compared to.
    {
      const evmChain = {
        total: solConst(CURVE_SOL, "TRADE_FEE_BPS"),
        creator: solConst(CURVE_SOL, "CREATOR_FEE_BPS"),
        lp: solConst(CURVE_SOL, "LP_FEE_BPS"),
        house: solConst(CURVE_SOL, "TREASURY_FEE_BPS"),
      };
      for (const [leg, onChain] of Object.entries(evmChain)) {
        check(onChain !== null, `SigmaBondingCurve.sol declares ${leg}`);
      }
      const t = FEE_TIERS.bonding_evm;
      check(
        t.totalBps === evmChain.total,
        `bonding_evm total ${t.totalBps} == SigmaBondingCurve TRADE_FEE_BPS ${evmChain.total}`
      );
      // ⚠️ THE CONTRACT DECLARES THE GROSS 70 NOW (fee-split pivot, 2026-10-11).
      // It used to declare the creator NET of a fixed referral slice (60) with
      // REFERRAL_FEE_BPS beside it (10), and this compared against `total −
      // lp − treasury` to stay independent of that encoding. The pivot retired
      // the fixed slice — the team share is a per-launch ratio of the leg — so
      // CREATOR_FEE_BPS IS the whole leg, the same encoding as the launchpad,
      // and both readings are pinned: the declared constant and the remainder.
      check(
        t.split.creator === evmChain.creator &&
          t.split.creator === (evmChain.total ?? -1) - (evmChain.lp ?? 0) - (evmChain.house ?? 0),
        `bonding_evm creator ${t.split.creator} == CREATOR_FEE_BPS ${evmChain.creator} == the whole creator cut ` +
          `(TRADE ${evmChain.total} − LP ${evmChain.lp} − TREASURY ${evmChain.house}) — GROSS, the split's denominator`
      );
      check(t.split.lp === evmChain.lp, `bonding_evm lp ${t.split.lp} == LP_FEE_BPS ${evmChain.lp}`);
      check(
        t.split.house === evmChain.house,
        `bonding_evm house ${t.split.house} == TREASURY_FEE_BPS ${evmChain.house}`
      );
      // ⚠️ PINNED AS AN ABSENCE, THEN AS A VALUE, THEN AS AN ABSENCE AGAIN.
      // It first asserted the contract declared no REFERRAL_FEE_BPS; the
      // contract grew one (§1.6) and the check was inverted; the pivot retired
      // it and the check inverts back — for a different reason than the first
      // time. There is no fixed slice on this chain any more: the sum is THREE
      // terms (asserted in the constructor), and the mirror's `referral: 10`
      // is the LEGACY figure a pre-pivot market would have paid, kept so
      // `referralInsideCreator` (derived by §1b from the mirror's own numbers)
      // describes one model on both chains.
      const curveConstructor = stripComments(readFileSync(CURVE_SOL, "utf8"), ".sol");
      check(
        solConst(CURVE_SOL, "REFERRAL_FEE_BPS") === null &&
          /CREATOR_FEE_BPS \+ LP_FEE_BPS \+ TREASURY_FEE_BPS != TRADE_FEE_BPS/.test(curveConstructor) &&
          t.split.referral === 0 &&
          t.referralInsideCreator !== true,
        `bonding_evm: the contract declares no REFERRAL_FEE_BPS and sums THREE legs (70 + 20 + 40 == 130) — the team share is a per-launch ratio of the 70, and the mirror says the same (referral ${t.split.referral}, no carve-out flag)`
      );
    }

        const solExternal = resolveFeeTier({ bucket: "mid", chain: "solana", isPlatformLaunch: false });
    check(solExternal.id === "nonplatform_solana", "an external SOLANA pair gets its own tier");
    check(solExternal.totalBps === 70, `0.70% total (${solExternal.totalBps} bps)`);
    check(solExternal.split.referral === 20, `0.20% referral (${solExternal.split.referral} bps)`);

    // No creator and no LP leg: Sigma is routing someone else's pair, not
    // running the venue. A creator leg names a recipient who does not exist.
    for (const id of ["nonplatform_solana", "nonplatform_evm"] as const) {
      const t = FEE_TIERS[id];
      check(t.split.creator === 0, `${id}: NO creator leg — there is no creator to pay`);
      check(t.split.lp === 0, `${id}: NO LP leg — Sigma does not run this pool`);
      // ⚠️ THE REMAINING TWO LEGS, PER TIER. nonplatform_solana had its referral
      // pinned explicitly above; nonplatform_evm had NEITHER leg pinned
      // anywhere, so the whole 50 bps could move between referral and house
      // with only the SUM check below to satisfy — and it sums either way.
      // The values are read off fees.ts, not guessed: my first version asserted
      // 0/50 for the EVM tier and the gate refused it. It is 10/40.
      //
      // ⚠️ AND THIS PAIR IS THE ONLY ANCHOR nonplatform_evm HAS. There is no
      // EVM Tier 2 contract — a grep of contracts/evm for TIER2/nonplatform
      // returns nothing, and sigma-dex's TIER2_* constants are the SOLANA tier.
      // So this literal and fees.ts are pinned to each other and to nothing on
      // chain, and the sum check below passes at 5/45 or 10/40 alike. Moving
      // one without the other is undetectable here; moving BOTH to a number the
      // founder did not set is undetectable anywhere.
      const legs = {
        nonplatform_solana: { referral: 20, house: 50 },
        nonplatform_evm: { referral: 10, house: 40 },
      }[id];
      check(
        t.split.referral === legs.referral,
        `${id}: referral leg is ${legs.referral} bps (${t.split.referral})`
      );
      check(
        t.split.house === legs.house,
        `${id}: house leg is ${legs.house} bps (${t.split.house})`
      );
      check(
        t.split.creator + t.split.referral + t.split.house + t.split.lp === t.totalBps,
        `${id}: legs sum to the total (${t.totalBps} bps)`
      );
    }
    // A non-platform token has no lifecycle here, so no cliff can apply.
    check(
      resolveFeeTier({ bucket: "graduated", chain: "solana", isPlatformLaunch: false }).id ===
        "nonplatform_solana",
      "and a 'graduated' bucket cannot move an external pair onto a DEX tier"
    );
    check(
      resolveFeeTier({
        graduated: true,
        marketCapUsd: 50_000_000,
        chain: "solana",
        isPlatformLaunch: false,
      }).id === "nonplatform_solana",
      "nor can a $50M market cap reach the large-cap cliff"
    );
    // Absent means platform, so every pre-existing caller is unchanged.
    check(
      resolveFeeTier({ bucket: "mid", chain: "solana" }).id === "bonding",
      "an ABSENT flag still means a Sigma launch — no existing caller moved"
    );
  }

  // ── 3c. toFeeChain knows every EVM chain, not just Robinhood ──
  {
    // ⚠️ THE CHAIN VOCABULARY, IMPORTED — NOT A HAND-TYPED COPY OF IT.
    // This iterated five literal slugs. The set it judges is CHAINS, exported
    // from marketTokens/dexscreener, and a sixth EVM chain added there without
    // teaching toFeeChain would be priced on the SOLANA schedule with this
    // section green. The same file demands "DERIVED, NOT HAND-COPIED" of
    // BOUNDARIES four hundred lines below.
    check(CHAINS.length >= 6, `the chain vocabulary was imported (${CHAINS.length} slugs)`);
    for (const c of CHAINS) {
      if (c === "solana") continue;
      check(toFeeChain(c) === "robinhood", `toFeeChain("${c}") -> the EVM schedule`);
    }
    check(toFeeChain("solana") === "solana", 'toFeeChain("solana") -> solana');
    check(toFeeChain(undefined) === "solana", "and an absent chain still defaults to solana");
  }

  // ── 4. A cross-chain tier must never be reachable as a SOLANA tier ──
  // The whole point of adding one is that it stays on its own side of the
  // routing seam. If resolveFeeTier can ever return it, a Solana trade would be
  // priced with cross-chain economics.
  //
  // `bonding_evm` is deliberately EXEMPT and deliberately reachable: it is a
  // Robinhood BONDING tier, so it shares stage "bonding" and resolveFeeTier
  // returns it whenever the input names that chain. Its safety property is a
  // different one, checked immediately below — it must never be returned for a
  // Solana input. Widening the stage test to let it pass would have disarmed
  // this check for cross_chain too, which is the one it was written for.
  console.log("");
  const solanaTierIds = ["bonding", "dex_standard", "dex_large", "bonding_evm", "dex_evm"];
  const extra = Object.keys(FEE_TIERS).filter((k) => !solanaTierIds.includes(k));
  if (extra.length === 0) {
    console.log("  --    no non-Solana tiers defined yet");
  } else {
    for (const id of extra) {
      const t = FEE_TIERS[id as keyof typeof FEE_TIERS];
      check(
        (t.stage as string) !== "bonding" && (t.stage as string) !== "dex",
        `${id}: stage "${t.stage}" is not a Solana stage`
      );
    }
    // ⚠️ THE STAGE STRING IS NOT REACHABILITY. The check above says the tier is
    // LABELLED non-Solana; it says nothing about what resolveFeeTier actually
    // returns. Pointing the dex_large branch at FEE_TIERS.cross_chain kept
    // sections 1-4 green while every large Solana market was quoted the
    // cross-chain schedule. Ask the resolver.
    // ⚠️ AND THE SECOND ARGUMENT. resolveFeeTier takes `onChainLargeCap` as a
    // second positional parameter — fees.ts calls it authoritative over market
    // cap — and this sweep only ever passed the object, i.e. `undefined`. Half
    // the resolver's input space went unexplored, so "cross_chain is NEVER
    // returned" was a claim about one column of a two-column domain:
    // `return onChainLargeCap ? FEE_TIERS.cross_chain : …` passed it.
    // ⚠️ AND THE INPUT THE REAL CALLERS ACTUALLY PASS. This varied chain,
    // graduated, market cap, platform flag and the on-chain tier flag — and
    // never `bucket`, the only lifecycle field DexScreener and TerminalTokenRow
    // pass (neither passes `graduated` at all). "NEVER for a platform launch"
    // was therefore a claim about inputs no production caller sends:
    // `if (token.bucket === "new") return FEE_TIERS.nonplatform_solana;` at the
    // top of resolveFeeTier quoted every new Sigma coin 0.70% with the creator
    // at 0 bps, every check green. `graduated` now includes ABSENT for the same
    // reason, and the platform sweep below takes the on-chain flag this one
    // already did — the second sweep had the first one's gap as well.
    const BUCKETS = [undefined, null, "new", "mid", "graduated"] as const;
    const REACHABLE = new Set<string>();
    for (const chain of ["solana", "robinhood"] as const) {
      for (const graduated of [undefined, false, true] as const) {
        for (const mc of [0, 1_000_000, 20_000_000, 200_000_000]) {
          for (const isPlatformLaunch of [true, false]) {
            for (const onChainLargeCap of [undefined, null, true, false] as const) {
              for (const bucket of BUCKETS) {
                REACHABLE.add(
                  resolveFeeTier(
                    { chain, graduated, bucket, marketCapUsd: mc, isPlatformLaunch },
                    onChainLargeCap
                  ).id
                );
              }
            }
          }
        }
      }
    }
    // ⚠️ AND THE RULE IS PER TIER, NOT "everything not on the Solana list".
    // My first version demanded that EVERY extra tier be unreachable, and the
    // sweep correctly failed on nonplatform_solana / nonplatform_evm — which
    // ARE resolveFeeTier's job, since routing someone else's pair is exactly
    // what they exist for. The tier that must never be reachable is
    // cross_chain: it is the BRIDGE schedule, priced by
    // computeCrossChainFeeMicroUsd, and a trade quoted from it would be
    // charging bridge economics for a swap.
    check(
      !REACHABLE.has("cross_chain"),
      "cross_chain is NEVER returned by resolveFeeTier — it is the bridge's own schedule"
    );
    // The non-platform tiers are reachable, and ONLY for a non-platform input.
    const platformOnly = new Set<string>();
    for (const chain of ["solana", "robinhood"] as const) {
      for (const graduated of [undefined, false, true] as const) {
        for (const mc of [0, 1_000_000, 20_000_000, 200_000_000]) {
          for (const bucket of BUCKETS) {
            for (const onChainLargeCap of [undefined, null, true, false] as const) {
              platformOnly.add(
                resolveFeeTier(
                  { chain, graduated, bucket, marketCapUsd: mc, isPlatformLaunch: true },
                  onChainLargeCap
                ).id
              );
            }
          }
        }
      }
    }
    for (const id of ["nonplatform_solana", "nonplatform_evm"]) {
      check(
        REACHABLE.has(id),
        `${id} IS reachable — routing an external pair is what it exists for`
      );
      check(
        !platformOnly.has(id),
        `  and NEVER for a platform launch, whatever the chain, cap, bucket or pool flag`
      );
    }
    // Non-vacuity: the sweep must reach the tiers it is supposed to.
    for (const id of ["bonding", "dex_standard", "dex_large", "bonding_evm", "dex_evm"]) {
      check(REACHABLE.has(id), `  and the sweep DOES reach ${id}, so the rule is not vacuous`);
    }
  }

  // ── 3b. The EVM POOL's split, read from the CONTRACT ──
  // ⚠️ THIS FILE NEVER OPENED contracts/evm/SigmaPool.sol. Section 3 reads the
  // two RUST constants files and nothing else, so dex_evm — the schedule every
  // post-graduation Robinhood swap is quoted at — was anchored to a literal in
  // this gate and to nothing on chain. Moving 20 bps from the creator leg to
  // the house (35→15, 65→85) still sums to 125, so the contract's own
  // constructor guard passes, harness-fee-split passes, and this gate passed —
  // while every creator on Robinhood lost more than half their AMM fee.
  console.log("");
  {
    const POOL_SOL = join(ROOT, "contracts/evm/SigmaPool.sol");
    const onChain = {
      total: solConst(POOL_SOL, "SWAP_FEE_BPS"),
      creator: solConst(POOL_SOL, "CREATOR_FEE_BPS"),
      lp: solConst(POOL_SOL, "LP_FEE_BPS"),
      house: solConst(POOL_SOL, "HOUSE_FEE_BPS"),
    };
    for (const [k, v] of Object.entries(onChain)) {
      check(v !== null, `SigmaPool.sol declares ${k} in a form this gate can read`);
      void v;
    }
    const t = FEE_TIERS.dex_evm;
    check(onChain.total === t.totalBps, `dex_evm total ${t.totalBps} == SigmaPool SWAP_FEE_BPS ${onChain.total}`);
    // ⚠️ CREATOR_FEE_BPS IS THE GROSS 70 NOW (fee-split pivot, 2026-10-11).
    // The pool used to state the creator NET of a fixed slice (60, "70 less
    // the 10 it funds") with REFERRAL_FEE_BPS beside it, and this paired the
    // two constants against the mirror's gross. The pivot retired the fixed
    // slice — `_routeFee` divides the 70 by the launch's split (§4c) — so the
    // declared constant IS the gross and the pairing is direct.
    check(
      onChain.creator === t.split.creator,
      `  creator ${t.split.creator} == CREATOR_FEE_BPS ${onChain.creator} — the GROSS cut, the split's denominator`
    );
    check(
      (onChain.total ?? -1) - (onChain.house ?? -1) - (onChain.lp ?? -1) === t.split.creator,
      `  and == SWAP_FEE_BPS − HOUSE_FEE_BPS − LP_FEE_BPS (${onChain.total} − ${onChain.house} − ${onChain.lp}) — what the fee leaves after Sigma and LP`
    );
    check(onChain.lp === t.split.lp, `  lp ${t.split.lp} == LP_FEE_BPS ${onChain.lp}`);
    check(
      onChain.house === t.split.house,
      // "net of the referral carve-out" said the opposite of the contract's own
      // comment ("Sigma's leg, whole"). Nothing is carved out of house.
      `  house ${t.split.house} == HOUSE_FEE_BPS ${onChain.house} (whole — every share comes out of the CREATOR leg)`
    );
    // ⚠️ INVERTED TWICE, like its sibling in 2b: no fixed slice, then one, then
    // none again. SigmaPool declares no REFERRAL_FEE_BPS; the team share is a
    // per-launch ratio read from the launchpad's split record, and the three
    // legs sum to the total in the constructor.
    check(
      solConst(POOL_SOL, "REFERRAL_FEE_BPS") === null &&
        /CREATOR_FEE_BPS \+ LP_FEE_BPS \+ HOUSE_FEE_BPS != SWAP_FEE_BPS/.test(stripComments(readFileSync(POOL_SOL, "utf8"), ".sol")),
      `  and the pool declares no REFERRAL_FEE_BPS — the team share is a ratio of the 70 — and sums THREE legs (the mirror agrees: referral ${t.split.referral})`
    );
    check(
      t.split.referral === 0 && t.referralInsideCreator !== true,
      "  and dex_evm's mirror row carries no fixed slice either — a real 0, no carve-out flag"
    );
    check(
      (onChain.creator ?? -1) + (onChain.lp ?? -1) + (onChain.house ?? -1) === (onChain.total ?? -2),
      "  and the contract's own three legs sum to its total"
    );
  }

  // ── 3c. The e2e initialises the config at the PROGRAM's fee ──
  // It used a literal 100 while constants.rs declares 130, and buy()/sell() now
  // `require!(trade_fee_bps == TRADE_FEE_BPS)` — so the end-to-end harness
  // could not complete a single trade on a fresh cluster. A literal in a script
  // is still a literal; this is what stops the two drifting again.
  {
    const e2e = stripComments(readFileSync(join(ROOT, "scripts/launchpad-e2e.ts"), "utf8"));
    const declared = e2e.match(/const TRADE_FEE_BPS = (\d+);/)?.[1];
    const onChain = rustConst(LAUNCHPAD_RS, "TRADE_FEE_BPS");
    check(!!declared, "the e2e names a trade fee");
    check(
      Number(declared) === onChain,
      `and it MATCHES the program (${declared} == ${onChain})`
    );
    check(
      /initializeConfig\(payer\.publicKey, payer\.publicKey, TRADE_FEE_BPS, 0\)/.test(e2e),
      "and the LAUNCHPAD config is passed it, not a literal"
    );
    // ⚠️ BOTH CONFIGS. This section's header says "the e2e initialises the
    // config at the PROGRAM's fee" and it inspected only the launchpad's call.
    // The DEX's, four lines below in the same file, still passed a bare literal
    // 100 — while sigma-dex DEFAULT_FEE_BPS is 130 and pools inherit it verbatim
    // (`p.fee_bps = cfg.default_fee_bps`, sigma-dex/lib.rs:83). Every DEX
    // assertion in that run was measured against a pool charging 1.00% using
    // numbers computed at the standard rate. The identical defect this section
    // already fixed for the launchpad, left standing for its sibling — and this
    // pin is what caught the e2e's own literal when that rate moved to 130.
    const dexDefault = rustConst(DEX_RS, "DEFAULT_FEE_BPS");
    const dexDeclared = /const DEX_DEFAULT_FEE_BPS = (\d+);/.exec(e2e)?.[1];
    check(!!dexDeclared, "the e2e names a DEX default fee");
    check(
      Number(dexDeclared) === dexDefault,
      `and it MATCHES sigma-dex (${dexDeclared} == ${dexDefault})`
    );
    check(
      /initializeConfig\(payer\.publicKey, treasury\.publicKey, DEX_DEFAULT_FEE_BPS\)/.test(e2e),
      "and the DEX config is passed it, not a literal"
    );
    // ⚠️ THE FEE POSITION, NOT ANY NUMBER IN THE CALL. My first version was
    // `/initializeConfig\([^)]*,\s*\d+\s*\)/`, which matched the launchpad's
    // trailing `, 0)` — a DIFFERENT parameter — and failed on correct source.
    check(
      !/initializeConfig\([^,]+,[^,]+,\s*\d/.test(e2e),
      "and neither call passes a bare numeric literal in the FEE position"
    );
  }

  // ── 4b. bonding_evm must be reachable ONLY for a Robinhood input ──
  // The chain-aware seam is only worth having if it cannot leak. A Solana
  // bonding trade priced at the EVM split would pay the creator 0.70% out of a
  // 1.30% fee the Solana program splits 50/20/60 — the legs would not sum to
  // what the chain actually charges.
  console.log("");
  check(
    resolveFeeTier({ graduated: false }).id === "bonding",
    "resolveFeeTier: no chain given -> Solana bonding tier"
  );
  check(
    resolveFeeTier({ graduated: false, chain: "solana" }).id === "bonding",
    'resolveFeeTier: chain "solana" -> Solana bonding tier'
  );
  check(
    resolveFeeTier({ graduated: false, chain: "robinhood" }).id === "bonding_evm",
    'resolveFeeTier: chain "robinhood" -> bonding_evm'
  );
  check(
    resolveFeeTier({ graduated: true, chain: "robinhood" }).id === "dex_evm",
    "resolveFeeTier: graduated + robinhood -> dex_evm"
  );
  check(
    resolveFeeTier({ graduated: true, chain: "solana", marketCapUsd: 1_000_000 }).id === "dex_standard",
    "resolveFeeTier: graduated + solana stays on the Solana DEX tiers"
  );
  check(
    // A $15M Robinhood token must NOT silently pick up Solana's large-cap
    // cliff: the EVM pool has no large_cap flag and would still charge 1.25%.
    resolveFeeTier({ graduated: true, chain: "robinhood", marketCapUsd: 50_000_000 }).id === "dex_evm",
    "resolveFeeTier: a $50M robinhood token still gets dex_evm, not the Solana cliff"
  );
  // Updated deliberately 2026-10-13 (founder): the Robinhood creator label was
  // 0.60% — the leg NET of a referral carved out of that same leg. The leg is
  // 0.70%. Since the fee-split pivot both labels read the tier row directly —
  // creatorFeeLabelFor is `split.creator`, platformFeeLabelFor is
  // `split.house`, no fold on either chain: the Robinhood row is the gross 70
  // with referral 0 (the partner is paid a per-launch ratio of the leg, never
  // a fixed slice), so the three disclosed legs sum to 1.30% on both chains:
  // Solana 0.50/0.20/0.60, Robinhood 0.70/0.20/0.40. §3d anchors both numbers
  // to their chains; §4b's prose already called the EVM split "creator 0.70%".
  check(
    creatorFeeLabelFor("robinhood") === "0.70%" && creatorFeeLabelFor("solana") === "0.50%",
    `creatorFeeLabelFor: solana ${creatorFeeLabelFor("solana")} / robinhood ${creatorFeeLabelFor("robinhood")}`
  );
  check(
    platformFeeLabelFor("robinhood") === "0.40%" && platformFeeLabelFor("solana") === "0.60%",
    `platformFeeLabelFor: solana ${platformFeeLabelFor("solana")} / robinhood ${platformFeeLabelFor("robinhood")}`
  );

  // ── 4c. THE FEE SPLIT — THE CREATOR LEG, DIVIDED AT CREATION, ON EVERY VENUE ──
  // History, because every version of this section was a different promise:
  // it first pinned that NOTHING implemented a trader rebate; then (2026-10-10/
  // 11) that the rebate kind was real and lived in exactly eleven files; then
  // the founder scrapped that kind the same day (docs/fee-split-pivot-2026-10-11.md
  // — "redundant: Pump.fun already shipped it") and replaced the whole idea of
  // ONE destination for the creator leg with a per-launch DIVISION of it: team
  // wallet / dev / holders, three whole-bps sliders summing to the chain's leg
  // (50 Solana, 70 EVM), locked at creation, applied on every venue as a RATIO
  // of that venue's creator leg. What this section pins now is THAT shape —
  // the retired kind is gone from every program, contract and client file; the
  // two Solana programs and the two EVM contracts divide the leg by the same
  // floor-floor-remainder arithmetic from the same locked record; fees.ts
  // executes the same arithmetic on every tier; the write path validates the
  // sum; the badge vocabulary is `split | bigRed`. Nothing below is deleted
  // when the truth moves; it is inverted, and this paragraph says why.
  console.log("\n── 4c. The fee split: the creator leg divided team / dev / holders, by ratio, on every venue ──");
  {
    const walkFiles = (dir: string, ext: RegExp, skipDir: (name: string) => boolean = () => false): string[] => {
      const out: string[] = [];
      for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name === "target" || e.name === "node_modules" || e.name === ".next" || skipDir(e.name)) continue;
          out.push(...walkFiles(rel, ext, skipDir));
        } else if (ext.test(e.name)) out.push(rel);
      }
      return out;
    };
    // ── The retired kind is GONE — every program, contract and client file ──
    // Not a style rule: the kind was built on four venues this week and never
    // deployed, and the pivot's F1 is that it leaves "program, contracts,
    // client, copy, gates, tests, docs". A surviving `cashback` symbol is a
    // half-removed feature a trader can still be promised. Two files are
    // exempt by name because they are HISTORY, not code: the closeout
    // records under docs/closeout (not walked) and the audit findings log.
    const rustFiles = walkFiles("programs", /\.rs$/);
    const solFiles = walkFiles("contracts/evm", /\.sol$/);
    const srcFiles = walkFiles("src", /\.(ts|tsx|mjs)$/).filter((f) => f !== "src/app/audit/findings.ts");
    const crates = readdirSync(join(ROOT, "programs"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== "target" && e.name !== "node_modules")
      .map((e) => e.name);
    const emptyCrates = crates.filter((c) => !rustFiles.some((f) => f.startsWith(`programs/${c}/`)));
    check(
      crates.length > 0 && emptyCrates.length === 0 && solFiles.length > 0 && srcFiles.length > 100,
      `the scan reads every program, contract and client source (${crates.length} crate(s), ${rustFiles.length} .rs + ${solFiles.length} .sol + ${srcFiles.length} src files)`,
      emptyCrates.length ? `crates contributing no files: ${emptyCrates.join(", ")}` : undefined
    );
    const stillSaying = [...rustFiles, ...solFiles, ...srcFiles].filter((f) =>
      /cashback/i.test(readFileSync(join(ROOT, f), "utf8"))
    );
    check(
      stillSaying.length === 0,
      "no file under programs/, contracts/evm/ or src/ says \"cashback\" any more (comments included — the kind left with its name; docs/closeout and src/app/audit/findings.ts are history and exempt)",
      `still saying it: ${stillSaying.join(", ")}`
    );

    // ── 4d. BAGWORK HAS NO CREATION SURFACE UNTIL ITS SPLIT LANDS ──
    // `create_launch_bagwork` takes no split and writes no LaunchSplit (audit
    // 2026-10-17 high #4), so a sigma_bagwork-hooked mint would trade through
    // the LEGACY branch with the whole creator leg routed the old way — the
    // one shape §4c exists to forbid. Founder, 2026-10-17: "Bagwork split
    // waits for the program append — no surface offers it until then." This
    // pins the rule where it would be broken first: the Solana pipeline, the
    // EVM hook and both write routes name no bagwork field, the composer only
    // LISTS it, and the console's chip stays unbuilt. A surface that starts
    // offering it fails here by design and must land WITH the program append.
    //
    // RE-PINNED 2026-10-17, BY DESIGN (docs/pre-launch-marketing-2026-10-17.md
    // §3.1, §3.10 item 3). The founder's directive makes step 1 of the
    // composer "picking exactly one contract — Big Red, Gold Standard, or
    // Bagwork", so the composer now SHOWS Bagwork as a third option that can
    // never be selected. That is listing, not offering, and the pin moves to
    // exactly that shape rather than being loosened: the composer may say the
    // word in ONE place only — its non-selectable CONTRACT_OPTIONS entry
    // (`selectable: false`, "Coming soon — its fee split isn't live yet.") —
    // and nowhere else, comments included; and `ContractPick`, the type every
    // state, payload and wire field of the pick is built from, has no member
    // for it. The other four surfaces keep the bare ban unchanged.
    //
    // RE-PINNED 2026-11-06, BY DESIGN (docs/zero-capital-launch-2026-11-06.md
    // §5.4 / §8.1): Zero Capital is a THIRD SELECTABLE card ("Zero Capital"),
    // so ContractPick grows to "bigred" | "gold" | "zerocap" — three pickable
    // plus the one listed. Bagwork's shape does not move: still exactly ONE
    // non-selectable entry, still named nowhere else, still no type member.
    const COMPOSER = "src/components/launchpad/LaunchCreateInline.tsx";
    const NO_BAGWORK_SURFACE = [
      "src/lib/solana/launchPipeline.ts",
      "src/lib/evm/useEvmLaunch.ts",
      "src/app/api/launchpad/metadata/route.ts",
      "src/app/api/launchpad/evm/record/route.ts",
    ];
    // A file that moved is a failure of THIS pin, not a crash of the whole gate.
    const missingSurface = [COMPOSER, ...NO_BAGWORK_SURFACE].filter((f) => !existsSync(join(ROOT, f)));
    check(
      missingSurface.length === 0,
      "§4d every pinned creation surface exists at its path",
      missingSurface.length ? `moved or renamed: ${missingSurface.join(", ")}` : undefined
    );
    const offering = NO_BAGWORK_SURFACE.filter(
      (f) => existsSync(join(ROOT, f)) && /bagwork/i.test(readFileSync(join(ROOT, f), "utf8"))
    );
    check(
      offering.length === 0,
      "§4d no builder or write route offers Bagwork (create_launch_bagwork writes no LaunchSplit yet — founder 2026-10-17)",
      offering.length ? `offering it: ${offering.join(", ")}` : undefined
    );
    {
      const composerSrc = existsSync(join(ROOT, COMPOSER)) ? readFileSync(join(ROOT, COMPOSER), "utf8") : "";
      // The ONE entry, whole: its key, its name, its line and `selectable:
      // false`. Raw source (not comment-stripped) on purpose — the remainder
      // check below must see comments too.
      const BAGWORK_ENTRY =
        /\{\s*key: "bagwork",\s*name: "Bagwork",\s*line: "Coming soon — its fee split isn't live yet\.",\s*selectable: false,?\s*\}/g;
      const entries = composerSrc.match(BAGWORK_ENTRY) ?? [];
      check(
        entries.length === 1,
        "§4d the composer lists Bagwork from exactly ONE CONTRACT_OPTIONS entry, and that entry carries `selectable: false` (\"Coming soon — its fee split isn't live yet.\")",
        `found ${entries.length} such entr${entries.length === 1 ? "y" : "ies"}`
      );
      const rest = composerSrc.replace(BAGWORK_ENTRY, "");
      const strays = rest
        .split("\n")
        .map((ln, i) => ({ ln, i }))
        .filter(({ ln }) => /bagwork/i.test(ln));
      check(
        strays.length === 0,
        "§4d and the composer names it NOWHERE else — no state, payload, wire field, branch or comment",
        strays.map((x) => `L${x.i + 1}: ${x.ln.trim().slice(0, 100)}`).join("\n        ")
      );
      const pickType = stripComments(composerSrc, ".tsx").match(/type ContractPick = ([^;]+);/);
      check(
        pickType !== null && pickType[1].replace(/\s+/g, " ").trim() === '"bigred" | "gold" | "zerocap"',
        "§4d ContractPick is exactly \"bigred\" | \"gold\" | \"zerocap\" (Zero Capital appended 2026-11-06) — the pick's type has no member for Bagwork, so no state or payload can carry it",
        pickType ? `ContractPick = ${pickType[1].trim()}` : "type ContractPick not found in the composer"
      );
    }
    // RE-PINNED 2026-11-07, BY DESIGN (founder: "remove every coming-soon
    // badge from those four doors so all are selectable"). The /create
    // console's Bagwork door OPENS now — its `built: false` flag and the
    // "Coming" badge are gone — but the console signs its Solana launches
    // through runFairLaunchPipeline, whose `contractPick` is the pipeline's
    // LaunchContractPick (no Bagwork member), so the console must refuse a
    // picked Bagwork at the submit row with ONE named sentence and never hand
    // it to the pipeline. The pin moves to exactly that shape: the door
    // exists, the refusal sentence exists, and `submitState` routes the pick
    // to it. The four NO_BAGWORK_SURFACE files and the composer's shape above
    // are unchanged.
    const consoleSrc = readFileSync(join(ROOT, "src/components/create/CreateConsole.tsx"), "utf8");
    check(
      /id: "bagwork",\s*name: "Bagwork",\s*line: "[^"]*",\s*\}/.test(consoleSrc),
      "§4d the /create console lists a Bagwork door (no `built` flag, no badge — founder 2026-11-07)",
      "the console's CONTRACTS entry for bagwork is missing or has grown fields"
    );
    check(
      /const BAGWORK_NOT_WIRED =\s*"Bagwork's create path isn't wired yet — its fee split isn't on chain, so nothing can sign a Bagwork launch today\. Pick another contract\.";/.test(consoleSrc) &&
        /contract === "bagwork"\s*\?\s*\{ enabled: false, reason: BAGWORK_NOT_WIRED \}/.test(consoleSrc) &&
        /if \(!solanaCoin \|\| contract === null \|\| contract === "bagwork"\) return;/.test(consoleSrc),
      "§4d the console refuses a picked Bagwork at the submit row (BAGWORK_NOT_WIRED) and submitCoin returns before the pipeline sees it",
      "the console's Bagwork refusal (BAGWORK_NOT_WIRED in submitState and the submitCoin guard) is missing or reworded"
    );

    // ── Solana launchpad: the record, the ratio, the team wallet, the four sites ──
    // The split is a sibling PDA read from the REMAINING accounts (the Market
    // layout is frozen and the trade wire is deployed), divided by `split_cuts`
    // — team and holders floored as `leg × share / LEG_BPS`, the dev the
    // remainder — and a market with a team share REFUSES a trade that hides
    // the team wallet (O2). All four trade handlers read it the same way.
    const lpLib = stripComments(readFileSync(join(ROOT, "programs/sigma-launchpad/src/lib.rs"), "utf8"), ".rs");
    const lpConsts = stripComments(readFileSync(LAUNCHPAD_RS, "utf8"), ".rs");
    check(
      /fn find_launch_split\(market_mint: &Pubkey, remaining: &\[AccountInfo\]\) -> Result<Option<LaunchSplit>>/.test(lpLib),
      "the launchpad finds the split BY CONTENT in the remaining accounts (fn find_launch_split → Option<LaunchSplit>) — no named slot moved on the deployed trade wire"
    );
    check(
      /fn split_cuts\(creator_slice: u64, s: &LaunchSplit\) -> Result<SplitCuts>/.test(lpLib) &&
        /mul_div\(creator_slice, s\.team_bps as u64, LEG_BPS as u64\)/.test(lpLib) &&
        /mul_div\(creator_slice, s\.holders_bps as u64, LEG_BPS as u64\)/.test(lpLib) &&
        /let dev = creator_slice\s*\.checked_sub\(team\)\s*\.and_then\(\|v\| v\.checked_sub\(holders\)\)/.test(lpLib),
      "and divides the RESOLVED creator slice by RATIO (fn split_cuts): team and holders are `slice × share / LEG_BPS`, floored; the dev is the remainder — dust to the dev, never to Sigma"
    );
    check(
      /fn find_team_destination</.test(lpLib) &&
        /dest\.ok_or\(LaunchpadError::TeamWalletMissing\)/.test(lpLib) &&
        /require!\(dest\.is_writable, LaunchpadError::TeamWalletMissing\)/.test(lpLib),
      "and a market with a team share REFUSES a trade without the team wallet's writable account (fn find_team_destination → TeamWalletMissing) — the locked split cannot be routed around"
    );
    const splitSites = lpLib.match(/let split = find_launch_split\(&ctx\.accounts\.market\.mint, ctx\.remaining_accounts\)\?;/g) ?? [];
    check(
      splitSites.length === 4,
      `and all four trade handlers read it the same way (${splitSites.length}/4 \`let split = find_launch_split(…)\` — buy, sell, buy_v2, sell_v2)`
    );
    check(
      /let sum = \(team_bps as u32\) \+ \(dev_bps as u32\) \+ \(holders_bps as u32\);\s*require!\(sum == LEG_BPS as u32, LaunchpadError::SplitSumMismatch\);/.test(lpLib),
      "create_launch_split refuses a split that does not sum to the leg (SplitSumMismatch) — whole bps, on chain, before a mint is consumed"
    );
    check(
      /pub const LEG_BPS: u16 = CREATOR_FEE_BPS;/.test(lpConsts) && rustConst(LAUNCHPAD_RS, "CREATOR_FEE_BPS") === 50,
      `LEG_BPS — the denominator every share is a ratio OF — is the launchpad's own CREATOR_FEE_BPS (${rustConst(LAUNCHPAD_RS, "CREATOR_FEE_BPS")}), not a second number`
    );
    check(
      /pub const NO_GOLD_HOUR: u8 = 255;/.test(lpConsts) &&
        /require!\(hour_utc == NO_GOLD_HOUR, LaunchpadError::SplitHourInvalid\)/.test(lpLib),
      "and a launch with holders 0 has NO hour: hour_utc must be 255 (NO_GOLD_HOUR) — the Golden Hour waives the holders share only (O4)"
    );
    check(
      !/(?:TEAM|DEV|HOLDERS)_(?:FEE_)?BPS\s*:\s*u16/.test(lpConsts),
      "and the launchpad adds NO rate of its own for any share — the three figures live in the LaunchSplit record, never in a constant"
    );
    // The error roster, read off the enum in order: the ten split codes follow
    // the deployed tail (BagworkAccumulatorShort, 6061) exactly as §6.5 lists
    // them, the marketing bolt-on's eighteen after, then 6090. verify-deployed-
    // idl-parity §B proves the ORDINALS against the chain; this pins the NAMES.
    const variantsOf = (src: string): string[] =>
      stripComments(src, ".rs")
        .split("\n")
        .map((l) => /^\s*([A-Z][A-Za-z0-9]*),\s*$/.exec(l)?.[1])
        .filter((v): v is string => !!v);
    const lpErrors = variantsOf(readFileSync(join(ROOT, "programs/sigma-launchpad/src/errors.rs"), "utf8"));
    const SPLIT_ERRORS = [
      "SplitSumMismatch", "SplitTeamWalletRequired", "SplitHourInvalid", "TeamWalletMissing",
      "SplitHoldersOnQuoteMarket", "BigRedNothingToRedirect", "SplitMintNotFresh", "SplitMintExtensions",
      "SplitPresaleFixedUnsupported", "SplitConfigMismatch",
    ];
    const MARKETING_ERRORS = [
      "MarketingWindowOutOfRange", "MarketingSnapshotClosed", "MarketingInvalidSnapshot", "MarketingNoSnapshot",
      "MarketingThresholdNotMet", "MarketingClaimsClosed", "MarketingInvalidProof", "MarketingInvalidPoints",
      "MarketingNothingToClaim", "MarketingInsolvent", "MarketingAlreadySettled", "MarketingSettleNotYetAllowed",
      "MarketingNotAClaimant", "MarketingNothingDue", "MarketingFounderCannotClaim", "MarketingSnapshotNotMonotonic",
      "MarketingUnauthorized", "MarketingAllocationMissing",
    ];
    // After the roster: 6090 retires create_launch_marketing, 6091 retires
    // create_launch_gold (a holders-only launch is a 0 / 0 / 50 split — every
    // Gold-hooked mint is a split launch), 6092 refuses a hooked mint that
    // trades without its split (omission is REFUSED, never routed — the only
    // omission that still folds is the legacy plain-mint referral).
    const RETIREMENTS = ["MarketingRetiredUseSplit", "GoldRetiredUseSplit", "SplitMissing"];
    // 6093–6102 — pre-launch marketing's three modes (founder, 2026-10-17;
    // docs/pre-launch-marketing-2026-10-17.md §3.3), appended after
    // SplitMissing in the design's order. MOVED BY DESIGN on 2026-10-17: the
    // roster below was exact at 6092 and these nine are a deliberate append
    // (verify-deployed-idl-parity §B proves the ordinals follow the deployed
    // tail), not a renumbering. MOVED BY DESIGN again the same day: 6102
    // MarketingCuratedClaimsMoved, publish_curated_snapshot's compare-and-swap
    // on total_claimed (the review's fix wave; the instruction is undeployed,
    // so its wire could still take the argument) — one more append.
    const PRE_LAUNCH_ERRORS = [
      "MarketingModeInvalid", "MarketingGateCurated", "MarketingNotWhitelisted", "MarketingMemberRemoved",
      "MarketingClaimUseV2", "MarketingGateStale", "MarketingWhitelistEmpty", "MarketingCuratedFounderPublish",
      "MarketingNotCurated", "MarketingCuratedClaimsMoved",
    ];
    // 6103–6114 — the 2026-11-01 review's fix wave (fee vaults, PresaleFixed
    // deadline + refund, sellout graduation, quote-mint authorities, dust-sell,
    // migration fee, zero floor). Another deliberate append after 6102.
    const REVIEW_2026_11_01_ERRORS = [
      "FeeVaultMissing", "FeeVaultEmpty", "PresaleDurationInvalid", "PresaleDeadlinePassed",
      "PresaleNotRefundable", "ContributionNotClosable", "CurveNotSoldOut", "QuoteMintHasAuthority",
      "SellWorthNothing", "FeeVaultTopUpExceedsProceeds", "MigrationFeeExceedsLiquidity", "MinTokensOutZero",
    ];
    // 6115 — Zero Capital's one (founder, 2026-11-06; docs/zero-capital-launch-
    // 2026-11-06.md §8.1): ZeroCapAccountsMissing, raised by create_launch_zerocap
    // when the sigma_zerocap config account has no data (initialize_config never
    // ran on that cluster). MOVED BY DESIGN on 2026-11-06 — one more append after
    // MinTokensOutZero (6114), never a renumbering; §B of
    // verify-deployed-idl-parity proves the deployed tail still leads.
    const ZEROCAP_ERRORS = ["ZeroCapAccountsMissing"];
    // 6116 — audit #20 (2026-11-12): AdminKeyIsDefault, the refusal of the
    // all-zero pubkey by initialize_config / update_config (platform_treasury)
    // and set_marketing_authority. MOVED BY DESIGN — one more append after
    // ZeroCapAccountsMissing (6115), never a renumbering.
    const AUDIT_2026_11_12_ERRORS = ["AdminKeyIsDefault"];
    const tailAt = lpErrors.indexOf("BagworkAccumulatorShort");
    const lpTail = tailAt < 0 ? [] : lpErrors.slice(tailAt + 1);
    check(
      tailAt === 61 &&
        JSON.stringify(lpTail) === JSON.stringify([...SPLIT_ERRORS, ...MARKETING_ERRORS, ...RETIREMENTS, ...PRE_LAUNCH_ERRORS, ...REVIEW_2026_11_01_ERRORS, ...ZEROCAP_ERRORS, ...AUDIT_2026_11_12_ERRORS]),
      `the launchpad's error roster after the deployed tail is the split's ten (6062–6071), the marketing bolt-on's eighteen (6072–6089), MarketingRetiredUseSplit 6090 · GoldRetiredUseSplit 6091 · SplitMissing 6092, then pre-launch marketing's ten (MarketingModeInvalid 6093 … MarketingNotCurated 6101, MarketingCuratedClaimsMoved 6102), then the 2026-11-01 review's twelve (FeeVaultMissing 6103 … MinTokensOutZero 6114), then Zero Capital's one (ZeroCapAccountsMissing 6115), then audit #20's one (AdminKeyIsDefault 6116) — in §6.5's, the 2026-10-17, the 2026-11-01 review's, the 2026-11-06 design's and the 2026-11-12 audit's order (tail at ordinal ${tailAt}, ${lpTail.length} appended)`,
      `appended: ${lpTail.join(", ")}`
    );
    // ── The launchpad's INSTRUCTION roster, exact (as verify-gold pins gold's) ──
    // Anchor 0.31.1 turns EVERY fn inside `#[program] mod sigma_launchpad`
    // into an instruction (or the fallback), whatever its visibility — so a
    // helper written inside the mod is a public door no review asked for, and
    // §B of verify-deployed-idl-parity accepts it silently as an "append". The
    // shared create body (create_launch_split_impl) and the shared claim body
    // (marketing::pay_claim) live OUTSIDE the mod for exactly this reason; this
    // pins that nothing else slipped in. Read from the built IDL — run
    // `anchor build` first. Moved deliberately on 2026-10-17 by the five
    // pre-launch appends (create_launch_split_v2, set_marketing_mode,
    // set_marketing_member, claim_marketing_v2, publish_curated_snapshot), and
    // again on 2026-11-06 by Zero Capital's ONE append (create_launch_zerocap —
    // docs/zero-capital-launch-2026-11-06.md §8.1: v2's eleven args, v2's
    // accounts plus the four zerocap slots, sharing the create body through
    // the crate-level SplitCreateParts seam so no second door opened).
    {
      const idlPath = join(ROOT, "target/idl/sigma_launchpad.json");
      const LAUNCHPAD_INSTRUCTIONS = [
        "buy", "buy_v2", "claim_marketing", "claim_marketing_v2", "claim_presale", "claim_reflections",
        "configure_big_red", "create_launch", "create_launch_bagwork", "create_launch_gold", "create_launch_marketing",
        "create_launch_split", "create_launch_split_v2", "create_launch_zerocap", "execute_big_red", "graduate", "init_big_red_state",
        "init_quote_config", "initialize_config", "migrate", "pay_paper_hands_tax", "publish_curated_snapshot",
        "publish_marketing_snapshot", "reclaim_big_red", "sell", "sell_v2", "set_launch_referral",
        "set_marketing_authority", "set_marketing_member", "set_marketing_mode", "settle_marketing",
        "sweep_stalled_lp_reserve", "top_up_big_red", "update_config",
        // Review 2026-11-01: the fee-vault drain and the failed-presale exits.
        "claim_fee_vault", "close_contribution", "refund_presale",
        // t35u: the program-created hooked mint, for the one-transaction
        // create + first buy, which creates the ATA (same body as v1/v2 via create_launch_split_body!).
        "create_launch_split_v3",
      ];
      const lpIdlIx = existsSync(idlPath)
        ? ((JSON.parse(readFileSync(idlPath, "utf8")) as { instructions: { name: string }[] }).instructions ?? []).map((i) => i.name).sort()
        : null;
      check(
        lpIdlIx !== null && JSON.stringify(lpIdlIx) === JSON.stringify([...LAUNCHPAD_INSTRUCTIONS].sort()),
        `the launchpad IDL's instruction roster is exactly the ${LAUNCHPAD_INSTRUCTIONS.length} named — no helper inside the #[program] mod became a door`,
        lpIdlIx === null
          ? "target/idl/sigma_launchpad.json is missing — run `anchor build`"
          : `extra: ${lpIdlIx.filter((n) => !LAUNCHPAD_INSTRUCTIONS.includes(n)).join(", ") || "none"}; missing: ${LAUNCHPAD_INSTRUCTIONS.filter((n) => !lpIdlIx.includes(n)).join(", ") || "none"}`
      );
      // The body took a lifetime on 2026-11-06 (`fn create_launch_split_impl<'info>(`)
      // so v1, v2 and create_launch_zerocap can hand it borrowed account parts
      // (SplitCreateParts) instead of a Context — the regex admits the generic
      // so the pin keeps measuring PLACEMENT (crate-level, before the mod),
      // which is the thing that stops it becoming a door.
      const implAt = lpLib.search(/\nfn create_launch_split_impl(<'info>)?\(/);
      check(
        implAt >= 0 && implAt < lpLib.indexOf("pub mod sigma_launchpad"),
        "the shared create body (fn create_launch_split_impl) is crate-level, declared before `pub mod sigma_launchpad` — not a third create door"
      );
    }
    check(
      /return Err\(LaunchpadError::GoldRetiredUseSplit\.into\(\)\)/.test(lpLib) &&
        /return Err\(LaunchpadError::MarketingRetiredUseSplit\.into\(\)\)/.test(lpLib),
      "create_launch_gold and create_launch_marketing are RETIRED on the wire — their bodies refuse (GoldRetiredUseSplit / MarketingRetiredUseSplit): every new launch is create_launch_split"
    );
    check(
      (lpLib.match(/require!\(split\.is_some\(\) \|\| gold\.is_none\(\), LaunchpadError::SplitMissing\)/g) ?? []).length === 2 &&
        (lpLib.match(/LaunchpadError::SplitMissing/g) ?? []).length >= 4,
      "and a Gold-hooked mint that trades WITHOUT its split is refused on every handler (SplitMissing) — omission is never routed around the locked split"
    );
    const lpEvents = stripComments(readFileSync(join(ROOT, "programs/sigma-launchpad/src/events.rs"), "utf8"), ".rs");
    check(
      /pub struct LaunchSplitSet \{[\s\S]*?pub team_wallet: Pubkey,\s*pub team_bps: u16,\s*pub dev_bps: u16,\s*pub holders_bps: u16,\s*pub hour_utc: u8,/.test(lpEvents) &&
        /pub struct SplitPaid \{[\s\S]*?pub team: u64,\s*pub dev: u64,\s*pub holders: u64,\s*pub waived: u64,/.test(lpEvents),
      "and the launchpad emits LaunchSplitSet { team_wallet, team_bps, dev_bps, holders_bps, hour_utc } at creation and SplitPaid { team, dev, holders, waived } on every split trade — the indexer learns the division from the log"
    );

    // ── Solana DEX: the same record by offset, the same ratio, the gross leg ──
    const dexLib = stripComments(readFileSync(join(ROOT, "programs/sigma-dex/src/lib.rs"), "utf8"), ".rs");
    const dexConst = stripComments(readFileSync(DEX_RS, "utf8"), ".rs");
    check(
      /fn find_launch_split\(mint: &Pubkey, remaining: &\[AccountInfo\]\) -> Result<Option<Split>>/.test(dexLib) &&
        /fn apply_split\(fees: &mut FeeAmounts, sol_leg: u64, tier: &FeeSplit, s: &Split\) -> Result<SplitCuts>/.test(dexLib) &&
        /fn resolve_split_team</.test(dexLib),
      "the DEX finds the launchpad's ['split', mint] in the swap's remaining accounts by offset (fn find_launch_split), re-carves the fee by it (fn apply_split) and pays the team wallet or refuses (fn resolve_split_team)"
    );
    check(
      /let gross = bps_of\(sol_leg, tier\.creator \+ tier\.referral\)\?;\s*let cuts = split_cuts\(gross, s\)\?;\s*fees\.creator = cuts\.dev;\s*fees\.referral = cuts\.team;/.test(dexLib),
      "and the leg it divides is the tier's GROSS creator leg (creator + referral: 50 on the standard tier, 5 on the large tier), with the dev cut in the creator slot and the team cut in the referral slot — the event names the deployed wire already has"
    );
    check(
      /\(gross as u128\) \* \(bps as u128\) \/ \(SPLIT_LEG_BPS as u128\)/.test(dexLib) &&
        /let dev = gross\s*\.checked_sub\(team\)\s*\.and_then\(\|v\| v\.checked_sub\(holders\)\)/.test(dexLib),
      "and divides it by the SAME ratio rule (fn split_cuts): team and holders floored over SPLIT_LEG_BPS, the dev the remainder"
    );
    check(
      /pub const SPLIT_LEG_BPS: u16 = 50;/.test(dexConst) &&
        /STD_CREATOR_FEE_BPS \+ STD_REFERRAL_FEE_BPS == SPLIT_LEG_BPS/.test(dexConst) &&
        rustConst(DEX_RS, "SPLIT_LEG_BPS") === rustConst(LAUNCHPAD_RS, "CREATOR_FEE_BPS"),
      `SPLIT_LEG_BPS (${rustConst(DEX_RS, "SPLIT_LEG_BPS")}) == the launchpad's LEG_BPS, asserted at compile time to equal the standard tier's 40 + 10 — one denominator on both Solana venues`
    );
    check(
      !/(?:TEAM|DEV|HOLDERS)_(?:FEE_)?BPS\s*:\s*u16/.test(dexConst),
      "and the DEX adds NO rate of its own either — SPLIT_LEG_BPS and the read-by-offset layout are its only split constants"
    );
    const dexErrors = variantsOf(readFileSync(join(ROOT, "programs/sigma-dex/src/errors.rs"), "utf8"));
    check(
      JSON.stringify(dexErrors.slice(-9)) === JSON.stringify(["GoldQuotePoolUnsupported", "TeamWalletMissing", "SplitConfigMismatch", "SplitMissing",
        // Review 2026-11-01, appended after SplitMissing.
        "QuoteMintHasAuthority", "FeeVaultMissing", "FeeVaultEmpty", "FeeVaultTopUpExceedsProceeds", "PoolTokenAccountTampered"]),
      `the DEX's error roster ends GoldQuotePoolUnsupported (6025), TeamWalletMissing (6026), SplitConfigMismatch (6027), SplitMissing (6028) — the split codes appended after the deployed tail — then the 2026-11-01 review's five (QuoteMintHasAuthority 6029 … PoolTokenAccountTampered 6033) (${dexErrors.length} variants)`
    );
    check(
      /require!\(gold\.is_none\(\), DexError::SplitMissing\)/.test(dexLib),
      "and the DEX refuses a swap on a Gold-hooked mint that shows no split (SplitMissing) — a hooked mint IS a split launch"
    );
    const dexEvents = stripComments(readFileSync(join(ROOT, "programs/sigma-dex/src/events.rs"), "utf8"), ".rs");
    check(
      /pub struct SplitPaid \{[\s\S]*?pub team: u64,\s*pub dev: u64,\s*pub holders: u64,\s*pub waived: u64,/.test(dexEvents),
      "and the DEX emits SplitPaid { team, dev, holders, waived } beside SwapEvent on every split swap"
    );

    // ── EVM: the same division from the same locked record, 70 gross ──
    // Both contracts are undeployed, so the pivot changed their constants
    // outright: CREATOR_FEE_BPS is the GROSS 70 (the launchpad's encoding), the
    // fixed REFERRAL_FEE_BPS is retired — the team share is a ratio of the 70 —
    // and the legs sum in THREE terms. §2b and §3b pin the figures; this pins
    // the division.
    const curveSol = stripComments(readFileSync(CURVE_SOL, "utf8"), ".sol");
    const feeLibSol = stripComments(readFileSync(FEE_LIB_SOL, "utf8"), ".sol");
    const poolSol = stripComments(readFileSync(join(ROOT, "contracts/evm/SigmaPool.sol"), "utf8"), ".sol");
    check(
      solConst(CURVE_SOL, "CREATOR_FEE_BPS") === 70 && solConst(CURVE_SOL, "REFERRAL_FEE_BPS") === null,
      "SigmaBondingCurve declares the GROSS creator leg (CREATOR_FEE_BPS 70) and NO fixed referral constant — the team share is a per-launch ratio of the 70"
    );
    check(
      /mapping\(address => LaunchSplit\) public splits;/.test(curveSol) &&
        /function createLaunchSplit\(/.test(curveSol) &&
        /SigmaFeeSplit\.checkSplit\(\s*s\.teamWallet, s\.teamBps, s\.devBps, s\.holdersBps, s\.hourUtc, msg\.sender, bigRedBuybackBps\s*\)/.test(curveSol) &&
        /if \(uint256\(teamBps\) \+ devBps \+ holdersBps != CREATOR_FEE_BPS\) revert SplitSumMismatch\(\);/.test(solFn(feeLibSol, "checkSplit")),
      "and records the split per token (splits[token]) from createLaunchSplit, refusing a sum that is not the leg (SplitSumMismatch, in SigmaFeeSplit.checkSplit)"
    );
    check(
      /uint256 creatorLeg = \(fee \* CREATOR_FEE_BPS\) \/ TRADE_FEE_BPS;\s*uint256 lpCut = \(fee \* LP_FEE_BPS\) \/ TRADE_FEE_BPS;\s*uint256 treasuryCut = fee - creatorLeg - lpCut;/.test(solFn(feeLibSol, "legs")) &&
        /uint256 teamCut = shareOfLeg\(creatorLeg, teamBps\);\s*uint256 holdersCut = shareOfLeg\(creatorLeg, holdersBps\);\s*uint256 devCut = creatorLeg - teamCut - holdersCut;/.test(solFn(feeLibSol, "cuts")) &&
        /\(uint256 creatorLeg, uint256 lpCut, uint256 treasuryCut\) = SigmaFeeSplit\.legs\(fee\);/.test(curveSol) &&
        /SigmaFeeSplit\.cuts\(creatorLeg, s\.teamBps, s\.holdersBps\)/.test(curveSol) &&
        /claimable\[s\.teamWallet\] \+= teamCut;/.test(curveSol) &&
        /claimable\[m\.token\] \+= holdersCut;/.test(curveSol) &&
        /claimable\[m\.bigRed == address\(0\) \? m\.creator : m\.bigRed\] \+= devCut;/.test(curveSol) &&
        /m\.protocolFeeReserve \+= treasuryCut;/.test(curveSol),
      "and _routeFee divides the leg by the same floor-floor-remainder rule — team to the locked wallet, holders to the Gold token, the dev to the creator or the Big Red vault (O3) — with Sigma's treasury the remainder of the FEE, untouched by any share"
    );
    check(
      /function shareOfLeg\(uint256 creatorLeg, uint16 share\)[\s\S]{0,200}?\(creatorLeg \* share\) \/ CREATOR_FEE_BPS/.test(feeLibSol),
      "and SigmaFeeSplit.shareOfLeg is `leg × share / CREATOR_FEE_BPS` — the ratio, with the chain's own leg as the denominator"
    );
    // ── The per-token SigmaMarket (one per launch, created by
    // SigmaLaunchFactory): the SAME library division, credited from the
    // market's IMMUTABLE split — no storage record and no argument can reach
    // a destination. The factory publishes the constants as library aliases.
    {
      const marketSol = stripComments(readFileSync(join(ROOT, "contracts/evm/SigmaMarket.sol"), "utf8"), ".sol");
      const factorySol = join(ROOT, "contracts/evm/SigmaLaunchFactory.sol");
      const mRoute = solFn(marketSol, "_routeFee");
      check(
        solConst(factorySol, "TRADE_FEE_BPS") === 130 &&
          solConst(factorySol, "CREATOR_FEE_BPS") === 70 &&
          solConst(factorySol, "LP_FEE_BPS") === 20 &&
          solConst(factorySol, "TREASURY_FEE_BPS") === 40 &&
          solConst(factorySol, "REFERRAL_FEE_BPS") === null &&
          !/REFERRAL_FEE_BPS|referralCut/.test(marketSol),
        "SigmaLaunchFactory publishes 130 = 70 + 20 + 40 from SigmaFeeSplit, and neither it nor SigmaMarket names a referral constant"
      );
      check(
        mRoute.includes("(uint256 creatorLeg, uint256 lpCut, uint256 treasuryCut) = SigmaFeeSplit.legs(fee);") &&
          /SigmaFeeSplit\.cuts\(creatorLeg, _teamBps, _holdersBps\)/.test(mRoute) &&
          !/fee \* (?:CREATOR|LP|TREASURY)_FEE_BPS/.test(mRoute) &&
          /claimable\[_teamWallet\] \+= teamCut;/.test(mRoute) &&
          /claimable\[token\] \+= holdersCut;/.test(mRoute) &&
          /claimable\[bigRed == address\(0\) \? creator : bigRed\] \+= devCut;/.test(mRoute) &&
          /protocolFeeReserve \+= treasuryCut;/.test(mRoute) &&
          !/\btreasuryCut\b\s*[-+*/]?=(?!=)/.test(mRoute.replace("(uint256 creatorLeg, uint256 lpCut, uint256 treasuryCut) = SigmaFeeSplit.legs(fee);", "")),
        "SigmaMarket._routeFee takes its legs from SigmaFeeSplit.legs and divides the leg with SigmaFeeSplit.cuts over its IMMUTABLE split — team to the locked wallet, holders to the token, dev to the creator or Big Red — and never re-cuts Sigma's remainder"
      );
      check(
        /address private immutable _teamWallet;/.test(marketSol) &&
          /uint16 private immutable _teamBps;/.test(marketSol) &&
          /uint16 private immutable _holdersBps;/.test(marketSol) &&
          /SigmaFeeSplit\.checkSplit\(/.test(solFn(marketSol, "constructor") || marketSol.slice(marketSol.indexOf("constructor(Init memory p)"))) &&
          /return SigmaFeeSplit\.holdersCutOf\(fee, _holdersBps\);/.test(marketSol),
        "and its split is IMMUTABLE (locked forever, no setter), checked by SigmaFeeSplit.checkSplit at construction, and its Golden Hour waives the holders cut only"
      );
    }
    check(
      solConst(join(ROOT, "contracts/evm/SigmaPool.sol"), "CREATOR_FEE_BPS") === 70 &&
        solConst(join(ROOT, "contracts/evm/SigmaPool.sol"), "REFERRAL_FEE_BPS") === null &&
        /function _routeFee\(uint256 fee, address teamWallet, uint16 teamBps, uint16 holdersBps\)/.test(poolSol) &&
        /uint256 teamCut = \(creatorLeg \* teamBps\) \/ CREATOR_FEE_BPS;\s*uint256 holdersCut = \(creatorLeg \* holdersBps\) \/ CREATOR_FEE_BPS;\s*uint256 devCut = creatorLeg - teamCut - holdersCut;/.test(poolSol) &&
        /claimable\[goldToken\] \+= holdersCut;/.test(poolSol) &&
        /claimable\[creatorLegRecipient\] \+= devCut;/.test(poolSol),
      "SigmaPool reads the split (team wallet, teamBps, holdersBps) and divides its 70 the same way — team, holders to the Gold token, the dev to the creator-leg recipient; HOUSE_FEE_BPS whole"
    );
    check(
      /function _goldWaived\(uint256 fee, uint16 holdersBps\)[\s\S]{0,600}?return \(\(\(fee \* CREATOR_FEE_BPS\) \/ SWAP_FEE_BPS\) \* holdersBps\) \/ CREATOR_FEE_BPS;/.test(poolSol) &&
        /function _goldWaived\(address token, uint256 fee\)/.test(curveSol),
      "and the Golden Hour waives the HOLDERS cut only on both EVM venues (_goldWaived reads holdersBps) — team and dev are paid in the hour (O4)"
    );

    // ── fees.ts: the mirror executes the same arithmetic on every tier ──
    // Not grepped — EXECUTED, because this is the number every popover
    // prints. For every platform tier: a valid split's three cuts sum to that
    // tier's creator leg exactly; Sigma's leg and the LP leg are identical to
    // the no-split figures; the rows still sum to the total; the dev/creator
    // and team/referral views agree (the DEX event names); the hour waives the
    // holders cut and nothing else. The large tier's 5-bps leg is the case that
    // proves the RATIO: 10/20/20 of 5 is 1/2/2 and 25/25/0 is 2/3/0 — the
    // dust to the dev — never the slider's own figures.
    const SPLITS: Record<"solana" | "robinhood", LaunchSplitBps> = {
      solana: { teamBps: 10, devBps: 20, holdersBps: 20 },
      robinhood: { teamBps: 10, devBps: 40, holdersBps: 20 },
    };
    for (const chain of ["solana", "robinhood"] as const) {
      check(
        creatorLegBpsFor(chain) === bondingTierFor(chain).split.creator &&
          creatorLegBpsFor(chain) === (chain === "solana" ? rustConst(LAUNCHPAD_RS, "CREATOR_FEE_BPS") : solConst(CURVE_SOL, "CREATOR_FEE_BPS")),
        `${chain}: creatorLegBpsFor -> ${creatorLegBpsFor(chain)} == the chain's own creator leg (the denominator the sliders sum to)`
      );
      check(splitSumIsValid(SPLITS[chain], chain), `${chain}: ${JSON.stringify(SPLITS[chain])} sums to the leg — valid`);
      const leg = creatorLegBpsFor(chain);
      check(
        splitSumIsValid({ teamBps: 0, devBps: leg, holdersBps: 0 }, chain) &&
          splitSumIsValid({ teamBps: leg, devBps: 0, holdersBps: 0 }, chain) &&
          splitSumIsValid({ teamBps: 0, devBps: 0, holdersBps: leg }, chain),
        `${chain}: zeros are allowed on any share (O8) — dev = leg, team = leg and holders = leg are each valid`
      );
      check(
        !splitSumIsValid({ teamBps: 10, devBps: 20, holdersBps: leg - 29 }, chain) &&
          !splitSumIsValid({ teamBps: 10, devBps: 20, holdersBps: leg - 31 }, chain) &&
          !splitSumIsValid({ teamBps: 10.5, devBps: 19.5, holdersBps: leg - 30 }, chain) &&
          !splitSumIsValid({ teamBps: -10, devBps: leg, holdersBps: 10 }, chain),
        `${chain}: one bp over, one under, a fraction and a negative share are each REFUSED — whole bps summing to exactly ${leg}`
      );
      const legacy = legacySplitFor(chain);
      check(
        legacy.teamBps === 0 && legacy.devBps === leg && legacy.holdersBps === 0,
        `${chain}: legacySplitFor is the whole leg to the dev (0 / ${leg} / 0) — a pre-pivot row's creator leg is the creator's`
      );
    }
    check(
      !splitSumIsValid(SPLITS.solana, "robinhood") && !splitSumIsValid(SPLITS.robinhood, "solana"),
      "and a split valid on one chain is refused on the other — the sum is the CHAIN's leg, never a shared number"
    );
    const PLATFORM_TIERS = [FEE_TIERS.bonding, FEE_TIERS.dex_standard, FEE_TIERS.dex_large, FEE_TIERS.bonding_evm, FEE_TIERS.dex_evm];
    for (const t of PLATFORM_TIERS) {
      const chain = feeChainOfTier(t);
      const split = SPLITS[chain];
      const cuts = splitCutsForTier(t, split);
      const on = computeTradeFeesForTier(t, { split });
      const off = computeTradeFeesForTier(t, { hasReferrer: false });
      const hour = computeTradeFeesForTier(t, { split, goldHour: true });
      const r = on.recipients;
      check(
        cuts.team + cuts.dev + cuts.holders === t.split.creator &&
          cuts.team === Math.floor((t.split.creator * split.teamBps) / creatorLegBpsFor(chain)) &&
          cuts.holders === Math.floor((t.split.creator * split.holdersBps) / creatorLegBpsFor(chain)),
        `${t.id}: the split divides THIS tier's ${t.split.creator}-bps leg by ratio — team ${cuts.team} + dev ${cuts.dev} + holders ${cuts.holders} == ${t.split.creator}, team and holders floored, the dev the remainder`
      );
      check(
        r.team === cuts.team && r.dev === cuts.dev && r.holders === cuts.holders &&
          r.house === off.recipients.house && r.lp === off.recipients.lp,
        `${t.id}: the breakdown carries those three cuts and Sigma ${r.house} / LP ${r.lp} are IDENTICAL to the no-split figures (${off.recipients.house} / ${off.recipients.lp})`,
        `on=${JSON.stringify(r)} off=${JSON.stringify(off.recipients)}`
      );
      check(
        r.creator === r.dev && r.referral === r.team,
        `${t.id}: and the legacy-named rows agree with the split's — creator == dev (${r.creator}), referral == team (${r.referral}) — the names sigma_dex's SwapEvent uses`
      );
      check(
        r.creator + r.referral + r.holders + r.house + r.lp === t.totalBps && r.waived === 0 && on.split === split && on.hasReferrer === (split.teamBps > 0),
        `${t.id}: the rows still sum to the trader's ${t.totalBps} bps, nothing waived outside the hour, the split reported back`
      );
      check(
        hour.recipients.waived === cuts.holders && hour.goldHour === cuts.holders > 0 &&
          hour.recipients.team === r.team && hour.recipients.dev === r.dev && hour.recipients.house === r.house && hour.recipients.lp === r.lp,
        `${t.id}: inside the hour the HOLDERS cut (${cuts.holders}) is what the trader keeps — team, dev, Sigma and LP unchanged (O4)`
      );
    }
    {
      const l = FEE_TIERS.dex_large;
      const a = splitCutsForTier(l, { teamBps: 10, devBps: 20, holdersBps: 20 });
      const b = splitCutsForTier(l, { teamBps: 25, devBps: 25, holdersBps: 0 });
      const c = splitCutsForTier(l, { teamBps: 0, devBps: 50, holdersBps: 0 });
      check(
        a.team === 1 && a.dev === 2 && a.holders === 2 && b.team === 2 && b.dev === 3 && b.holders === 0 && c.dev === 5,
        `dex_large (a 5-bps leg): 10/20/20 → ${a.team}/${a.dev}/${a.holders}, 25/25/0 → ${b.team}/${b.dev}/${b.holders} (the dust to the dev), 0/50/0 → all ${c.dev} to the dev — the RATIO, never the slider's figures`
      );
    }
    for (const t of [FEE_TIERS.nonplatform_solana, FEE_TIERS.nonplatform_evm, FEE_TIERS.cross_chain]) {
      const on = computeTradeFeesForTier(t, { split: SPLITS[feeChainOfTier(t)], goldHour: true });
      const off = computeTradeFeesForTier(t);
      check(
        JSON.stringify(on.recipients) === JSON.stringify(off.recipients) && on.split === null && on.recipients.holders === 0 && on.recipients.waived === 0,
        `${t.id}: a split divides NOTHING on a tier with no creator leg — identical to the no-split breakdown, split reported null`
      );
    }
    {
      const s = SPLITS.solana;
      check(
        teamFeeLabelFor("solana", s) === feeLabel(s.teamBps) &&
          devFeeLabelFor("solana", s) === feeLabel(s.devBps) &&
          holdersFeeLabelFor("solana", s) === feeLabel(s.holdersBps) &&
          splitSummaryLabelFor("solana", s) === `team ${feeLabel(s.teamBps)} · dev ${feeLabel(s.devBps)} · holders ${feeLabel(s.holdersBps)}`,
        `the share labels at the bonding stage are the sliders' own figures (${splitSummaryLabelFor("solana", s)}) — derived through the tier, never typed`
      );
      check(
        goldHourTradeFeeLabelFor("solana", s) === feeLabel(FEE_TIERS.bonding.totalBps - s.holdersBps) &&
          goldHourTradeFeeLabelFor("solana", { teamBps: 0, devBps: 50, holdersBps: 0 }) === feeLabel(FEE_TIERS.bonding.totalBps),
        `and the hour's price is the total less the HOLDERS share (${goldHourTradeFeeLabelFor("solana", s)}); with holders 0 it is the full total — no hour`
      );
    }

    // ── The write path validates the sum and no longer knows the retired flag ──
    // Stream C2 owns both routes; this pins what §6.7 requires of them: the
    // body carries no `cashback`, and the three shares are summed against the
    // chain's leg (through fees.ts's rule or an explicit sum) before anything
    // is persisted. Red until that lands — which is the point.
    const metaRoute = stripComments(readFileSync(join(ROOT, "src/app/api/launchpad/metadata/route.ts"), "utf8"));
    const evmRecordRoute = stripComments(readFileSync(join(ROOT, "src/app/api/launchpad/evm/record/route.ts"), "utf8"));
    // The routes validate through ONE rule — validateLaunchSplit in
    // src/lib/solana/launchSplit.ts, the same rule the form and the EVM hook
    // apply — so the sum check they are credited with has to be IN that rule:
    // a route calling it counts only while the validator itself still refuses
    // team + dev + holders ≠ leg (SPLIT_SUM_MISMATCH). A direct splitSumIsValid
    // call or a literal three-term sum in the route counts on its own.
    const validatorSrc = stripComments(readFileSync(join(ROOT, "src/lib/solana/launchSplit.ts"), "utf8"));
    const validatorSums =
      /export function validateLaunchSplit\(/.test(validatorSrc) &&
      /teamBps\s*\+\s*devBps\s*\+\s*holdersBps\s*!==\s*leg/.test(validatorSrc) &&
      /code:\s*"SPLIT_SUM"/.test(validatorSrc);
    check(validatorSums, "validateLaunchSplit (launchSplit.ts) refuses a split whose team + dev + holders is not the leg (SPLIT_SUM)");
    const sumsTheSplit = (src: string) =>
      /splitSumIsValid\(/.test(src) ||
      /teamBps\s*\+\s*(?:\w+\.)?devBps\s*\+\s*(?:\w+\.)?holdersBps/.test(src) ||
      (validatorSums && /validateLaunchSplit\(\{/.test(src));
    check(
      !/body\.cashback/.test(metaRoute) && !/\[!!body\.cashback, goldOn, bigRedOn\]/.test(metaRoute),
      "the metadata route no longer reads a `cashback` flag off the body, and the one-of destination count is gone with it"
    );
    check(
      /teamBps/.test(metaRoute) && /devBps/.test(metaRoute) && /holdersBps/.test(metaRoute) && sumsTheSplit(metaRoute),
      "and validates the split's sum against the leg (splitSumIsValid, or team + dev + holders) before it persists the three columns"
    );
    check(
      !/cashback/.test(evmRecordRoute) && /teamBps/.test(evmRecordRoute) && sumsTheSplit(evmRecordRoute),
      "and the EVM record route does the same — no `cashback`, the sum validated"
    );

    // ── The badge vocabulary is `split | bigRed | zeroCap`, and the Split copy is built from the row ──
    // MOVED BY DESIGN 2026-11-06 (docs/zero-capital-launch-2026-11-06.md §5.4):
    // Zero Capital's grant is a SUPPLY fact the Split glyph would hide, so it is
    // a third kind — tiebreak bigRed > zeroCap > split, the split still reported
    // beside it. Nothing else is a kind; Cashback and Gold stay retired.
    const badgesSrc = stripComments(readFileSync(join(ROOT, "src/lib/launchpad/badges.ts"), "utf8"));
    check(
      /export type TokenContractBadge = "split" \| "bigRed" \| "zeroCap";/.test(badgesSrc),
      "TokenContractBadge is `split | bigRed | zeroCap` (T4 + Zero Capital 2026-11-06) — one glyph for every split launch, Big Red when armed, Zero Capital when the row carries its grant, nothing else is a kind"
    );
    const splitRow = resolveTokenBadges({ teamBps: 10, devBps: 20, holdersBps: 20, chain: "solana" });
    check(
      splitRow.contract === "split" && JSON.stringify(splitRow.split) === JSON.stringify(SPLITS.solana),
      "a row carrying its three columns resolves to `split` and reports the split back"
    );
    const info = splitBadgeInfo("solana", SPLITS.solana);
    check(
      info.includes(splitSummaryLabelFor("solana", SPLITS.solana)) && info.includes(goldHourTradeFeeLabelFor("solana", SPLITS.solana)) && /locked at creation/i.test(info) && !/on top/i.test(info),
      "and the Split popover is BUILT FROM THE ROW — the three share labels and the hour's price — locked at creation, never \"on top\""
    );
    check(
      !/\b\d+(\.\d+)?%/.test(stripComments(badgesSrc).replace(/20\/80 to 80\/20/g, "")),
      "and badges.ts types no percentage of its own — every figure in the Split copy is a fees.ts label"
    );

    // ── The source-of-truth paragraph states the new shape ──
    // RAW, not stripped: the paragraph IS a comment. Delimited by the box's
    // next blank rule, never by a character count (the lesson stands).
    const feesRawSrc = readFileSync(join(ROOT, "src/lib/launchpad/fees.ts"), "utf8");
    const splitIdx = feesRawSrc.indexOf("FEE SPLIT —");
    const splitLineStart = splitIdx < 0 ? -1 : feesRawSrc.lastIndexOf("\n", splitIdx) + 1;
    const splitRule =
      splitIdx < 0
        ? -1
        : (() => {
            const re = /\n\s*\/\/\s*║\s+║/g;
            re.lastIndex = splitIdx;
            return re.exec(feesRawSrc)?.index ?? -1;
          })();
    const splitPara = splitIdx < 0 || splitRule < 0 ? "" : feesRawSrc.slice(splitLineStart, splitRule);
    check(splitPara.length > 0 && splitRule > 0, "fees.ts's FEE SPLIT paragraph was found and is delimited by a following box rule");
    check(
      /divided across THREE destinations/.test(splitPara) && /TEAM wallet/.test(splitPara) && /DEV/.test(splitPara) && /HOLDERS/.test(splitPara) &&
        /applied as a RATIO/.test(splitPara) && /Sigma's leg and the LP leg are\s*║?\s*(?:\/\/\s*║\s*)?untouched/.test(splitPara) && /Locked at creation/.test(splitPara),
      "and it states the shape outright: the creator leg divided across THREE destinations — team wallet, dev, holders — applied as a RATIO, locked at creation, Sigma's leg and the LP leg untouched",
      splitPara.slice(0, 200)
    );
    check(
      !/redirected to the trader/i.test(feesRawSrc) && !/paid back to the trader/i.test(feesRawSrc),
      "and no docblock anywhere in fees.ts still describes the creator leg as redirected or paid back to the trader — that kind is gone"
    );
  }

  // ── 5. The cross-chain schedule is pinned too ──
  // The Solana tiers are protected because a program enforces them. Nothing
  // enforces this one, so without a pin it can drift silently — and it is the
  // schedule that was actually negotiated.
  console.log("");
  const EXPECTED_BANDS = [
    { upTo: 5_000_000n, flat: 100_000n, bps: undefined },
    { upTo: 47_500_000n, flat: undefined, bps: 200 },
    { upTo: 190_000_000n, flat: 950_000n, bps: undefined },
    { upTo: null, flat: undefined, bps: 50 },
  ];
  // ⚠️ PIN THE BANDS THE PRICE IS COMPUTED FROM. This pinned the module
  // constant CROSS_CHAIN_BANDS, and so did §6's BOUNDARIES — while
  // computeCrossChainFeeMicroUsd reads FEE_TIERS.cross_chain.bands, and nothing
  // bound the two. Replacing the tier's `bands` with one flat 3% band left
  // every check in §5, §6 and §7 green while a $500 order was charged $15.00
  // instead of $2.50. Both arrays are now held to the negotiated schedule, and
  // the function itself is priced against it.
  const PRICED_BANDS = FEE_TIERS.cross_chain.bands ?? [];
  for (const [name, bands] of [
    ["CROSS_CHAIN_BANDS", CROSS_CHAIN_BANDS],
    ["FEE_TIERS.cross_chain.bands", PRICED_BANDS],
  ] as const) {
    check(
      bands.length === EXPECTED_BANDS.length,
      `${name}: ${bands.length} bands == ${EXPECTED_BANDS.length}`
    );
    EXPECTED_BANDS.forEach((e, i) => {
      const b = bands[i];
      check(
        !!b && b.upToMicroUsd === e.upTo && b.flatMicroUsd === e.flat && b.bps === e.bps,
        `${name} band ${i}: upTo=${b?.upToMicroUsd} flat=${b?.flatMicroUsd} bps=${b?.bps}`
      );
    });
  }
  // And the arithmetic, EXECUTED: one order inside every band, priced by the
  // real function, against a fee computed from EXPECTED_BANDS alone.
  const negotiatedFee = (n: bigint): bigint => {
    for (const e of EXPECTED_BANDS) {
      if (e.upTo === null || n < e.upTo) {
        return e.flat !== undefined ? e.flat : (n * BigInt(e.bps ?? 0)) / 10_000n;
      }
    }
    return -1n;
  };
  for (const n of [2_000_000n, 10_000_000n, 100_000_000n, 500_000_000n]) {
    const charged = computeCrossChainFeeMicroUsd(n);
    check(
      charged === negotiatedFee(n),
      `a $${(Number(n) / 1e6).toFixed(2)} order is charged the negotiated $${(Number(negotiatedFee(n)) / 1e6).toFixed(4)} (got $${(Number(charged) / 1e6).toFixed(4)})`
    );
  }
  // ⚠️ AND THE FIELDS THE BANDS DO NOT CARRY. EXPECTED_BANDS pins three
  // properties; the referral discount lives on the TIER and was pinned nowhere,
  // so 10% -> 40% changed what every referred cross-chain trade is charged with
  // all 54 checks green. Anything the fee arithmetic reads has to be pinned
  // where the arithmetic can see it.
  check(
    FEE_TIERS.cross_chain.referralDiscountPct === 10,
    `cross_chain referral discount is 10% (got ${String(FEE_TIERS.cross_chain.referralDiscountPct)})`
  );
  // Non-vacuity: the discount must actually be READ by the fee function, or
  // pinning it asserts nothing about a price.
  {
    const plain = computeCrossChainFeeMicroUsd(10_000_000n);
    const referred = computeCrossChainFeeMicroUsd(10_000_000n, { referred: true });
    check(
      referred < plain,
      `and it is APPLIED — a referred trade costs less (${referred} < ${plain})`
    );
    // ⚠️ DERIVED FROM THE TIER, NOT A LITERAL. This compared against its own
    // hardcoded `10n`, so it could not tell a function that READS
    // FEE_TIERS.cross_chain.referralDiscountPct from one that hardcodes 90/100 —
    // precisely the property the comment above claims it proves. Changing the
    // tier's percentage alone left prices unmoved and this check green.
    const pct = BigInt(FEE_TIERS.cross_chain.referralDiscountPct ?? 0);
    check(pct > 0n, `the tier declares a referral discount (${pct}%)`);
    check(
      referred === plain - (plain * pct) / 100n,
      `and the price moves by the tier's OWN ${pct}% (${referred} == ${plain} - ${pct}%)`
    );
    // ⚠️ AND ARITHMETIC CANNOT FINISH THIS ONE — SO SAY SO, AND USE SOURCE.
    // The sweep's proposed fix was to derive the expected value from the tier
    // instead of the literal `10n`. That is done above, and it is NOT
    // sufficient: a 10% discount and `fee = (fee * 90n) / 100n` are the SAME
    // NUMBER for every input, so no runtime comparison can separate a function
    // that READS referralDiscountPct from one that hardcodes its current value.
    // Verified by mutation: replacing the tier read with `* 90n / 100n` leaves
    // every numeric check above green.
    //
    // The two together are what close it: the pin above forces the tier to stay
    // 10, and this forces the PRICE to be computed from the tier rather than
    // from a constant that happens to agree today. BY SOURCE, and labelled,
    // because it is a grep and not a measurement.
    const feesSrc = stripComments(
      readFileSync(join(ROOT, "src/lib/launchpad/fees.ts"), "utf8")
    );
    check(
      /const pct = FEE_TIERS\.cross_chain\.referralDiscountPct \?\? 0;\s*fee = \(fee \* BigInt\(100 - pct\)\) \/ 100n;/.test(
        feesSrc
      ),
      "and the discount is READ from the tier at the point of use — BY SOURCE"
    );
  }

  // ── 6. NO CLIFFS ──
  // The subtle property, and the one a future edit is most likely to break. A
  // schedule whose rate drops at a boundary without a flat bridge creates a
  // step where trading slightly MORE costs LESS — during design, 1% to $100
  // then 0.5% above meant $100 cost $1.00 and $101 cost $0.505. This evaluates
  // the real function either side of every breakpoint and refuses a step.
  console.log("");
  // ⚠️ DERIVED, NOT HAND-COPIED. This was the literal list
  // [5_000_000n, 47_500_000n, 190_000_000n] — the first three CROSS_CHAIN_BANDS
  // ceilings, retyped. The comment above claims the check evaluates the
  // function "either side of every breakpoint", and that stopped being true the
  // moment a band was added or moved: the probes kept testing the OLD
  // boundaries while the new one went unexamined, every check green.
  // And from the bands the price READS (see §5), not the constant beside them.
  const BOUNDARIES = PRICED_BANDS.map((b) => b.upToMicroUsd).filter(
    (x): x is bigint => x !== null && x !== undefined
  );
  check(
    BOUNDARIES.length === PRICED_BANDS.length - 1,
    `every bounded band contributes a breakpoint (${BOUNDARIES.length} of ${PRICED_BANDS.length - 1})`
  );
  for (const at of BOUNDARIES) {
    const below = computeCrossChainFeeMicroUsd(at - 10_000n); // a cent under
    const above = computeCrossChainFeeMicroUsd(at);
    // A cent of notional may legitimately move the fee by a rounding step; a
    // CLIFF is orders of magnitude larger. Anything over a cent is a cliff.
    const gap = below > above ? below - above : above - below;
    check(
      gap <= 10_000n,
      `no cliff at $${(Number(at) / 1e6).toFixed(2)}: $${(Number(below) / 1e6).toFixed(4)} -> $${(Number(above) / 1e6).toFixed(4)}`
    );
  }

  // ⚠️ AND A CLIFF NEED NOT SIT ON A BAND BOUNDARY. The three probes above only
  // look where the SCHEDULE changes, so a discontinuity introduced anywhere
  // else — `if (notionalMicroUsd >= 100_000_000n) fee = fee / 2n;` inserted
  // before the referral branch — is invisible to them. The property is
  // monotonicity across the whole domain: trading MORE must never cost LESS.
  {
    // ⚠️ THE CEILING IS PART OF THE CLAIM, SO IT IS STATED. The comment above
    // says the property holds "across the whole domain"; the sweep stopped at
    // $500 and printed only a probe COUNT, so a discontinuity above that —
    // `if (notionalMicroUsd >= 1_000_000_000n) fee = fee / 2n;` — sat outside
    // the tested range and was invisible in the message. The top band is
    // unbounded, so the domain has no natural ceiling: this one is a decision,
    // and a decision that is not reported is an unreported gap.
    const DOMAIN_CEILING = 1_000_000_000_000n; // $1,000,000 of notional
    const probes: bigint[] = [];
    for (let usd = 1n; usd <= DOMAIN_CEILING; usd = usd < 1_000_000n ? usd * 10n : (usd * 104n) / 100n) {
      probes.push(usd);
    }
    // Every declared boundary, and a cent either side of it, on top of the sweep.
    for (const b of BOUNDARIES) probes.push(b - 10_000n, b, b + 10_000n);
    probes.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    check(
      probes.length > 150,
      `monotonicity sweep covers ${probes.length} notionals up to $${(Number(DOMAIN_CEILING) / 1e6).toLocaleString()} — above that is UNTESTED`
    );

    let worst: { at: bigint; drop: bigint } | null = null;
    for (let i = 1; i < probes.length; i += 1) {
      const prev = computeCrossChainFeeMicroUsd(probes[i - 1]);
      const cur = computeCrossChainFeeMicroUsd(probes[i]);
      if (cur < prev) {
        const drop = prev - cur;
        if (!worst || drop > worst.drop) worst = { at: probes[i], drop };
      }
    }
    check(
      worst === null,
      "the fee NEVER falls as the notional rises — no cliff anywhere in the domain",
      worst
        ? `at $${(Number(worst.at) / 1e6).toFixed(2)} the fee drops by $${(Number(worst.drop) / 1e6).toFixed(4)}`
        : undefined
    );
    // And the referred schedule has to be monotone too — the discount is where
    // a conditional is most likely to be introduced.
    let worstRef: bigint | null = null;
    for (let i = 1; i < probes.length; i += 1) {
      const prev = computeCrossChainFeeMicroUsd(probes[i - 1], { referred: true });
      const cur = computeCrossChainFeeMicroUsd(probes[i], { referred: true });
      if (cur < prev && (worstRef === null || prev - cur > worstRef)) worstRef = prev - cur;
    }
    check(worstRef === null, "and the REFERRED schedule is monotone as well");
  }

  // ── 7. NO BAND PRICES BELOW COST ──
  // Measured Relay cost on this route is ~$0.021 at the small end. The cheapest
  // the schedule can ever charge is the first flat band, discounted by the
  // referral. If an edit ever takes that under the rail cost, every small trade
  // loses money — silently, because nothing else would notice.
  const MEASURED_RAIL_COST_MICRO_USD = 21_400n; // Relay, $2 order, measured
  const cheapest = computeCrossChainFeeMicroUsd(1_000_000n, { referred: true });
  check(
    cheapest > MEASURED_RAIL_COST_MICRO_USD,
    `cheapest possible fee $${(Number(cheapest) / 1e6).toFixed(4)} > rail cost $${(Number(MEASURED_RAIL_COST_MICRO_USD) / 1e6).toFixed(4)}`
  );

  console.log("");
  if (failures) {
    console.log(
      `${failures} invariant(s) broken.\n\n` +
        `If this is INTENTIONAL, change the program and this file together — the\n` +
        `deployed program is what a trader actually pays.\n`
    );
    process.exit(1);
  }
  console.log("All fee invariants hold.\n");
}

main();
