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

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import { CHAINS } from "../src/lib/marketTokens/dexscreener";
import {
  computeCrossChainFeeMicroUsd,
  computeTradeFeesForTier,
  creatorFeeLabelFor,
  creatorNetFeeLabelFor,
  launchReferralBpsFor,
  referralFeeLabelFor,
  CROSS_CHAIN_BANDS,
  FEE_TIERS,
  feeLabel,
  PLATFORM_FEE_BPS,
  PLATFORM_NET_FEE_BPS,
  platformFeeLabelFor,
  resolveFeeTier,
  toFeeChain,
  type FeeTier,
} from "../src/lib/launchpad/fees";

const ROOT = join(__dirname, "..");
// ⚠️ WAS POINTED AT THE FORK. programs/sigma-launchpad-bigred is not deployed
// and is not what the app targets (.env NEXT_PUBLIC_SIGMA_PROGRAM_ID resolves to
// the ORIGINAL, Fzxqunrg…). Verifying the mirror against the fork meant this
// guard certified a split the deployed program did not implement — the exact
// failure its own section header warns about ("the program decides, and a UI
// quoting a different number is lying about the price").
const LAUNCHPAD_RS = join(ROOT, "programs/sigma-launchpad/src/constants.rs");
const CURVE_SOL = join(ROOT, "contracts/evm/SigmaBondingCurve.sol");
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
  const src = stripComments(readFileSync(file, "utf8"), ".sol");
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
    check(
      flagged.length === 4 && unflagged.length === 4,
      `1b is discriminating: ${flagged.length} tiers carve from the creator ` +
        `(${flagged.map((t) => t.id).join(", ")}), ${unflagged.length} do not ` +
        `(${unflagged.map((t) => t.id).join(", ")})`
    );
    // And specifically that BOTH AMM tiers are on the carve-out side, named.
    // The regression this pass fixed is exactly these two being absent.
    for (const id of ["dex_evm", "dex_standard"] as const) {
      check(
        FEE_TIERS[id].referralInsideCreator === true,
        `  and ${id} is on the carve-out side — the AMM slice comes out of the CREATOR, not the House`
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
    // chain over. `creator` is the gross cut on both chains now, with the slice
    // inside it; §3d ties both numbers to the contract's own constants.
    bonding_evm: { total: 130, creator: 70, referral: 10, house: 40, lp: 20 },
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
    dex_evm: { total: 130, creator: 70, referral: 10, house: 40, lp: 20 },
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
      robinhood: {
        label: "SigmaBondingCurve",
        creatorCut: 70,
        slice: 10,
        creatorWhenDelegated: 60,
        sigma: 40,
        lp: 20,
        total: 130,
        tier: FEE_TIERS.bonding_evm,
      },
    } as const;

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
        referral: solConst(CURVE_SOL, "REFERRAL_FEE_BPS"),
        lp: solConst(CURVE_SOL, "LP_FEE_BPS"),
        treasury: solConst(CURVE_SOL, "TREASURY_FEE_BPS"),
      },
    };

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

      // THE SLICE, AND THAT IT IS REAL. `> 0` is the non-vacuity: a zeroed
      // referral satisfies every identity in this section and pays nobody.
      check(referral === m.slice, `  ${chain}: the partner's slice is ${referral} == ${m.slice} bps`);
      check(
        referral > 0,
        `  ${chain}: and it is NOT zero — a 0 bps slice satisfies every identity here and pays no partner`
      );
      check(
        referral < grossCreator,
        `  ${chain}: the slice FITS INSIDE the creator's cut (${referral} < ${grossCreator}) — "creator − referral" cannot underflow`
      );

      // ⚠️ THE TWO CHAINS ENCODE THE CARVE-OUT DIFFERENTLY, AND THAT IS NOT
      // DRIFT. The launchpad's CREATOR_FEE_BPS is the GROSS 50 with the slice
      // inside it (the program subtracts at the point of payment); the curve's
      // is the NET 60 with REFERRAL_FEE_BPS declared beside it (the contract
      // folds the slice back when nobody is named). Both describe a creator
      // owed `grossCreator`, so demand exactly ONE of the two readings — a
      // CREATOR_FEE_BPS coherent with neither means some leg is short by the
      // slice, which is the pre-2026-10-03 state of the launchpad.
      const sliceInsideCreatorConst = creatorConst === grossCreator;
      const creatorConstNetOfSlice = creatorConst + referral === grossCreator;
      check(
        sliceInsideCreatorConst !== creatorConstNetOfSlice,
        `  ${chain}: CREATOR_FEE_BPS=${creatorConst} is coherent with exactly one encoding ` +
          `(${sliceInsideCreatorConst ? "slice INSIDE it" : creatorConstNetOfSlice ? "declared NET of it" : "NEITHER"})`,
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
        t.referralInsideCreator === true,
        `  ${chain}: fees.ts ${t.id} marks the slice as INSIDE the creator's leg, not a fifth recipient`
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
        creatorNetFeeLabelFor(chain) !== creatorFeeLabelFor(chain),
        `  ${chain}: and the two creator labels are DIFFERENT strings — a surface that mixed them up would quote the delegated figure to every creator`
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
          r.creator + r.referral + r.house + r.lp + r.cashback === total,
          `  ${chain}: and the ${world} breakdown still sums to the trader's ${total} bps`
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

    // ── BY SOURCE: the EVM curve's treasury is the remainder, both ways ──
    // The contract computes creator, lp and referral, then `treasury = fee − the
    // three`. When nobody is named the slice is FOLDED into the creator and
    // zeroed, so the remainder is arithmetically the same wei either way — that
    // pair of statements IS the "identical with and without" property on this
    // chain, which is why both halves are pinned.
    {
      const curveSrc = stripComments(readFileSync(CURVE_SOL, "utf8"), ".sol");
      const remainder = curveSrc.match(/treasuryCut\s*=\s*fee\s*-\s*creatorCut\s*-\s*lpCut\s*-\s*referralCut\s*;/g) ?? [];
      check(
        remainder.length === 1,
        `BY SOURCE: SigmaBondingCurve takes the treasury as the remainder after creator+lp+referral (${remainder.length} site)`
      );
      // ⚠️ COMPOUND ASSIGNMENTS COUNT. This matched `treasuryCut =` only, so a
      // `treasuryCut -= x;` would have passed it while the sentence it prints
      // was false. Widened to every assignment operator; the count stays ONE.
      // Cashback (2026-10-11) redirects the CREATOR leg and never touches this
      // remainder, which is exactly what the single write proves.
      const anyTreasuryWrite = curveSrc.match(/\btreasuryCut\b\s*[-+*/]?=(?!=)/g) ?? [];
      check(
        anyTreasuryWrite.length === 1,
        `  └ and that remainder is the ONLY write to treasuryCut (${anyTreasuryWrite.length}, compound assignments included) — nothing re-cuts Sigma's leg afterwards, Cashback included`
      );
      check(
        /creatorCut\s*\+=\s*referralCut\s*;/.test(curveSrc) && /referralCut\s*=\s*0\s*;/.test(curveSrc),
        "  └ and an undelegated slice FOLDS into the creator's cut and is zeroed — so the remainder is the same wei with or without a partner"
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
        referral: solConst(CURVE_SOL, "REFERRAL_FEE_BPS"),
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
      // ⚠️ AGAINST THE CREATOR'S WHOLE CUT, NOT CREATOR_FEE_BPS (§1.6, 2026-10-03).
      // The contract declares the creator NET of the referral slice (60) and
      // REFERRAL_FEE_BPS beside it (10); `_routeFee` folds the slice back into
      // the creator's cut when nobody is named, so an undelegated Robinhood
      // creator receives the whole 70. fees.ts publishes that 70 — the figure
      // §0.1 locks and the one a creator must be quoted before they delegate —
      // so this compares against `total − lp − treasury` and §3d is what ties
      // the two declared constants to it.
      check(
        t.split.creator === (evmChain.total ?? -1) - (evmChain.lp ?? 0) - (evmChain.house ?? 0),
        `bonding_evm creator ${t.split.creator} == the contract's whole creator cut ` +
          `(TRADE ${evmChain.total} − LP ${evmChain.lp} − TREASURY ${evmChain.house})`
      );
      check(t.split.lp === evmChain.lp, `bonding_evm lp ${t.split.lp} == LP_FEE_BPS ${evmChain.lp}`);
      check(
        t.split.house === evmChain.house,
        `bonding_evm house ${t.split.house} == TREASURY_FEE_BPS ${evmChain.house}`
      );
      // ⚠️ PINNED AS AN ABSENCE, THEN AS A VALUE, AND THE VALUE STILL HOLDS —
      // but it is no longer a LEG on either side. It first asserted the
      // contract declared no REFERRAL_FEE_BPS at all; the contract grew one and
      // the check was inverted. §1.6 now puts the same 10 bps INSIDE the
      // creator's cut on both chains, so the figures still pair exactly while
      // the arithmetic around them changed: `creator` above is the gross 70 and
      // the slice is not a term in the sum. §3d is what ties the two constants
      // to each other and to that cut.
      check(
        t.split.referral === evmChain.referral && t.referralInsideCreator === true,
        `bonding_evm referral ${t.split.referral} == REFERRAL_FEE_BPS ${evmChain.referral}, ` +
          `and marked as a slice of the creator's cut (${t.referralInsideCreator === true})`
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
      referral: solConst(POOL_SOL, "REFERRAL_FEE_BPS"),
      house: solConst(POOL_SOL, "HOUSE_FEE_BPS"),
    };
    for (const [k, v] of Object.entries(onChain)) {
      check(v !== null, `SigmaPool.sol declares ${k} in a form this gate can read`);
      void v;
    }
    const t = FEE_TIERS.dex_evm;
    check(onChain.total === t.totalBps, `dex_evm total ${t.totalBps} == SigmaPool SWAP_FEE_BPS ${onChain.total}`);
    // ⚠️ CREATOR_FEE_BPS IS STATED **NET** OF THE SLICE (60, "70 less the 10 it
    // funds" in the contract's own comment), and the mirror states the GROSS
    // 70. This read `onChain.creator === t.split.creator`, which forced
    // dex_evm to publish the delegated figure — so an unreferred swap folded
    // the slice into house and the popover quoted Sigma 0.50% against a
    // HOUSE_FEE_BPS of 40. Pair the two contract constants against the one
    // mirror number instead, which pins the gross without loosening anything.
    check(
      (onChain.creator ?? -1) + (onChain.referral ?? -1) === t.split.creator,
      `  creator ${t.split.creator} == CREATOR_FEE_BPS ${onChain.creator} + REFERRAL_FEE_BPS ${onChain.referral} — the GROSS cut`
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
      `  house ${t.split.house} == HOUSE_FEE_BPS ${onChain.house} (whole — the carve-out is out of the CREATOR)`
    );
    // ⚠️ INVERTED, like its sibling in 2b. This asserted the EVM pool had NO
    // referral leg. SigmaPool declares REFERRAL_FEE_BPS and credits the
    // referrer in _routeFee, so the absence is now the falsehood.
    check(
      t.split.referral === onChain.referral,
      `  and dex_evm referral ${t.split.referral} == REFERRAL_FEE_BPS ${onChain.referral}`
    );
    check(
      (onChain.creator ?? -1) +
        (onChain.lp ?? -1) +
        (onChain.referral ?? -1) +
        (onChain.house ?? -1) ===
        (onChain.total ?? -2),
      "  and the contract's own four legs sum to its total"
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
  // ⚠️ ROBINHOOD'S CREATOR LABEL IS 0.70%, NOT 0.60% (§0.1, §1.6, 2026-10-03).
  // This pinned 0.60% — the contract's CREATOR_FEE_BPS, which is stated NET of
  // the referral slice. Under the launch referral an undelegated creator is paid
  // the whole 0.70% (`_routeFee` folds the slice back), and the label is read by
  // chains/route.ts and LaunchCreateInline to tell a creator what THEY will earn
  // on a launch they have not made yet. Quoting the delegated figure to every
  // creator understates them by 10 bps — the same failure, one chain over, that
  // this tier was added to prevent. §3d anchors both numbers to their chains.
  check(
    creatorFeeLabelFor("robinhood") === "0.70%" && creatorFeeLabelFor("solana") === "0.50%",
    `creatorFeeLabelFor: solana ${creatorFeeLabelFor("solana")} / robinhood ${creatorFeeLabelFor("robinhood")}`
  );
  check(
    platformFeeLabelFor("robinhood") === "0.40%" && platformFeeLabelFor("solana") === "0.60%",
    `platformFeeLabelFor: solana ${platformFeeLabelFor("solana")} / robinhood ${platformFeeLabelFor("robinhood")}`
  );

  // ── 4c. CASHBACK IS THE CREATOR LEG, PAID BACK TO THE TRADER — ON EVERY VENUE ──
  // History, because every version of this section was a different promise:
  // the fee breakdown first zeroed the creator leg and re-labelled it
  // "Cashback" while NO program paid one (the trader was told 0.50% came back,
  // the Creator row vanished, and on chain the 0.50% went to the creator);
  // then (2026-10-03) the toggle was held INERT and this section pinned that no
  // program or contract implemented cashback at all; then (2026-10-10/11) the
  // founder made Cashback a real launch kind — a binary fork locked at
  // creation that redirects the CREATOR leg to the trader who paid it, Sigma's
  // leg and the LP leg untouched, no rate of its own — and it shipped on all
  // four venues: SigmaBondingCurve / SigmaPool (EVM, undeployed), the Solana
  // launchpad (create_launch_cashback + the ["cashback", mint] PDA read from
  // remaining accounts by buy / sell / buy_v2 / sell_v2) and the Solana DEX
  // (swap reads the same PDA). What this section pins now is the SHAPE —
  // exactly which files implement it, that the leg moved is the resolved
  // creator cut and nothing else, that the breakdown moves exactly that leg on
  // exactly the tiers whose chain pays it — and the product truths that
  // survived every version: the card is selectable and the radio's default,
  // the route refuses more than one destination, the copy says where the leg
  // goes. Nothing below is deleted when the truth moves; it is inverted.
  console.log("");
  {
    // The fact the whole fix rests on. If a program ever DOES implement
    // cashback this check fails first, which is the right order: the display
    // may only promise what something pays.
    // ⚠️ EVERY PROGRAM AND CONTRACT — THE MESSAGE CLAIMS ALL OF THEM.
    // This read five named files while asserting a property of "every program
    // and contract". The repo holds 37 .rs files across 6 programs and 7 .sol
    // contracts: a cashback leg added to sigma-dex's math.rs, or to
    // SigmaBigRed.sol, left the premise printing OK and every §4c check below
    // went on asserting that nothing pays it.
    const walkFiles = (dir: string, ext: RegExp): string[] => {
      const out: string[] = [];
      for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name === "target" || e.name === "node_modules") continue;
          out.push(...walkFiles(rel, ext));
        } else if (ext.test(e.name)) out.push(rel);
      }
      return out;
    };
    const rustFiles = walkFiles("programs", /\.rs$/);
    const solFiles = walkFiles("contracts/evm", /\.sol$/);
    const programFiles = [...rustFiles, ...solFiles];
    // ⚠️ NON-VACUITY WITHOUT A MAGIC NUMBER. This was `>= 40`, a hard-coded
    // floor that happened to sit just above the file count of the day — and
    // deleting ONE crate takes it under. Phase C of docs/custom-pairs-plan.md
    // deletes programs/sigma-launchpad-bigred (7 .rs files), which drops the
    // total from 45 to 38 and fails this check while nothing is actually wrong.
    //
    // Worse, this gate is INVISIBLE to the search that found the other four
    // fork-crate readers: it never names the crate, it walks a directory and
    // counts. A grep for "sigma-launchpad-bigred" cannot find it.
    //
    // The property this is really asserting is that the walk did not silently
    // return nothing — so assert THAT, structurally: every crate that exists
    // contributed at least one file, and the Solidity side did too. That stays
    // true when a crate is added or removed, and still fails loudly if a walk
    // breaks.
    const crates = readdirSync(join(ROOT, "programs"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== "target" && e.name !== "node_modules")
      .map((e) => e.name);
    const emptyCrates = crates.filter(
      (c) => !rustFiles.some((f) => f.startsWith(`programs/${c}/`))
    );
    check(
      crates.length > 0 && emptyCrates.length === 0 && solFiles.length > 0,
      `the premise reads every program and contract source (${crates.length} crate(s), ` +
        `${rustFiles.length} .rs + ${solFiles.length} .sol)`,
      emptyCrates.length ? `crates contributing no files: ${emptyCrates.join(", ")}` : undefined
    );
    // ⚠️ THE PREMISE FLIPPED ON 2026-10-10 AND SETTLED ON 2026-10-11, DELIBERATELY. This asserted that
    // NOTHING implemented cashback, and the founder decided Cashback is a real
    // launch kind — a binary fork locked at creation: the creator either keeps
    // their leg or redirects it to traders (2026-10-11). On a Cashback market
    // the CREATOR leg (EVM: the 70, or the 60 beside a named partner's 10;
    // Solana: the 50, or the 40 beside the 10) is paid back to the trader who
    // paid it; Sigma's leg, the LP's 20 and the 130 total are untouched. So
    // what the client checks below rely on is no longer "cashback does not
    // exist" but "cashback never touches Sigma's leg, the LP's leg or the
    // total, and adds no rate of its own" — pinned here against the contract
    // AND program source rather than assumed.
    //
    // ⚠️ AND THE SOLANA LAUNCHPAD HALF LANDED (2026-10-11, the same day's later
    // pass). This pinned the launchpad as "still absent so it cannot land
    // unreviewed"; it has now landed, reviewed: `create_launch_cashback` inits
    // ["cashback", mint] (CashbackConfig — its EXISTENCE is the kind, the
    // LaunchReferral shape), and buy / sell / buy_v2 / sell_v2 read it off the
    // remaining accounts (`find_cashback_config`) and pay the creator leg back
    // PUSH-shaped: not charged on a buy, paid out with the proceeds on a sell.
    // The five launchpad files that now say "cashback" are named one by one,
    // so a sixth — math.rs, or any file in another crate — fails here first.
    // And the DEX (same day): sigma_dex's swap reads the same PDA by offset —
    // its four files are named too, so a fifth fails here first. Every crate
    // that is NOT on this list (gold, marketing, paperhands, bagwork, the
    // escrows) stays absent by the same count.
    const paying = programFiles.filter((f) => /cashback/i.test(readFileSync(join(ROOT, f), "utf8")));
    const EVM_CASHBACK = ["contracts/evm/SigmaBondingCurve.sol", "contracts/evm/SigmaPool.sol"];
    const LAUNCHPAD_CASHBACK = [
      "programs/sigma-launchpad/src/lib.rs",
      "programs/sigma-launchpad/src/constants.rs",
      "programs/sigma-launchpad/src/state.rs",
      "programs/sigma-launchpad/src/errors.rs",
      "programs/sigma-launchpad/src/events.rs",
    ];
    const DEX_CASHBACK = [
      "programs/sigma-dex/src/lib.rs",
      "programs/sigma-dex/src/constants.rs",
      "programs/sigma-dex/src/errors.rs",
      "programs/sigma-dex/src/events.rs",
    ];
    const PAYING_EXPECTED = [...EVM_CASHBACK, ...LAUNCHPAD_CASHBACK, ...DEX_CASHBACK];
    check(
      paying.length === PAYING_EXPECTED.length && PAYING_EXPECTED.every((f) => paying.includes(f)),
      "cashback is implemented in exactly the two EVM contracts, the five sigma-launchpad files and the four sigma-dex files (lib, constants, errors, events) — nowhere else",
      `found: ${paying.join(", ")}`
    );
    // ── The DEX's shape (2026-10-11), pinned like the launchpad's below ──
    // The kind is read BY OFFSET from the launchpad's PDA (the DEX cannot depend
    // on the launchpad crate), under the stored bump; the rebate is
    // `fees.creator` as compute_fees resolved it, on both directions; the
    // creator is paid nothing and the event says 0; no rate constant exists.
    const dexLib = stripComments(readFileSync(join(ROOT, DEX_CASHBACK[0]), "utf8"));
    const dexConst = stripComments(readFileSync(join(ROOT, DEX_CASHBACK[1]), "utf8"));
    check(
      /fn read_cashback_config\(ai: &AccountInfo, mint: &Pubkey\) -> Result<Option<u8>>/.test(dexLib) &&
        /fn find_cashback_config\(mint: &Pubkey, remaining: &\[AccountInfo\]\) -> Result<bool>/.test(dexLib) &&
        /let cashback = has_creator\s*&& find_cashback_config\(&ctx\.accounts\.token_mint\.key\(\), ctx\.remaining_accounts\)\?\s*&& referral_state_honoured\(&ctx\.accounts\.token_mint\.key\(\), referrer_kind, ctx\.remaining_accounts\);/.test(dexLib),
      "the DEX finds the launchpad's ['cashback', mint] in the swap's remaining accounts, by offset and stored bump, only on a creator-bearing pool — and pays the cashback only when the referral STATE is shown and honoured"
    );
    // THE REFERRAL STATE IS THE CONDITION, NEVER A REFUSAL (founder, 2026-10-11:
    // the referral is optional). A Cashback trade that hides the launch's
    // ["referral", mint] address is a PLAIN trade — creator paid, rebate
    // forfeited — so hiding the partner can never pay the trader the partner's
    // slice. No error may be raised over it on either program.
    check(
      /fn referral_state_honoured\(mint: &Pubkey, referrer_kind: Referrer, remaining: &\[AccountInfo\]\) -> bool/.test(dexLib) &&
        /Some\(ai\) => ai\.data_is_empty\(\) \|\| referrer_kind == Referrer::Payable,/.test(dexLib) &&
        !/CashbackReferralProofMissing/.test(dexLib + dexConst),
      "the DEX's referral state: the address on the wire and, if initialised, the partner Payable — a bool, not an error"
    );
    check(
      (dexLib.match(/if cashback \{\s*cashback_rebate = fees\.creator;\s*\}/g) ?? []).length === 2 &&
        (dexLib.match(/\} else if cashback \{\s*fees\.creator = 0;\s*\} else \{/g) ?? []).length === 2,
      "and on BOTH swap directions the rebate is the RESOLVED creator cut, the creator is paid nothing, and the event reports 0 to the creator"
    );
    check(
      /pub const LAUNCHPAD_CASHBACK_SEED: &\[u8\] = b"cashback";/.test(dexConst) &&
        /pub const CASHBACK_CONFIG_LEN: usize = 41;/.test(dexConst) &&
        !/CASHBACK_[A-Z_]*BPS/.test(dexConst + dexLib),
      "and the DEX mirrors the launchpad's seed and the 41-byte layout, with no Cashback rate constant of its own"
    );
    // ── The Rust side's shape, pinned like the EVM's below ──
    // The rebate is the RESOLVED creator cut — the same `creator_cut` a plain
    // market would hand the creator, after the partner's slice — under a
    // plain `if cashback {` in each of the four trade handlers; the kind is
    // found by content in the remaining accounts, never by a named slot (the
    // trade wire is deployed); and no CASHBACK_*_BPS exists, so no rate was
    // added. split_trade_fee's treasury expression (fee − creator − lp) is
    // already pinned in §3d and is NOT re-pinned here — do not break it.
    {
      // §3d's LIB_RS is block-scoped to its own section; the path is the same.
      const lpLib = stripComments(readFileSync(join(ROOT, "programs/sigma-launchpad/src/lib.rs"), "utf8"), ".rs");
      const lpConsts = stripComments(readFileSync(LAUNCHPAD_RS, "utf8"), ".rs");
      check(
        /fn find_cashback_config\(/.test(lpLib) &&
        /fn referral_state_shown\(market_mint: &Pubkey, remaining: &\[AccountInfo\]\) -> bool/.test(lpLib) &&
        (lpLib.match(/let cashback = find_cashback_config\(&ctx\.accounts\.market\.mint, ctx\.remaining_accounts\)\?\s*&& referral_state_shown\(&ctx\.accounts\.market\.mint, ctx\.remaining_accounts\);/g) ?? []).length === 4 &&
        !/CashbackReferralProofMissing/.test(lpLib),
        "the launchpad finds the Cashback kind BY CONTENT in the remaining accounts (fn find_cashback_config) — no named slot moved on the deployed trade wire — and conditions the cashback on the referral STATE being shown (fn referral_state_shown, all four trade handlers), never refusing over it"
      );
      const handlerBody = (name: string): string => {
        const at = lpLib.search(new RegExp(`pub fn ${name}\\s*[<(]`));
        if (at < 0) return "";
        const rest = lpLib.slice(at + 1);
        const next = rest.search(/\n\s*pub fn /);
        return next < 0 ? lpLib.slice(at) : lpLib.slice(at, at + 1 + next);
      };
      for (const h of ["buy", "sell", "buy_v2", "sell_v2"]) {
        const body = handlerBody(h);
        check(
          body.length > 0 &&
            /if cashback \{\s*(?:debit_market\([^;]*;\s*)?cashback_rebate = creator_cut;/.test(body),
          `${h}: under \`if cashback {\` the rebate IS the resolved creator cut (cashback_rebate = creator_cut) — the partner's slice already taken, Sigma's and the LP's legs untouched`,
          body.length === 0 ? `pub fn ${h} not found in lib.rs` : undefined
        );
      }
      check(
        !/CASHBACK_[A-Z_]*BPS/.test(lpConsts) && /pub const CASHBACK_SEED/.test(lpConsts),
        "and the launchpad adds NO rate of its own — no CASHBACK_*_BPS constant; CASHBACK_SEED (the PDA seed) is Cashback's only constant"
      );
    }
    const curveSol = stripComments(readFileSync(join(ROOT, EVM_CASHBACK[0]), "utf8"));
    const poolSol = stripComments(readFileSync(join(ROOT, EVM_CASHBACK[1]), "utf8"));
    check(
      !/CASHBACK_FEE_BPS|CASHBACK_BPS|cashbackBps/.test(curveSol + poolSol),
      "and it adds NO rate of its own — the rebate is the resolved creator leg, never a second schedule"
    );
    check(
      /\} else if \(isCashback\[m\.token\]\) \{\s*if \(creatorCut > 0\) \{\s*claimable\[msg\.sender\] \+= creatorCut;/.test(curveSol) &&
        /claimable\[m\.bigRed == address\(0\) \? m\.creator : m\.bigRed\] \+= creatorCut;/.test(curveSol) &&
        /m\.protocolFeeReserve \+= treasuryCut;/.test(curveSol),
      "and the curve redirects the RESOLVED creator leg to msg.sender under isCashback — the plain creator line and the treasury remainder are verbatim"
    );
    const poolSplitter =
      poolSol.match(
        /function _routeFee\(uint256 fee, address referrer\) private returns \(uint256 lpCut\) \{([\s\S]*?)\n    \}/
      )?.[1] ?? "CASHBACK";
    check(
      /if \(cashback\) creatorLegRecipient_ = address\(this\);/.test(poolSol) &&
        /r = claimable\[address\(this\)\];\s*if \(r == 0\) return 0;\s*claimable\[address\(this\)\] = 0;\s*claimable\[msg\.sender\] \+= r;/.test(poolSol) &&
        !/CASHBACK|cashback/.test(poolSplitter),
      "and the pool stages the leg under its own address and moves it to the trader AFTER a splitter that never sees it"
    );
    const feesSrc2 = stripComments(readFileSync(join(ROOT, "src/lib/launchpad/fees.ts"), "utf8"));
    // ⚠️ THE LITERAL WIDENED TWICE ON 2026-10-11: `tierIsEvm` (bonding_evm |
    // dex_evm) became `cashbackPaidOnTier` with the Solana curve, then with the
    // Solana DEX — every platform tier whose venue pays the rebate, and only
    // those. The non-platform tiers have no creator leg to redirect and stay
    // out; the premise check above is what says which venues pay.
    check(
      /const cashbackPaidOnTier =\s*tier\.id === "bonding_evm" \|\|\s*tier\.id === "dex_evm" \|\|\s*tier\.id === "bonding" \|\|\s*tier\.id === "dex_standard" \|\|\s*tier\.id === "dex_large";\s*const cashbackApplies = cashbackEnabled && cashbackPaidOnTier;/.test(
        feesSrc2
      ) && /const creator = cashbackApplies \? 0 : creatorLeg;\s*const cashback = cashbackApplies \? creatorLeg : 0;/.test(feesSrc2),
      "and the fee breakdown moves exactly the creator leg to the Cashback row on every platform tier — bonding_evm, dex_evm, bonding, dex_standard, dex_large — and on no other"
    );
    // The creator leg must survive the toggle. Executed, not grepped: this is
    // the number the popover prints.
    //
    // ⚠️ AGAINST THE SAME BREAKDOWN WITH THE TOGGLE OFF, NOT AGAINST
    // `split.creator` (§1.6, 2026-10-03). This compared the toggled creator leg
    // to the tier's creator constant, which stopped being the same question the
    // moment a referral could be delegated out of that leg: the default
    // `hasReferrer: true` now reports the creator's NET 40, so the check failed
    // on correct source and the only way to "fix" it by renumbering would have
    // been to pin 40 — asserting the toggle does nothing while quietly also
    // asserting every launch has a partner. The property is that CASHBACK moves
    // nothing, so hold the referral world fixed and vary only the toggle. Both
    // worlds, because the toggle must be inert in each.
    // ⚠️ THE PROPERTY FLIPPED WITH THE PREMISE (2026-10-11). This held the
    // toggle INERT because nothing paid it. Then: on the EVM tiers the fork
    // moved EXACTLY the creator leg and on the Solana tiers nothing, because
    // the launchpad append was pending.
    // ⚠️ AND WIDENED TWICE THE SAME DAY, as the launchpad and then the DEX
    // appends landed: every platform tier now moves exactly the creator leg —
    // creator 0, cashback == the creator leg the same trade would otherwise
    // pay (50, or 40 beside a partner's 10; 5 on the LARGE tier), referral /
    // house / lp identical — and the NON-platform tiers (an external pair, a
    // cross-chain route) move nothing, because they have no creator leg to
    // redirect. Both worlds, both kinds of partner, executed.
    for (const hasReferrer of [false, true]) {
      for (const t of [FEE_TIERS.bonding_evm, FEE_TIERS.dex_evm, FEE_TIERS.bonding, FEE_TIERS.dex_standard, FEE_TIERS.dex_large]) {
        const on = computeTradeFeesForTier(t, { hasReferrer, cashbackEnabled: true });
        const off = computeTradeFeesForTier(t, { hasReferrer, cashbackEnabled: false });
        const chain = t.id.endsWith("_evm") ? "EVM" : "Solana";
        check(
          on.recipients.creator === 0 &&
            on.recipients.cashback === off.recipients.creator &&
            on.recipients.cashback > 0 &&
            on.recipients.referral === off.recipients.referral &&
            on.recipients.house === off.recipients.house &&
            on.recipients.lp === off.recipients.lp &&
            on.cashbackEnabled === true,
          `${chain} ${t.id}: Cashback moves EXACTLY the creator leg (partner ${hasReferrer ? "named" : "not named"}: creator ${off.recipients.creator} -> cashback ${on.recipients.cashback} bps; house ${on.recipients.house}, lp ${on.recipients.lp} unchanged)`,
          `on=${JSON.stringify(on.recipients)} off=${JSON.stringify(off.recipients)}`
        );
      }
      for (const t of [FEE_TIERS.nonplatform_solana, FEE_TIERS.nonplatform_evm, FEE_TIERS.cross_chain]) {
        const on = computeTradeFeesForTier(t, { hasReferrer, cashbackEnabled: true });
        const off = computeTradeFeesForTier(t, { hasReferrer, cashbackEnabled: false });
        check(
          JSON.stringify(on.recipients) === JSON.stringify(off.recipients) &&
            on.recipients.cashback === 0 &&
            on.cashbackEnabled === false,
          `${t.id}: the toggle moves NOTHING on a tier with no creator leg (partner ${hasReferrer ? "named" : "not named"})`,
          `on=${JSON.stringify(on.recipients)} off=${JSON.stringify(off.recipients)}`
        );
      }
    }
    // The Solana curve's whole leg, accounted for — the EVM twin of this check
    // is just below; the 50 is the launchpad's CREATOR_FEE_BPS via the tier.
    {
      const sol = computeTradeFeesForTier(FEE_TIERS.bonding, { hasReferrer: true, cashbackEnabled: true });
      check(
        sol.recipients.cashback + sol.recipients.referral === FEE_TIERS.bonding.split.creator && sol.recipients.creator === 0,
        `and the creator's whole leg is accounted for on the Solana curve — ${sol.recipients.cashback} to the trader + ${sol.recipients.referral} to the partner == ${FEE_TIERS.bonding.split.creator} bps, creator 0`
      );
      check(
        sol.recipients.creator + sol.recipients.referral + sol.recipients.house + sol.recipients.lp + sol.recipients.cashback === sol.totalBps,
        `and the Solana rows still sum to the total (${sol.totalBps} bps) — nothing on top`
      );
    }
    const withToggle = computeTradeFeesForTier(FEE_TIERS.bonding_evm, {
      hasReferrer: true,
      cashbackEnabled: true,
    });
    check(
      withToggle.recipients.cashback + withToggle.recipients.referral ===
        FEE_TIERS.bonding_evm.split.creator && withToggle.recipients.creator === 0,
      `and the creator's whole leg is accounted for on EVM — ${withToggle.recipients.cashback} to the trader + ${withToggle.recipients.referral} to the partner == ${FEE_TIERS.bonding_evm.split.creator} bps, creator 0`
    );
    check(
      withToggle.recipients.creator +
        withToggle.recipients.referral +
        withToggle.recipients.house +
        withToggle.recipients.lp +
        withToggle.recipients.cashback ===
        withToggle.totalBps,
      `and the rows still sum to the total (${withToggle.totalBps} bps) — nothing on top`
    );
    // ── The write path ACCEPTS the flag now (spec §1.1) ──
    // This used to pin a refusal: `if (body.cashback) { issues.push(…) }` in
    // the metadata route, found by brace balance. The refusal is retired by
    // docs/TOKEN_CONTRACTS_SPEC.md §1.1 — Cashback is the DEFAULT kind, the
    // creator leg redirected to the trader who paid it (live on both chains
    // since 2026-10-11) — so the route records the flag like any other kind and
    // refuses only a body that names MORE than one (the creator leg goes to
    // exactly one place, D1). Both halves are pinned: the old refusal is gone,
    // the one-of rule is present.
    const metaRoute = stripComments(
      readFileSync(join(ROOT, "src/app/api/launchpad/metadata/route.ts"), "utf8")
    );
    check(
      !/if \(body\.cashback\) \{/.test(metaRoute),
      "the metadata route no longer carries a `cashback` refusal branch"
    );
    check(
      /MULTIPLE_DESTINATIONS/.test(metaRoute) &&
        /\[!!body\.cashback, goldOn, bigRedOn\]\.filter\(Boolean\)\.length/.test(metaRoute),
      "and refuses MORE than one destination — Cashback, Gold and Big Red are one-of"
    );
    // ── Neither write route defaults Cashback ON (resolver pass, 2026-10-11) ──
    // Both routes carried `cashbackOn = destinations === 0 ? true : …`, which
    // recorded every destination-less body as a Cashback launch. With Cashback
    // a real fork (the creator leg paid back to the trader) that default wrote
    // a rebate promise onto a row whose creator keeps the leg; the resolver
    // now reads all-false as PLAIN, so the column must carry the pick as made
    // (spec §1.1). The create form always names one, so this bites only the
    // bodies that never picked — which are exactly the ones not to upgrade.
    check(
      !/destinations === 0 \? true/.test(metaRoute),
      "the metadata route no longer defaults cashback ON when no destination is named (none persists none)"
    );
    const evmRecordRoute = stripComments(
      readFileSync(join(ROOT, "src/app/api/launchpad/evm/record/route.ts"), "utf8")
    );
    check(
      !/destinations === 0 \? true/.test(evmRecordRoute),
      "and neither does the EVM record route — a plain createLaunch is recorded plain"
    );
    // The popover copy is where a trader reads what a trade costs them.
    // ⚠️ POSITIVE PINS, AS BEFORE — a blocklist of phrases loses to the next
    // phrasing. The copy must say where the creator leg GOES (to traders —
    // paid back to the trader who paid it) and name the total it comes out of
    // (1.3%); it must not say the feature
    // is inactive (it is the default), must not say anything is streamed to
    // holders (that is Gold), and must never say "on top" (spec §0.1).
    // The sentence lives ONCE, in the badge module (src/lib/launchpad/badges.ts
    // BADGE_INFO), and TerminalTokenRow's FEATURE_INFO maps to it — so the pin
    // reads the template where it is written and checks the row points at it.
    // The percentage must be the fees.ts LABEL, not a typed figure
    // (verify-usd-surfaces §8a).
    const badgesSrc = stripComments(
      readFileSync(join(ROOT, "src/lib/launchpad/badges.ts"), "utf8")
    );
    const info = /cashback:\s*`([^`]*)`/.exec(badgesSrc)?.[1] ?? "";
    check(info.length > 0, "the Cashback popover copy was found (BADGE_INFO.cashback)");
    check(
      /route to traders/i.test(info) && /paid back to the trader/i.test(info) && /\$\{TRADE_FEE_LABEL\}/.test(info),
      "and it says creator fees route to TRADERS — paid back to the trader who paid them — out of the (fees.ts-labelled) total",
      info.slice(0, 120)
    );
    check(
      !/Not active|not available|streamed/i.test(info),
      "and no longer calls the default destination inactive or a stream to holders",
      info.slice(0, 120)
    );
    check(!/on top/i.test(info), "and never says \"on top\" about the creator's cut");
    const rowSrc = stripComments(
      readFileSync(join(ROOT, "src/components/launchpad/TerminalTokenRow.tsx"), "utf8")
    );
    check(
      /Cashback:\s*BADGE_INFO\.cashback/.test(rowSrc),
      "and TerminalTokenRow's FEATURE_INFO.Cashback is that sentence, not a private copy"
    );
    // The create form: the card is SELECTABLE and the DEFAULT. This used to pin
    // `disabled` + `on={false}` on the card (the feature was refused at the
    // control, not only at submit). Inverted deliberately: the card is the
    // destination radio's default option, so it must be live and must be the
    // state the radio starts in.
    const form = stripComments(
      readFileSync(join(ROOT, "src/components/launchpad/LaunchCreateInline.tsx"), "utf8")
    );
    // ⚠️ BOUNDED TO THE CARD, NOT 600 CHARACTERS FORWARD (the lesson stands):
    // slice from this card's title to where the NEXT card begins, so the span
    // is exactly one element and cannot borrow an attribute from a neighbour.
    const cashStart = form.indexOf('title="Cash back"');
    const nextCard = form.indexOf("<FeatureToggleCard", cashStart);
    const cashCard =
      cashStart < 0 ? "" : form.slice(cashStart, nextCard > cashStart ? nextCard : cashStart + 1200);
    check(cashCard.length > 0, "the Cash back destination card was found");
    // ⚠️ THE ATTRIBUTE, NOT THE WORD (the lesson stands): the attribute sits
    // alone on its line; prose never does.
    check(
      !/^\s*disabled\s*$/m.test(cashCard),
      "the Cash back card is SELECTABLE — no `disabled` attribute"
    );
    check(
      !/on=\{false\}/.test(cashCard) && /on=\{cashback\}/.test(cashCard),
      "and its state is the live destination (`on={cashback}`), not pinned off"
    );
    check(
      /onToggle=\{\(\) => setDestination\("cashback"\)\}/.test(cashCard),
      "and picking it sets the ONE destination (D1 radio), not a standalone boolean"
    );
    // The card's subtitle, read from the card (positive, scoped — as before).
    const subtitle = /subtitle="([^"]*)"/.exec(cashCard)?.[1] ?? "";
    check(subtitle.length > 0, "the Cash back card's subtitle was found");
    check(
      /route to traders/i.test(subtitle),
      "and it says creator fees route to traders",
      subtitle
    );
    check(
      !/not available|no program pays|disabled/i.test(cashCard),
      "and the card no longer calls the feature unavailable"
    );
    check(!/on top/i.test(cashCard), "and the card never says \"on top\"");
    // ⚠️ THE CREATE PATH, PINNED (2026-10-11). The card promises traders the
    // creator leg; the promise is kept only if a Cash back pick reaches
    // createCashbackLaunch. A ternary collapsed back to `gold ? Gold :
    // createLaunch` mints a PLAIN market that pays its creator while the badge
    // says otherwise — and every contract test stays green, because the
    // contracts are right. So the form's dispatch, the hook it calls and the
    // signature the curve declares are pinned together.
    const formSrc = stripComments(
      readFileSync(join(ROOT, "src/components/launchpad/LaunchCreateInline.tsx"), "utf8")
    );
    check(
      /const res = gold\s*\?\s*await evmLaunch\.createGoldLaunch\([\s\S]*?\)\s*:\s*cashback\s*\?\s*await evmLaunch\.createCashbackLaunch\(name\.trim\(\), ticker\.toUpperCase\(\), delaySeconds\)\s*:\s*await evmLaunch\.createLaunch\(/.test(
        formSrc
      ),
      "submitRobinhood sends a Cash back pick to createCashbackLaunch — never through createLaunch"
    );
    const hookSrc = stripComments(readFileSync(join(ROOT, "src/lib/evm/useEvmLaunch.ts"), "utf8"));
    check(
      /name: "createCashbackLaunch",\s*stateMutability: "nonpayable",\s*inputs: \[\s*\{ name: "name_", type: "string" \},\s*\{ name: "symbol_", type: "string" \},\s*\{ name: "delaySeconds", type: "uint32" \},\s*\]/.test(
        hookSrc
      ) &&
        /functionName: "createCashbackLaunch",\s*args: \[name, symbol, delaySeconds\]/.test(hookSrc) &&
        /return \{ createLaunch, createCashbackLaunch, createGoldLaunch, setLaunchReferral \};/.test(hookSrc),
      "and useEvmLaunch encodes createCashbackLaunch(string,string,uint32) — the selector the curve declares — and exports it"
    );
    const curveForPath = stripComments(readFileSync(join(ROOT, "contracts/evm/SigmaBondingCurve.sol"), "utf8"));
    check(
      /function createCashbackLaunch\(string calldata name_, string calldata symbol_, uint32 delaySeconds\)/.test(curveForPath),
      "and the curve declares exactly that signature"
    );
    // DEFAULT ON: the destination radio starts at Cashback.
    check(
      /useState<FeeDestination>\(\s*"cashback"\s*\)/.test(form),
      "and the destination radio's initial state is \"cashback\" — default on"
    );
    // The form still owns a Marketing card; "minted on top of the curve supply"
    // is about SUPPLY and is allowed (spec §6.2). Fee lines are not: any "on
    // top" on a line that also talks about a fee or a percentage is a claim
    // about the creator's cut, and that claim is false.
    const feeOnTop = form
      .split("\n")
      .filter((ln) => /on top/i.test(ln) && /fee|%|creator/i.test(ln) && !/supply/i.test(ln));
    check(
      feeOnTop.length === 0,
      "and no fee line in the create form says \"on top\"",
      feeOnTop.map((l) => l.trim().slice(0, 100)).join(" | ")
    );
    // The master vocabulary block is the one most likely to be copied from.
    // ⚠️ RAW, NOT STRIPPED. The vocabulary block IS a comment, so checking it
    // against stripComments'd source tests text that has already been deleted —
    // the check passed no matter what the block said. This is the same mistake
    // the "one-wei shortfall stated" check made earlier this session: a claim
    // about prose cannot be verified against source with the prose removed.
    const feesRawSrc = readFileSync(join(ROOT, "src/lib/launchpad/fees.ts"), "utf8");
    // ⚠️ THE PARAGRAPH, AND THE POSITIVE CLAIM.
    // Two wrong versions before this one. The first sliced
    // `0 .. indexOf("THE CLIFF")` — copied from the curve-parity gate, where
    // that span IS the block in question; here "THE CLIFF" is at line 25 and
    // the cashback paragraph at line 75, so it ended fifty lines short and
    // passed whatever the paragraph said. The second banned "0.45%" file-wide
    // and failed on CORRECT source: 0.45% is a legitimate example in the
    // formatter docs at :384, and the corrected paragraph QUOTES the old wrong
    // text in order to repudiate it. A blocklist over prose that discusses its
    // own history cannot work — assert what the block must SAY.
    // ⚠️ THE SECTION, DELIMITED — NOT 1000 CHARACTERS OF IT. The third version
    // of this scope was `slice(cashIdx, cashIdx + 1000)`. Measured: the section
    // runs 780 characters from the `Cashback` line to the next blank box rule, so
    // the slice OVER-read by 220 into the on-chain-enforcement section. Over-
    // reading is the safe direction for the negation below — it can only catch
    // more — but the number is a standing bet on the prose's length, and this file
    // is the one that declares itself the source of truth, so the paragraph is the
    // most likely in the repo to grow. At 1000 characters the negation silently
    // stops covering the tail, which is where a reintroduced claim would sit.
    //
    // A box section ends at its next blank rule. That is the real delimiter, so
    // use it, and when there is no rule after the heading, fail rather than
    // guess: unterminated is its own outcome, not a short paragraph.
    const cashIdx = feesRawSrc.indexOf("Cashback");
    const cashLineStart = cashIdx < 0 ? -1 : feesRawSrc.lastIndexOf("\n", cashIdx) + 1;
    const cashRule =
      cashIdx < 0
        ? -1
        : (() => {
            const re = /\n\s*\/\/\s*║\s+║/g;
            re.lastIndex = cashIdx;
            return re.exec(feesRawSrc)?.index ?? -1;
          })();
    const cashPara = cashIdx < 0 || cashRule < 0 ? "" : feesRawSrc.slice(cashLineStart, cashRule);
    check(cashPara.length > 0, "fees.ts's cashback paragraph was found");
    check(
      cashIdx < 0 || cashRule > 0,
      "and its section is delimited by a following rule — not truncated at a character count",
      "the `Cashback` heading has no blank box rule after it; the section could not be bounded, " +
        "so the claims below would have been judged on a guess"
    );
    // ⚠️ INVERTED WITH THE PREMISE (2026-10-11). This required "NOT IMPLEMENTED"
    // and banned the redirect being described as live. The redirect IS live on
    // EVM, and the paragraph must say exactly what moves: the creator's leg, to
    // the trader — and what does not: Sigma's leg and the LP leg. It must never
    // describe the rebate as coming out of Sigma's leg (the design that was
    // considered and rejected the same day).
    check(
      !/NOT IMPLEMENTED/.test(cashPara),
      "and no longer says cashback is not implemented"
    );
    check(
      /redirected to the trader/i.test(cashPara) && /Sigma'?s leg and the LP leg are untouched/i.test(cashPara),
      "and states the shape outright: the creator's leg is redirected to the trader; Sigma's leg and the LP leg are untouched",
      cashPara.slice(0, 160)
    );
    check(
      !/(?:slice of|out of|from|funded by) Sigma'?s (?:leg|share|40|60)/i.test(cashPara) && /creator'?s leg/i.test(cashPara),
      "and never describes the rebate as carved from Sigma's leg — it is the creator's leg",
      (cashPara.match(/.{0,60}Sigma'?s (?:leg|share).{0,30}/i) ?? [""])[0].trim()
    );
    // ⚠️ THE WHOLE FILE, NOT A 1000-CHARACTER WINDOW. The window closed around
    // line 100, and the two sentences the next author of a fee surface reads —
    // computeTradeFeesForTier's own docblock and its option's docstring — still
    // said "creator → cashback when on" and "redirects the creator's share to
    // traders", present tense, three lines above code that does neither.
    // The whole file, as before — but the claim to forbid changed sides: no
    // docblock may say the toggle "moves nothing" or that "no program pays"
    // cashback any more, and none may say the rebate comes out of Sigma's leg.
    const staleClaims =
      feesRawSrc.match(
        /cashback toggle moves nothing|no program pays cashback|nothing implements cashback|(?:slice of|out of|funded from) Sigma'?s (?:leg|share)/gi
      ) ?? [];
    check(
      staleClaims.length === 0,
      "and no docblock anywhere in fees.ts still says the redirect is inert, unpaid, or Sigma-funded",
      staleClaims.join(" | ")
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
