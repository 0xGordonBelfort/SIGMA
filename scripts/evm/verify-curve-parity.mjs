#!/usr/bin/env node
// Prove the Solidity curve is a faithful mirror of the Rust curve.
//
// WHAT THIS ACTUALLY PROVES, AND WHAT IT DOES NOT
//   It does NOT execute the Solidity. It re-implements both constant sets in
//   exact integer arithmetic (BigInt, same floor/ceil semantics as each source)
//   and asserts the properties that make the two curves the same curve:
//
//     1. THE EXHAUSTION INVARIANT. The Rust constants are not independent:
//        with vs=30, vt=1.073e9, graduating at 85 of real reserve puts
//        virtual_sol at 115, and k/115 leaves exactly CURVE_TOKENS sold. If
//        that identity does not hold, the curve either graduates with unsold
//        curve tokens or exhausts before the threshold. Both sources must
//        satisfy it.
//
//     2. QUOTE-SCALE INVARIANCE. Scaling the quote denomination by any factor f
//        (which is exactly what initVirtualQuote does on EVM) leaves the TOKEN
//        amounts bit-identical, because tokens_out depends only on the ratio
//        quoteForCurve/virtualQuote. This is the formal reason the two chains
//        can graduate at DIFFERENT native amounts — 85 SOL on Solana, 4.2 ETH
//        on Robinhood — and still be the same curve: the graduation point is
//        each chain's own reference venue (Pump.fun, Pons), while the shape,
//        the token amounts and every seed invariant are identical.
//
//     3. ROUNDING DIRECTION. buyTokensOut floors; quoteInForTokens ceils and is
//        its exact inverse (re-buying the returned quote must yield at least
//        the requested tokens). curve.rs:36-43 says this asymmetry is
//        load-bearing; here it is checked rather than asserted.
//
//   A live-network test of the deployed bytecode is still required and is
//   blocked on a funded deployer key. This is the strongest claim available
//   without one.
//
// Usage: node scripts/evm/verify-curve-parity.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ONE stripper for every gate — see scripts/lib/strip-comments.mjs. This file
// also carried an UNGUARDED `//` strip (no `[^:]`), so a future `https://` in
// the Rust it reads would have deleted the rest of that line — and the deletion
// would have made the negative check below PASS.
import { stripComments } from "../lib/strip-comments.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const BPS = 10_000n;

// ── Solana, from programs/sigma-launchpad/src/constants.rs ──────────────────
const SOL = {
  label: "Solana (lamports / 6-dec token)",
  initVirtualQuote: 30n * 1_000_000_000n, // :17  30 SOL
  initVirtualToken: 1_073_000_000n * 1_000_000n, // :18  1.073e15
  curveTokens: 793_100_000n * 1_000_000n, // :20  7.931e14
  totalSupply: 1_000_000_000n * 1_000_000n, // :13  1e15
  graduation: 85n * 1_000_000_000n, // :26  85 SOL
};

/**
 * ⚠️ THE ROBINHOOD GRADUATION POINT — 4.2 ETH, NATIVE, FOUNDER-LOCKED.
 * Mirrors PONS, the EVM reference venue, exactly as Solana's 85 SOL mirrors
 * PUMP.FUN. The numbers differ because the reference venues differ; neither is
 * a conversion of the other, and equalising the dollar raise across chains is
 * explicitly not the goal.
 *
 * The scale below was 1.107 ETH — derived from a $7,800 USD target chosen to
 * equal 85 SOL in dollars, at a $2,487 ETH reference typed at a command line.
 * Both the basis and the drift risk are gone: the target is native, and the
 * scale is derived from it here exactly as deploy-launchpad.ts derives it.
 */
const EVM_GRADUATION_TARGET_WEI = 4_200_000_000_000_000_000n; // 4.2 ETH
const EVM_INIT_VIRTUAL_QUOTE = (EVM_GRADUATION_TARGET_WEI * 30n) / 85n;

// ── EVM, from contracts/evm/SigmaBondingCurve.sol ───────────────────────────
// initVirtualQuote is a deploy parameter; graduation is derived at 85/30.
function evmConstants(initVirtualQuoteWei) {
  return {
    label: `EVM (wei / 18-dec token), quote scale ${initVirtualQuoteWei}`,
    initVirtualQuote: initVirtualQuoteWei,
    initVirtualToken: 1_073_000_000n * 10n ** 18n,
    curveTokens: 793_100_000n * 10n ** 18n,
    totalSupply: 1_000_000_000n * 10n ** 18n,
    graduation: (initVirtualQuoteWei * 85n) / 30n,
  };
}

// ── Math, mirroring curve.rs / SigmaBondingCurve.sol exactly ────────────────
const buyTokensOut = (vs, vt, q) => vt - (vs * vt) / (vs + q); // floor
const sellQuoteOut = (vs, vt, t) => vs - (vs * vt) / (vt + t); // floor
const feeCut = (amount, bps) => (amount * bps) / BPS; // floor
const ceilDiv = (a, b) => (a + b - 1n) / b;
const quoteInForTokens = (vs, vt, out) => ceilDiv(vs * vt, vt - out) - vs; // ceil
const grossUp = (net, bps) => ceilDiv(net * BPS, BPS - bps); // ceil

let failures = 0;
/** Boolean assertion. `check` below compares NUMBERS with a tolerance; passing
 *  a boolean to it silently compares `true` against a string and reports NaN,
 *  which is how the vocabulary section first "failed" on checks that were
 *  actually fine. Two shapes, two helpers. */
const ok = (cond, name, detail) => {
  if (!cond) failures += 1;
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `\n        ${detail}` : ""}`);
  return cond;
};
const check = (name, actual, expected, tolerance = 0n) => {
  const diff = actual > expected ? actual - expected : expected - actual;
  const ok = diff <= tolerance;
  if (!ok) failures += 1;
  const detail = ok ? "" : `\n      got      ${actual}\n      expected ${expected}\n      diff     ${diff}`;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail}`);
  return ok;
};

// ── 1. Exhaustion invariant, both chains ────────────────────────────────────
// Tokens sold when the curve's real reserve reaches the graduation threshold.
// Note real reserves accumulate the POST-FEE amount (lib.rs:345), which is why
// virtual_quote at graduation is exactly init + graduation.
function soldAtGraduation(c) {
  return buyTokensOut(c.initVirtualQuote, c.initVirtualToken, c.graduation);
}

console.log("\n1. EXHAUSTION INVARIANT — curve sells exactly CURVE_TOKENS by graduation");
// 793,086,957 vs the declared 793,100,000: the constants are round numbers, so
// the identity holds to ~13k tokens in 1.073e9, i.e. 0.0016%. Tolerance is set
// to that real gap rather than zero, and is asserted identically on both chains
// so neither can drift from the other.
const SOL_TOLERANCE = 20_000n * 1_000_000n; // 20k tokens, 6-dec
const EVM_TOLERANCE = 20_000n * 10n ** 18n; // 20k tokens, 18-dec
check(`${SOL.label}: sold at graduation ~= CURVE_TOKENS`, soldAtGraduation(SOL), SOL.curveTokens, SOL_TOLERANCE);

const evm1 = evmConstants(30n * 10n ** 18n); // literal 30-ETH scale
check(`${evm1.label}: sold at graduation ~= CURVE_TOKENS`, soldAtGraduation(evm1), evm1.curveTokens, EVM_TOLERANCE);

// ── 2. Quote-scale invariance ───────────────────────────────────────────────
console.log("\n2. QUOTE-SCALE INVARIANCE — token amounts identical under any quote scale");
const scales = [
  ["1.482 ETH (the 4.2 ETH Pons graduation point)", EVM_INIT_VIRTUAL_QUOTE],
  ["30 ETH (a deliberately different scale)", 30n * 10n ** 18n],
  ["0.05 ETH (a deliberately tiny scale)", 50_000_000_000_000_000n],
];
const reference = soldAtGraduation(evmConstants(scales[0][1]));
for (const [label, scale] of scales) {
  const c = evmConstants(scale);
  // Same proportion of the curve sold, to within the integer floor.
  check(`sold at graduation is scale-invariant — ${label}`, soldAtGraduation(c), reference, EVM_TOLERANCE);
}

// ── 3. Rounding direction: the inverse must never under-deliver ─────────────
console.log("\n3. ROUNDING — quoteInForTokens is a safe inverse of buyTokensOut");
{
  const c = evmConstants(EVM_INIT_VIRTUAL_QUOTE);
  let worst = 0n;
  let underDelivered = 0;
  for (let i = 1n; i <= 64n; i += 1n) {
    const target = (c.curveTokens * i) / 100n;
    if (target === 0n) continue;
    const needed = quoteInForTokens(c.initVirtualQuote, c.initVirtualToken, target);
    const got = buyTokensOut(c.initVirtualQuote, c.initVirtualToken, needed);
    if (got < target) underDelivered += 1;
    const over = got - target;
    if (over > worst) worst = over;
  }
  check("no target under-delivers across 64 fill sizes", BigInt(underDelivered), 0n);
  console.log(`        worst over-delivery: ${worst} base units (must be small and positive)`);
}

// ── 4. Fee split sums to the total (the defect Solana has today) ────────────
console.log("\n4. FEE SPLIT — legs sum to the declared total");
// ⚠️ PARSED, NOT COPIED. These were script-local literals, so the check read
// `70n + 20n + 40n === 130n` — true by arithmetic, with neither source file
// opened. Changing CREATOR_FEE_BPS in the Solidity or the Rust could not have
// failed it. verify-fee-invariants.ts warns about exactly this ("rather than
// pin to copied literals, which drift silently, this PARSES the Rust") and this
// file did the thing that warning describes.
const solBps = (src, name) =>
  BigInt((src.match(new RegExp(`uint16 public constant ${name} = ([\\d_]+);`)) ?? [])[1]?.replace(/_/g, "") ?? "-1");
const rustBps = (src, name) =>
  BigInt((src.match(new RegExp(`pub const ${name}: u16 = ([\\d_]+);`)) ?? [])[1]?.replace(/_/g, "") ?? "-1");

const evmCurveSrc = fs.readFileSync(path.join(ROOT_DIR, "contracts/evm/SigmaBondingCurve.sol"), "utf8");
const rustConstsSrc = fs.readFileSync(path.join(ROOT_DIR, "programs/sigma-launchpad/src/constants.rs"), "utf8");

const EVM_SPLIT = {
  creator: solBps(evmCurveSrc, "CREATOR_FEE_BPS"),
  lp: solBps(evmCurveSrc, "LP_FEE_BPS"),
  treasury: solBps(evmCurveSrc, "TREASURY_FEE_BPS"),
  total: solBps(evmCurveSrc, "TRADE_FEE_BPS"),
};
for (const [k, v] of Object.entries(EVM_SPLIT)) {
  ok(v >= 0n, `EVM ${k} bps was parsed out of SigmaBondingCurve.sol (${v})`);
}
check("EVM creator+lp+treasury == TRADE_FEE_BPS", EVM_SPLIT.creator + EVM_SPLIT.lp + EVM_SPLIT.treasury, EVM_SPLIT.total);
const SOLANA_SPLIT = {
  creator: rustBps(rustConstsSrc, "CREATOR_FEE_BPS"),
  referral: rustBps(rustConstsSrc, "REFERRAL_FEE_BPS"),
  lp: rustBps(rustConstsSrc, "LP_FEE_BPS"),
  treasury: rustBps(rustConstsSrc, "TREASURY_FEE_BPS"),
  total: rustBps(rustConstsSrc, "TRADE_FEE_BPS"),
};
for (const [k, v] of Object.entries(SOLANA_SPLIT)) {
  ok(v >= 0n, `Solana ${k} bps was parsed out of constants.rs (${v})`);
}
check(
  "Solana creator+referral+lp+treasury == TRADE_FEE_BPS",
  SOLANA_SPLIT.creator + SOLANA_SPLIT.referral + SOLANA_SPLIT.lp + SOLANA_SPLIT.treasury,
  SOLANA_SPLIT.total
);

// Rounding dust: the contract computes creator and lp, then gives treasury the
// remainder, so no wei can be stranded. Prove it over a sweep of fee sizes.
console.log("\n5. FEE ROUTING — no wei stranded by integer division");
{
  // ⚠️ THE PROPERTY IS IN THE CONTRACT, NOT IN THIS LOOP.
  // This computed treasury as `fee - creator - lp` LOCALLY and then asserted
  // creator + lp + treasury === fee, which is true by algebra for any inputs —
  // it stayed green with all three legs set to zero. Changing _routeFee to
  // divide independently (`treasuryCut = fee * TREASURY_FEE_BPS / TRADE_FEE_BPS`),
  // which is precisely the stranding this section names, could not fail it.
  //
  // So: read the contract, require the remainder form, and only then sweep.
  const routeFee =
    stripComments(evmCurveSrc).match(/function _routeFee\([\s\S]*?\n    \}/)?.[0] ?? "";
  ok(routeFee.length > 0, "_routeFee() was found in SigmaBondingCurve.sol");
  ok(
    /uint256 treasuryCut = fee - creatorCut - lpCut;/.test(routeFee),
    "the LAST leg is the REMAINDER, so integer division cannot strand a wei"
  );
  ok(
    !/treasuryCut = \(fee \* TREASURY_FEE_BPS\)/.test(routeFee),
    "and is not computed by an independent division, which would"
  );
  let stranded = 0;
  for (let fee = 1n; fee <= 5_000n; fee += 7n) {
    const creator = (fee * EVM_SPLIT.creator) / EVM_SPLIT.total;
    const lp = (fee * EVM_SPLIT.lp) / EVM_SPLIT.total;
    const treasury = fee - creator - lp;
    if (creator + lp + treasury !== fee) stranded += 1;
    if (treasury < 0n) stranded += 1;
  }
  check("and the parsed bps never make the remainder negative", BigInt(stranded), 0n);
}

// ── 6. Snipe tax decay ──────────────────────────────────────────────────────
console.log("\n6. SNIPE TAX — 99% opening, halving per second, zero at the window");
// ⚠️ THE CONSTANTS COME FROM THE CONTRACT. This lambda hard-coded 9_900 and 3,
// then asserted itself against 9900/4950/2475/0 — `check(f(0), 9900)` where the
// 9900 is the literal inside f. Changing SNIPE_TAX_OPENING_BPS could not fail
// it.
const SNIPE_OPENING = solBps(evmCurveSrc, "SNIPE_TAX_OPENING_BPS");
const SNIPE_WINDOW = BigInt(
  (evmCurveSrc.match(/uint(?:32|64) public constant SNIPE_TAX_WINDOW = (\d+)/) ?? [])[1] ?? "-1"
);
ok(SNIPE_OPENING === 9_900n, `the opening tax is 99% as documented (${SNIPE_OPENING} bps)`);
ok(SNIPE_WINDOW === 3n, `and the window is 3 seconds (${SNIPE_WINDOW})`);
const snipeTaxBps = (elapsed) =>
  elapsed >= SNIPE_WINDOW ? 0n : SNIPE_OPENING >> elapsed;
check("t=0s -> 9900 bps", snipeTaxBps(0n), 9_900n);
check("t=1s -> 4950 bps", snipeTaxBps(1n), 4_950n);
check("t=2s -> 2475 bps", snipeTaxBps(2n), 2_475n);
check("t=3s -> 0 bps (hard cutoff)", snipeTaxBps(3n), 0n);
check("t=60s -> 0 bps", snipeTaxBps(60n), 0n);

// ── 7. SEED EQUIVALENCE — both chains build the same pool from the curve ──
// ── 6b. GRADUATION POINTS — each chain's own reference venue ────────────────
// ── 5b. THE SNIPE TAX FOLLOWS THE CHARGE, NOT THE SEND ────────────────────
console.log("\n5b. SNIPE TAX — levied on what was executed, not what was sent");
{
  const curveSrc = stripComments(evmCurveSrc, ".sol");
  const buyBody =
    curveSrc.match(/function buy\(address token, uint256 minTokensOut\) external payable nonReentrant \{[\s\S]*?\n    \}/)?.[0] ?? "";
  ok(buyBody.length > 0, "buy() was found, to scope the checks below");
  ok(
    /uint256 executedGross = taxBps == 0 \? charged : grossUp\(charged, taxBps\);/.test(buyBody),
    "the clamp re-derives the executed GROSS from the charge"
  );
  ok(
    /snipeTax = executedGross - charged;/.test(buyBody),
    "and the tax is the difference, so refunded wei carry none"
  );
  ok(
    /refund = msg\.value - executedGross;/.test(buyBody) && !/refund = afterTax - charged;/.test(buyBody),
    "and the refund returns the untaxed remainder of msg.value, not of afterTax"
  );
}

console.log("\n6b. GRADUATION POINTS — Pump.fun on Solana, Pons on Robinhood");
{
  const deploySrc = stripComments(
    fs.readFileSync(path.join(ROOT_DIR, "scripts/evm/deploy-launchpad.ts"), "utf8")
  );
  const target = BigInt(
    (deploySrc.match(/const GRADUATION_TARGET_WEI = ([\d_]+)n;/) ?? [])[1]?.replace(/_/g, "") ?? "-1"
  );
  ok(
    target === EVM_GRADUATION_TARGET_WEI,
    `the deploy script's Robinhood target is 4.2 ETH (${target} wei)`
  );
  // ⚠️ AND IT MUST NOT GO BACK TO BEING A DOLLAR FIGURE. It was derived as
  // `graduationUsd / ethUsd`, which made an immutable on-chain constant depend
  // on a price typed at the command line and encoded "equal dollar raises
  // across chains" as the goal.
  ok(
    !/graduationUsd|GRADUATION_USD/.test(deploySrc),
    "and is NOT derived from a USD target"
  );
  ok(
    /GRADUATION_TARGET_WEI \* CURVE_VIRTUAL_NUM\) \/ CURVE_GRADUATION_NUM/.test(deploySrc),
    "the quote scale is derived from that native target as target * 30 / 85"
  );

  // Solana's stays a token-count invariant read from the Rust, never a dollar
  // figure and never derived from the EVM side.
  const rustConsts = fs.readFileSync(
    path.join(ROOT_DIR, "programs/sigma-launchpad/src/constants.rs"),
    "utf8"
  );
  const gradExpr = (rustConsts.match(/GRADUATION_SOL_THRESHOLD: u64 = ([^;]+);/) ?? [])[1] ?? "";
  ok(gradExpr.length > 0, "GRADUATION_SOL_THRESHOLD was found in constants.rs");
  // It is written as `85 * 1_000_000_000`, so it has to be EVALUATED. Matching
  // the first integer read 85 lamports and compared it against 85 SOL.
  const gradSol = gradExpr
    ? BigInt(Function(`"use strict";return (${gradExpr.replace(/_/g, "")})`)())
    : -1n;
  ok(gradSol === SOL.graduation, `Solana still graduates at 85 SOL (${gradSol} lamports)`);
  ok(
    ((EVM_INIT_VIRTUAL_QUOTE * 85n) / 30n) <= EVM_GRADUATION_TARGET_WEI &&
      ((EVM_INIT_VIRTUAL_QUOTE * 85n) / 30n) > EVM_GRADUATION_TARGET_WEI - 10n,
    "and the derived EVM scale lands on the target (126e18 is not divisible by 85, so within a wei)"
  );
}

console.log("\n7. SEED EQUIVALENCE — no external seed, same composition both chains");
{
  // The pool is built ONLY from what the curve collected. Expressed as a
  // formula both programs must satisfy:
  //     seedQuote  = raised - graduationFee + accruedLpReserve
  //     seedTokens = TOTAL_SUPPLY - CURVE_TOKENS      (the reserved allocation)
  // No creator deposit, no protocol top-up, no third term.
  const solReserved = SOL.totalSupply - SOL.curveTokens;
  const evm = evmConstants(EVM_INIT_VIRTUAL_QUOTE);
  const evmReserved = evm.totalSupply - evm.curveTokens;
  // Same FRACTION of supply on both chains — the denominations differ, the
  // shape must not.
  ok(
    (solReserved * 10n ** 9n) / SOL.totalSupply === (evmReserved * 10n ** 9n) / evm.totalSupply,
    "reserved-token fraction is identical on both chains",
    `solana ${(solReserved * 10000n) / SOL.totalSupply} bps vs evm ${(evmReserved * 10000n) / evm.totalSupply} bps`
  );
  ok(
    (solReserved * 10000n) / SOL.totalSupply === 2069n,
    `reserved allocation is 20.69% of supply (${(solReserved * 10000n) / SOL.totalSupply} bps)`
  );

  // ⚠️ READ THE SOURCE, DO NOT RESTATE THE FORMULA.
  // This previously computed `raised - 0 + lp` and asserted it equalled
  // `raised + lp` — true by arithmetic regardless of what either program does,
  // so a third term added to the real seed would have passed. Assert against
  // the actual graduate() bodies instead.
  const rustGraduate = stripComments(
    fs.readFileSync(path.join(ROOT_DIR, "programs/sigma-launchpad/src/lib.rs"), "utf8"),
    ".rs"
  );
  ok(
    /let lp_sol = raised\s*\n?\s*\.checked_sub\(grad_fee\)[\s\S]{0,120}?\.checked_add\(accrued_lp\)/.test(
      rustGraduate
    ),
    "Rust: lp_sol = raised - grad_fee + accrued_lp, and nothing else"
  );
  ok(
    !/lp_sol\s*=\s*[\s\S]{0,200}?(deposit|top_?up|subsid)/i.test(rustGraduate),
    "Rust: no deposit, top-up or subsidy term in the seed"
  );
  const solGraduate = fs
    .readFileSync(path.join(ROOT_DIR, "contracts/evm/SigmaBondingCurve.sol"), "utf8")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  // Extract graduate()'s ACTUAL lpQuote expression and compare its TERMS, so a
  // third term fails instead of being swallowed by an `||` fallback that
  // matched a prefix of the same line.
  const lpQuoteExpr = solGraduate.match(/uint256 lpQuote = ([^;]+);/)?.[1]?.replace(/\s+/g, " ").trim();
  ok(
    lpQuoteExpr === "raised - gradFee + m.lpFeeReserve" ||
      lpQuoteExpr === "raised - gradFee + heldLp",
    "Solidity: lpQuote = raise - graduationFee + accrued LP reserve, and nothing else",
    `found: ${lpQuoteExpr ?? "(no lpQuote assignment)"}`
  );
  // The donation guard belongs to the POOL, not the curve — this previously
  // grepped the curve for a pool variable, so it could never fail whatever
  // either contract did.
  const poolSrc = fs
    .readFileSync(path.join(ROOT_DIR, "contracts/evm/SigmaPool.sol"), "utf8")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  ok(
    /uint256 quote = expectedQuote;/.test(poolSrc) && /uint256 tokens = expectedTokens;/.test(poolSrc),
    "Solidity: the pool's seed reserves come from the launchpad's arguments"
  );
  ok(
    !/reserveQuote = address\(this\)\.balance|reserveToken = IERC20\(token\)\.balanceOf/.test(poolSrc),
    "Solidity: and NOT from its own balance, so a donation cannot set the price"
  );
}

// ── 8. VOCABULARY — graduation and the cliff are different events ──
console.log("\n8. VOCABULARY — 'graduation' never means the $15M cliff");
{
  const fs2 = fs;
  const feesSrc = fs2.readFileSync(path.join(ROOT_DIR, "src/lib/launchpad/fees.ts"), "utf8");
  ok(/GRADUATION\s+the bonding curve hands off to the DEX pool/.test(feesSrc),
    "fees.ts defines GRADUATION as the curve -> pool handoff");
  ok(/THE CLIFF\s+a \$15M MARKET CAP threshold/.test(feesSrc),
    "fees.ts defines THE CLIFF as the $15M market-cap threshold");
  ok(/CLIFF_MARKET_CAP_USD/.test(feesSrc),
    "the threshold has a canonical name that says what it is");

  // The conflation to catch: a sentence that calls the 15M threshold a
  // graduation. "graduated ... $15M" is fine (the cliff IS post-graduation);
  // "graduates at $15M" is not.
  const CONFLATION = /graduat\w*\s+(at|to|on)\s+\$?15[m,]/i;
  const scanned = [
    "src/lib/launchpad/fees.ts",
    "src/lib/referralProgram.ts",
    "src/components/launchpad/TerminalTokenRow.tsx",
    "contracts/evm/SigmaPool.sol",
    "contracts/evm/SigmaBondingCurve.sol",
  ];
  for (const f of scanned) {
    const src = fs2.readFileSync(path.join(ROOT_DIR, f), "utf8");
    const hit = src.match(CONFLATION);
    ok(!hit, `${f}: never says a token "graduates at $15M"`, hit ? `matched: ${hit[0]}` : undefined);
  }
}

console.log(
  failures === 0
    ? "\nAll curve-parity checks passed.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
