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

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  computeCrossChainFeeMicroUsd,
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
// the ORIGINAL, 3oh7iNom…). Verifying the mirror against the fork meant this
// guard certified a split the deployed program did not implement — the exact
// failure its own section header warns about ("the program decides, and a UI
// quoting a different number is lying about the price").
const LAUNCHPAD_RS = join(ROOT, "programs/sigma-launchpad/src/constants.rs");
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
    // Enforced on chain by contracts/evm/SigmaBondingCurve.sol.
    bonding_evm: { total: 130, creator: 70, referral: 0, house: 40, lp: 20 },
    // Robinhood AMM. Same total and same LP share as dex_standard; Solana's
    // referral leg folded into house because EVM has no referral programme.
    dex_evm: { total: 125, creator: 35, referral: 0, house: 65, lp: 25 },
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
    for (const c of ["ethereum", "base", "bsc", "hyperevm", "robinhood"] as const) {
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
    const REACHABLE = new Set<string>();
    for (const chain of ["solana", "robinhood"] as const) {
      for (const graduated of [false, true]) {
        for (const mc of [0, 1_000_000, 20_000_000, 200_000_000]) {
          for (const isPlatformLaunch of [true, false]) {
            REACHABLE.add(
              resolveFeeTier({ chain, graduated, marketCapUsd: mc, isPlatformLaunch }).id
            );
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
      for (const graduated of [false, true]) {
        for (const mc of [0, 1_000_000, 20_000_000, 200_000_000]) {
          platformOnly.add(
            resolveFeeTier({ chain, graduated, marketCapUsd: mc, isPlatformLaunch: true }).id
          );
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
        `  and NEVER for a platform launch, whatever the chain or market cap`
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
    check(onChain.creator === t.split.creator, `  creator ${t.split.creator} == CREATOR_FEE_BPS ${onChain.creator}`);
    check(onChain.lp === t.split.lp, `  lp ${t.split.lp} == LP_FEE_BPS ${onChain.lp}`);
    check(
      onChain.house === t.split.house,
      `  house ${t.split.house} == HOUSE_FEE_BPS ${onChain.house} (EVM has no referral leg)`
    );
    check(
      t.split.referral === 0,
      "  and dex_evm carries NO referral leg, matching a contract that has none"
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
      "and initializeConfig is passed it, not a literal"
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
    creatorFeeLabelFor("robinhood") === "0.70%" && creatorFeeLabelFor("solana") === "0.50%",
    `creatorFeeLabelFor: solana ${creatorFeeLabelFor("solana")} / robinhood ${creatorFeeLabelFor("robinhood")}`
  );
  check(
    platformFeeLabelFor("robinhood") === "0.40%" && platformFeeLabelFor("solana") === "0.60%",
    `platformFeeLabelFor: solana ${platformFeeLabelFor("solana")} / robinhood ${platformFeeLabelFor("robinhood")}`
  );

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
  check(
    CROSS_CHAIN_BANDS.length === EXPECTED_BANDS.length,
    `cross-chain: ${CROSS_CHAIN_BANDS.length} bands == ${EXPECTED_BANDS.length}`
  );
  EXPECTED_BANDS.forEach((e, i) => {
    const b = CROSS_CHAIN_BANDS[i];
    if (!b) return;
    check(
      b.upToMicroUsd === e.upTo &&
        b.flatMicroUsd === e.flat &&
        b.bps === e.bps,
      `cross-chain band ${i}: upTo=${b.upToMicroUsd} flat=${b.flatMicroUsd} bps=${b.bps}`
    );
  });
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
    check(
      referred === plain - (plain * 10n) / 100n,
      `and by exactly 10% (${referred} == ${plain} - 10%)`
    );
  }

  // ── 6. NO CLIFFS ──
  // The subtle property, and the one a future edit is most likely to break. A
  // schedule whose rate drops at a boundary without a flat bridge creates a
  // step where trading slightly MORE costs LESS — during design, 1% to $100
  // then 0.5% above meant $100 cost $1.00 and $101 cost $0.505. This evaluates
  // the real function either side of every breakpoint and refuses a step.
  console.log("");
  const BOUNDARIES = [5_000_000n, 47_500_000n, 190_000_000n];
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
    const probes: bigint[] = [];
    for (let usd = 1n; usd <= 500_000_000n; usd = usd < 1_000_000n ? usd * 10n : (usd * 104n) / 100n) {
      probes.push(usd);
    }
    // Every declared boundary, and a cent either side of it, on top of the sweep.
    for (const b of BOUNDARIES) probes.push(b - 10_000n, b, b + 10_000n);
    probes.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    check(probes.length > 150, `monotonicity sweep covers ${probes.length} notionals`);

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
