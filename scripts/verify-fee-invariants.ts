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
  CROSS_CHAIN_BANDS,
  FEE_TIERS,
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

function splitSum(t: FeeTier): number {
  return t.split.creator + t.split.referral + t.split.house + t.split.lp;
}

function main() {
  console.log("\nFee invariants\n");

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
    // Founder-locked 2026-09-06. Changed together with
    // programs/sigma-launchpad/src/constants.rs and its split_trade_fee, in the
    // same commit — which is what this pin exists to force.
    bonding: { total: 130, creator: 50, referral: 10, house: 50, lp: 20 },
    // Robinhood / EVM. Different split, same total — deliberate, not drift.
    // ⚠️ THE COMMENT SAID "Enforced on chain by SigmaBondingCurve.sol" AND
    // NOTHING READ THAT FILE. Every other tier here is anchored to a constant
    // the chain actually enforces — bonding to constants.rs, the DEX legs to
    // SigmaPool.sol via solConst — and bonding_evm was pinned only against this
    // table. Editing fees.ts and this line together, in one commit, moved the
    // published EVM split away from what the contract charges and the gate
    // exited 0. The anchor is section 2b below; the comment is now true.
    bonding_evm: { total: 130, creator: 60, referral: 10, house: 40, lp: 20 },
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
    // On an absent referrer the leg folds to house; on a SELF-REFERRAL it
    // returns to the creator it was carved from, so the trader gains nothing.
    dex_evm: { total: 130, creator: 60, referral: 10, house: 40, lp: 20 },
    dex_standard: { total: 130, creator: 40, referral: 10, house: 60, lp: 20 },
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
    ["TREASURY_FEE_BPS", b.split.house],
    ["LP_FEE_BPS", b.split.lp],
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
      check(
        t.split.creator === evmChain.creator,
        `bonding_evm creator ${t.split.creator} == CREATOR_FEE_BPS ${evmChain.creator}`
      );
      check(t.split.lp === evmChain.lp, `bonding_evm lp ${t.split.lp} == LP_FEE_BPS ${evmChain.lp}`);
      check(
        t.split.house === evmChain.house,
        `bonding_evm house ${t.split.house} == TREASURY_FEE_BPS ${evmChain.house}`
      );
      // ⚠️ THIS WAS PINNED AS AN ABSENCE AND IS NOW PINNED AS A VALUE.
      // It used to assert `solConst(CURVE_SOL, "REFERRAL_FEE_BPS") === null` —
      // that the contract declared no such constant at all. SigmaBondingCurve
      // now declares REFERRAL_FEE_BPS = 10 and pays claimable[referrer] per
      // trade, so the old check asserted the opposite of the truth. An absence
      // pin cannot simply be renumbered; it has to be inverted, or it goes on
      // defending a design that no longer exists.
      check(
        t.split.referral === evmChain.referral,
        `bonding_evm referral ${t.split.referral} == REFERRAL_FEE_BPS ${evmChain.referral}`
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
    check(onChain.creator === t.split.creator, `  creator ${t.split.creator} == CREATOR_FEE_BPS ${onChain.creator}`);
    check(onChain.lp === t.split.lp, `  lp ${t.split.lp} == LP_FEE_BPS ${onChain.lp}`);
    check(
      onChain.house === t.split.house,
      `  house ${t.split.house} == HOUSE_FEE_BPS ${onChain.house} (net of the referral carve-out)`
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
  // 1.30% fee the Solana program splits 50/10/20/50 — the legs would not sum to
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
  check(
    creatorFeeLabelFor("robinhood") === "0.60%" && creatorFeeLabelFor("solana") === "0.50%",
    `creatorFeeLabelFor: solana ${creatorFeeLabelFor("solana")} / robinhood ${creatorFeeLabelFor("robinhood")}`
  );
  check(
    platformFeeLabelFor("robinhood") === "0.40%" && platformFeeLabelFor("solana") === "0.60%",
    `platformFeeLabelFor: solana ${platformFeeLabelFor("solana")} / robinhood ${platformFeeLabelFor("robinhood")}`
  );

  // ── 4c. CASHBACK IMPLEMENTS NOTHING ON CHAIN, SO NOTHING IS PROMISED FOR IT ──
  // The fee breakdown used to zero the creator leg and re-label it "Cashback"
  // whenever a coin's toggle was on. No program pays one — so the trader was
  // told 0.50% came back to them, the Creator row was dropped from the popover
  // entirely (rows filter on `bps > 0`), and on chain their 0.50% went to the
  // creator exactly as before. Both halves of that breakdown were false, and
  // the only guard was a check in the browser.
  //
  // ⚠️ UPDATED DELIBERATELY (docs/TOKEN_CONTRACTS_SPEC.md §6.2, 2026-10-03).
  // The PREMISE stays — no program or contract implements cashback, and the
  // fee breakdown never moves the creator leg — because Cashback is now the
  // plain-token DEFAULT destination: the creator leg routes to the creator,
  // which is what the launchpad and DEX already do when nothing redirects it.
  // What CHANGED is everything that pinned the old "not available" product
  // state: the metadata route no longer refuses the flag, the create card is
  // selectable and the radio's default, and the copy says where the creator
  // leg goes rather than that nothing pays it. Those checks are inverted
  // below, not deleted, so the new truths are pinned as firmly as the old.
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
    const paying = programFiles.filter((f) => /cashback/i.test(readFileSync(join(ROOT, f), "utf8")));
    check(
      paying.length === 0,
      "no program or contract implements cashback — the premise of every check below",
      paying.join(", ")
    );
    const feesSrc2 = stripComments(readFileSync(join(ROOT, "src/lib/launchpad/fees.ts"), "utf8"));
    check(
      /const cashbackApplies = false;/.test(feesSrc2),
      "and the fee breakdown does not move the creator's leg to it"
    );
    // The creator leg must survive the toggle. Executed, not grepped: this is
    // the number the popover prints.
    const withToggle = computeTradeFeesForTier(FEE_TIERS.bonding, {
      hasReferrer: true,
      cashbackEnabled: true,
    });
    check(
      withToggle.recipients.creator === FEE_TIERS.bonding.split.creator,
      `the creator leg survives the cashback toggle (${withToggle.recipients.creator} bps)`
    );
    check(
      withToggle.recipients.cashback === 0,
      `and no cashback leg is shown (${withToggle.recipients.cashback} bps)`
    );
    // ── The write path ACCEPTS the flag now (spec §1.1) ──
    // This used to pin a refusal: `if (body.cashback) { issues.push(…) }` in
    // the metadata route, found by brace balance. The refusal is retired by
    // docs/TOKEN_CONTRACTS_SPEC.md §1.1 — Cashback is the plain-token
    // DEFAULT, the creator leg routing to the creator, implementing nothing on
    // chain — so the route records the flag like any other destination and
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
    // The popover copy is where a trader reads what a trade costs them.
    // ⚠️ POSITIVE PINS, AS BEFORE — a blocklist of phrases loses to the next
    // phrasing. The copy must say where the creator leg GOES (to the creator)
    // and name the total it comes out of (1.3%); it must not say the feature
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
      /route to the creator/i.test(info) && /\$\{TRADE_FEE_LABEL\}/.test(info),
      "and it says creator fees route to the creator, out of the (fees.ts-labelled) total",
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
      /route to (you|the creator)/i.test(subtitle),
      "and it says creator fees route to the creator",
      subtitle
    );
    check(
      !/not available|no program pays|disabled/i.test(cashCard),
      "and the card no longer calls the feature unavailable"
    );
    check(!/on top/i.test(cashCard), "and the card never says \"on top\"");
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
    check(
      /NOT IMPLEMENTED/.test(cashPara),
      "and it states outright that cashback is not implemented"
    );
    check(
      !/is redirected to traders/i.test(cashPara),
      "and makes no present-tense claim that the creator's leg is redirected",
      (cashPara.match(/.{0,70}is redirected to traders.{0,30}/i) ?? [""])[0].trim()
    );
    // ⚠️ THE WHOLE FILE, NOT A 1000-CHARACTER WINDOW. The window closed around
    // line 100, and the two sentences the next author of a fee surface reads —
    // computeTradeFeesForTier's own docblock and its option's docstring — still
    // said "creator → cashback when on" and "redirects the creator's share to
    // traders", present tense, three lines above code that does neither.
    const redirectClaims =
      feesRawSrc.match(
        /creator → cashback when on|redirects the creator'?s share to traders|creator'?s (?:share|leg) (?:is |goes )?(?:redirected )?to traders/gi
      ) ?? [];
    check(
      redirectClaims.length === 0,
      "and no docblock anywhere in fees.ts still describes the redirect as live",
      redirectClaims.join(" | ")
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
