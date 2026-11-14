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
import { readSolResolved } from "../lib/sol-libs.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const BPS = 10_000n;

// ── THE SOURCES, READ — NOT CITED ───────────────────────────────────────────
// ⚠️ EVERY CONSTANT BELOW USED TO BE A SCRIPT LITERAL WITH A LINE CITATION.
// `SOL` carried `:17 :18 :20 :13 :26` into constants.rs and `evmConstants`
// hardcoded initVirtualToken / curveTokens / totalSupply — and neither source
// was opened for them (constants.rs was parsed only for fee bps in section 4;
// SigmaBondingCurve.sol not until line 181). So sections 1-3 compared the
// gate's own copy of the curve against the gate's own copy of the curve, and
// changing INIT_VIRTUAL_TOKEN in either program would not have moved a single
// check. That is the same compare-a-value-to-itself hole this branch already
// found in the attestation root.
//
// The constants are now PARSED from the real files, and the literals below are
// kept as the EXPECTED values so a drift is reported as a disagreement rather
// than silently adopted.
// ⚠️ STRIPPED AT THE READ, NOT AT THE CALL SITES.
// Both of these were RAW. Every parser in this file is downstream of them —
// rustConst, solidityConst, solBps, rustBps, evmCurveSrc and the snipe-window
// match — and `String.match` returns the FIRST hit, so a commented-out
// declaration earlier in either file ANSWERS the check while the live constant
// below it goes unread. That is the "a regex a comment can answer" defect §6b
// documents at length; §6b had been given the stripped read and the file's
// other five parsers had not. One fix here covers all of them, and there is no
// second raw binding left for the next one to be written against.
const RUST_CONSTS_PATH = path.join(ROOT_DIR, "programs/sigma-launchpad/src/constants.rs");
const CURVE_SOL_PATH = path.join(ROOT_DIR, "contracts/evm/SigmaBondingCurve.sol");
const rustConstsSrc = stripComments(fs.readFileSync(RUST_CONSTS_PATH, "utf8"), ".rs");
// Library aliases (`= SigmaFeeSplit.X;`) resolved to the literal the library
// declares — the one number the bytecode is compiled from (scripts/lib/sol-libs.mjs).
const solidityCurveSrc = stripComments(readSolResolved(CURVE_SOL_PATH), ".sol");
// ⚠️ THE ARITHMETIC LIVES IN THE LIBRARIES NOW (per-token split, stage 1). The
// fee legs, the split cuts and the Golden Hour waiver are SigmaFeeSplit; the
// snipe schedule, the chain step and the clamped-fill pricing are
// SigmaCurveMath. Each body check below reads the library for the formula AND
// the venue for the call that uses it — a venue that re-derived a leg locally
// instead would fail the call check, and a library that changed the formula
// would fail the body check.
const FEE_LIB_PATH = path.join(ROOT_DIR, "contracts/evm/SigmaFeeSplit.sol");
const CURVE_MATH_PATH = path.join(ROOT_DIR, "contracts/evm/SigmaCurveMath.sol");
const feeLibSrc = stripComments(fs.readFileSync(FEE_LIB_PATH, "utf8"), ".sol");
const curveMathSrc = stripComments(fs.readFileSync(CURVE_MATH_PATH, "utf8"), ".sol");
const libFn = (src, name) => src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n    \\}`))?.[0] ?? "";
// fees.ts is read RAW on purpose: §6c and §8 both assert things about its
// COMMENT prose (the vocabulary block), which stripping would delete. One
// binding, so the two sections cannot end up reading different files.
const FEES_TS_PATH = path.join(ROOT_DIR, "src/lib/launchpad/fees.ts");
const feesRaw = fs.readFileSync(FEES_TS_PATH, "utf8");

/** `pub const NAME: uNN = <expr>;` where expr is an integer product. */
function rustConst(name) {
  const m = rustConstsSrc.match(new RegExp(`pub const ${name}: u\\d+ = ([^;]+);`));
  if (!m) return null;
  const expr = m[1].replace(/_/g, "").trim();
  if (!/^[\d\s*+]+$/.test(expr)) return null;
  return expr
    .split("+")
    .map((term) => term.split("*").reduce((a, b) => a * BigInt(b.trim()), 1n))
    .reduce((a, b) => a + b, 0n);
}

/** `uint256 public constant NAME = <literal>;` with optional `e18` suffix. */
function solidityConst(name) {
  const m = solidityCurveSrc.match(
    new RegExp(`uint256 public constant ${name} = ([^;]+);`)
  );
  if (!m) return null;
  const raw = m[1].replace(/_/g, "").trim();
  const e = raw.match(/^(\d+)e(\d+)$/);
  if (e) return BigInt(e[1]) * 10n ** BigInt(e[2]);
  if (/^\d+$/.test(raw)) return BigInt(raw);
  return null;
}

// ── Solana, from programs/sigma-launchpad/src/constants.rs ──────────────────
const SOL = {
  label: "Solana (lamports / 6-dec token)",
  initVirtualQuote: 30n * 1_000_000_000n, // :17  30 SOL
  initVirtualToken: 1_073_000_000n * 1_000_000n, // :18  1.073e15
  curveTokens: 793_100_000n * 1_000_000n, // :20  7.931e14
  totalSupply: 1_000_000_000n * 1_000_000n, // :13  1e15
  graduation: 85n * 1_000_000_000n, // :26  85 SOL
};

// The citations above are now CHECKED. A change to constants.rs that this
// script has not been taught about fails here rather than passing unnoticed.
// ⚠️ THE RUST NAME TRAVELS WITH THE VALUE. §0 printed the script's own
// camelCase key — "constants.rs initVirtualQuote = 30000000000" — and
// constants.rs contains no such identifier; it is INIT_VIRTUAL_SOL. A reader
// grepping for the name the gate printed finds nothing, and a message that
// names a symbol the cited file does not contain is a false statement of
// evidence even when the number behind it is right.
const SOL_RUST_NAMES = {
  initVirtualQuote: "INIT_VIRTUAL_SOL",
  initVirtualToken: "INIT_VIRTUAL_TOKEN",
  curveTokens: "CURVE_TOKENS",
  totalSupply: "TOTAL_SUPPLY",
  graduation: "GRADUATION_SOL_THRESHOLD",
};
const SOL_SOURCE = Object.fromEntries(
  Object.entries(SOL_RUST_NAMES).map(([key, rustName]) => [key, rustConst(rustName)])
);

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

console.log("\n0. THE CONSTANTS THIS SCRIPT USES ARE THE ONES THE PROGRAMS DECLARE");
// Without this, sections 1-3 are a closed loop: the gate's own copy of the
// curve, checked against the gate's own copy of the curve. Every literal above
// is now confronted with the source it cites.
for (const [name, expected] of Object.entries(SOL_SOURCE)) {
  const rustName = SOL_RUST_NAMES[name];
  ok(
    expected !== null,
    `constants.rs declares ${rustName} in a form this script can read`
  );
  ok(
    expected !== null && expected === SOL[name],
    `constants.rs ${rustName} = ${expected} matches the value this script uses (${SOL[name]})`
  );
}
for (const [name, key] of [
  ["INIT_VIRTUAL_TOKEN", "initVirtualToken"],
  ["CURVE_TOKENS", "curveTokens"],
  ["TOTAL_SUPPLY", "totalSupply"],
]) {
  const fromSol = solidityConst(name);
  const used = evmConstants(EVM_INIT_VIRTUAL_QUOTE)[key];
  ok(fromSol !== null, `SigmaBondingCurve.sol declares ${name} in a readable form`);
  ok(
    fromSol !== null && fromSol === used,
    `SigmaBondingCurve.sol ${name} = ${fromSol} matches the value this script uses (${used})`
  );
}
// And the 85/30 ratio the EVM derives its graduation from must be the one the
// Solidity declares — not a number this script chose.
{
  const num = solidityConst("GRADUATION_NUM");
  const den = solidityConst("GRADUATION_DEN");
  ok(num === 85n && den === 30n, `GRADUATION_NUM/DEN = ${num}/${den}, as this script assumes`);
  ok(
    SOL_SOURCE.graduation !== null &&
      SOL_SOURCE.initVirtualQuote !== null &&
      SOL_SOURCE.graduation * 30n === SOL_SOURCE.initVirtualQuote * 85n,
    "and Solana's own 85 SOL / 30 SOL is that same ratio — one curve shape, two venues"
  );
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
// ⚠️ THE REFERENCE IS THE FIRST SCALE, so the loop's first pass recomputed the
// identical expression and compared it to itself — one of three iterations
// asserting nothing. The reference is now an INDEPENDENT anchor: CURVE_TOKENS
// as the Solidity declares it, which is what "sold at graduation" is supposed
// to equal in the first place. Every scale is then a real comparison.
const reference = solidityConst("CURVE_TOKENS");
ok(reference !== null, "the scale-invariance anchor comes from the contract, not from scale[0]");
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
  // ⚠️ THE RANGE STOPPED AT 64% OF CURVE_TOKENS, but SigmaBondingCurve calls
  // quoteInForTokens with `tokensOut = m.realTokenReserves` — up to 100%. The
  // sizes that were never exercised are exactly the ones nearest the
  // asymptote, where the ceil/floor pair is tightest. 1..99 now, plus the
  // boundary itself.
  let sizes = 0;
  for (let i = 1n; i <= 99n; i += 1n) {
    const target = (c.curveTokens * i) / 100n;
    if (target === 0n) continue;
    sizes += 1;
    const needed = quoteInForTokens(c.initVirtualQuote, c.initVirtualToken, target);
    const got = buyTokensOut(c.initVirtualQuote, c.initVirtualToken, needed);
    if (got < target) underDelivered += 1;
    const over = got - target;
    if (over > worst) worst = over;
  }
  ok(sizes >= 99, `the sweep exercised ${sizes} fill sizes, up to 99% of the curve`);
  check(`no target under-delivers across ${sizes} fill sizes`, BigInt(underDelivered), 0n);
  // ⚠️ "must be small and positive" WAS STATED IN A console.log AND NEVER
  // ASSERTED. `worst` was accumulated, printed, and passed to nothing — so an
  // over-delivery of any size, including one that hands out free tokens on
  // every buy, printed and passed. The two halves: under-delivery is the
  // `underDelivered` count above, over-delivery is the ceiling below.
  //
  // ⚠️ AND THAT FIX ADDED A CHECK THAT COULD NOT FAIL. `ok(worst >= 0n, "the
  // inverse never under-delivers")` stood here — but `worst` starts at 0n and is
  // only ever raised, so no input makes it negative, and deleting the line
  // changed no exit code. The counter above is what proves that property; a
  // tautology printing the property's name is not a second proof of it.
  // A whole token is 1e18 base units; anything at that scale is a rounding bug,
  // not a rounding remainder.
  ok(
    worst < 10n ** 18n,
    `and the over-delivery stays below one whole token (${worst} < 1e18)`
  );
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

// Both sources are read once, at the top — section 0 needs them to confront the
// curve constants, and this section needs them for the fee bps. Two reads of
// the same file is two chances for one of them to drift to a different path.
const evmCurveSrc = solidityCurveSrc;

// THREE legs on the EVM since the fee-split pivot (docs/fee-split-pivot-
// 2026-10-11.md §6.6). It was four — CREATOR 60 + REFERRAL 10 — while the
// partner's slice was its own constant; the partner's share is now a
// per-launch ratio of the single gross 70 (`splits[token].teamBps`), so the
// constant is RETIRED, not renamed, and its reappearance is checked below.
const EVM_SPLIT = {
  creator: solBps(evmCurveSrc, "CREATOR_FEE_BPS"),
  lp: solBps(evmCurveSrc, "LP_FEE_BPS"),
  treasury: solBps(evmCurveSrc, "TREASURY_FEE_BPS"),
  total: solBps(evmCurveSrc, "TRADE_FEE_BPS"),
};
for (const [k, v] of Object.entries(EVM_SPLIT)) {
  ok(v >= 0n, `EVM ${k} bps was parsed out of SigmaBondingCurve.sol (${v})`);
}
check(
  "EVM creator+lp+treasury == TRADE_FEE_BPS",
  EVM_SPLIT.creator + EVM_SPLIT.lp + EVM_SPLIT.treasury,
  EVM_SPLIT.total
);
ok(
  !/REFERRAL_FEE_BPS/.test(evmCurveSrc),
  "and REFERRAL_FEE_BPS is gone from the Solidity — the team share is the split's, not a constant"
);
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
// ⚠️ THREE LEGS ON BOTH CHAINS NOW. Both charge the same 1.30% and on both the
// creator leg is the thing the launch's split divides (constants.rs LEG_BPS =
// its 50; the EVM's denominator is its 70). constants.rs still declares a
// REFERRAL_FEE_BPS = 10 as a slice INSIDE its 50 (the deployed program's
// `set_launch_referral` reads it), so it must NOT appear beside the leg in a
// sum (50+10+20+60 = 140, the same 10 counted twice). The EVM, undeployed,
// retired its slice constant outright with the pivot.
//
// This mirrors the program's own compile-time assert — constants.rs:147,
// `CREATOR_FEE_BPS + LP_FEE_BPS + TREASURY_FEE_BPS == TRADE_FEE_BPS` — rather
// than inventing a shape the program never asserts. The old four-term EVM form
// was the arithmetic of two retired models in turn: the referral out of SIGMA's
// share with a 50 bps treasury, then §1.6's 60 + 10 spelling of the 70.
check(
  "Solana creator+lp+treasury == TRADE_FEE_BPS (the referral is a slice of the creator)",
  SOLANA_SPLIT.creator + SOLANA_SPLIT.lp + SOLANA_SPLIT.treasury,
  SOLANA_SPLIT.total
);
// The slice is still PINNED, just not as a leg: it has to fit inside the leg it
// is carved from, which is the program's second compile-time assert
// (constants.rs:155) and what makes "a slice of the creator" a checkable claim
// rather than a sentence. Without this, the three-term sum above would stay
// green with REFERRAL_FEE_BPS set to anything at all.
ok(
  SOLANA_SPLIT.referral > 0n && SOLANA_SPLIT.referral < SOLANA_SPLIT.creator,
  `and the Solana referral slice fits inside the creator leg (${SOLANA_SPLIT.referral} < ${SOLANA_SPLIT.creator} bps)`
);
// THE TWO CHAINS' LEGS DIFFER BY DESIGN; THE TOTAL DOES NOT. Each chain's
// creator leg is the figure its OWN declaration spells — on both it is
// CREATOR_FEE_BPS, the whole leg, the split's denominator. Written out so the
// asymmetry is a pinned fact rather than a thing a reader has to re-derive —
// and so a "harmonisation" that moved one chain's leg to look like the other's
// has to come through this check.
const SOL_CREATOR_LEG = SOLANA_SPLIT.creator; // 50 — LEG_BPS on Solana
const EVM_CREATOR_LEG = EVM_SPLIT.creator; // 70 — the gross leg, one constant
check("both chains charge the same 1.30% total", SOLANA_SPLIT.total, EVM_SPLIT.total);
ok(
  SOL_CREATOR_LEG === 50n &&
    SOLANA_SPLIT.treasury === 60n &&
    EVM_CREATOR_LEG === 70n &&
    EVM_SPLIT.treasury === 40n,
  "Solana is creator 50 / LP 20 / Sigma 60; Robinhood is creator 70 / LP 20 / Sigma 40 — same total, different splits",
  `got Solana creator-leg ${SOL_CREATOR_LEG} / Sigma ${SOLANA_SPLIT.treasury}, ` +
    `EVM creator-leg ${EVM_CREATOR_LEG} / Sigma ${EVM_SPLIT.treasury}`
);
// AND ON BOTH CHAINS THE SLICE COMES OUT OF THE CREATOR, NEVER OUT OF SIGMA:
// the leg plus LP plus Sigma is the total with the slice counted ONCE, which is
// false the moment a chain starts funding the referral from the treasury.
check("Solana: creator leg + LP + Sigma == total", SOL_CREATOR_LEG + SOLANA_SPLIT.lp + SOLANA_SPLIT.treasury, SOLANA_SPLIT.total);
check("Robinhood: creator leg + LP + Sigma == total", EVM_CREATOR_LEG + EVM_SPLIT.lp + EVM_SPLIT.treasury, EVM_SPLIT.total);

// Rounding dust: the contract computes the creator leg and lp, then gives
// treasury the remainder, so no wei can be stranded. That ordering is also what
// stops a split share being an ADDITION to the fee — the total cannot grow past
// TRADE_FEE_BPS no matter what the shares do. What makes the split a DIVISION
// OF THE CREATOR LEG rather than merely a bounded set of legs is pinned below:
// the shares are cut from `creatorLeg`, the dev share is the leg's remainder,
// and the treasury remainder is taken BEFORE the split is read. Both are
// proved here, because the sentence is only true if both hold.
console.log("\n5. FEE ROUTING — no wei stranded by integer division; the split divides the leg");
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
  // ⚠️ AND NOTHING MAY REASSIGN IT AFTERWARDS. The declaration alone was
  // matched, so appending `treasuryCut = fee * TREASURY_FEE_BPS / TRADE_FEE_BPS;`
  // — no parentheses, so the sibling negative check missed it too — left the
  // remainder as dead code while the legs stopped summing.
  // ⚠️ AND A COMPOUND ASSIGNMENT IS A REASSIGNMENT. The `=`-only pattern let a
  // `-=` through; widened to every assignment operator.
  const legsFn = libFn(feeLibSrc, "legs");
  const LEGS_CALL = "(uint256 creatorLeg, uint256 lpCut, uint256 treasuryCut) = SigmaFeeSplit.legs(fee);";
  ok(
    !/treasuryCut\s*[-+*/]?=(?!\s*fee - creatorLeg - lpCut)/.test(
      routeFee.replace(LEGS_CALL, "") + legsFn.replace("uint256 treasuryCut = fee - creatorLeg - lpCut;", "")
    ),
    "and treasuryCut is never reassigned after the remainder is taken — compound assignments included (venue and SigmaFeeSplit.legs)"
  );
  ok(
    /uint256 treasuryCut = fee - creatorLeg - lpCut;/.test(legsFn) && routeFee.includes(LEGS_CALL) &&
      !/fee \* (?:CREATOR|LP|TREASURY)_FEE_BPS/.test(routeFee),
    "the LAST leg is the REMAINDER of the fee (SigmaFeeSplit.legs), so integer division cannot strand a wei — and _routeFee takes its legs from there, re-deriving none"
  );
  ok(
    !/treasuryCut = \(fee \* TREASURY_FEE_BPS\)/.test(routeFee),
    "and is not computed by an independent division, which would"
  );
  // ⚠️ THE SPLIT, PINNED — read from STORAGE, never from a trade argument. A
  // per-trade argument could route any share to a wallet the creator never
  // chose; `splits[m.token]` is written once by createLaunchSplit and cannot be
  // passed in. If that line ever became a parameter again, the retired defect
  // would be back with every other check in this section still green.
  ok(
    /LaunchSplit storage s = splits\[m\.token\];/.test(routeFee),
    "the split is read from STORAGE, not taken from a trade argument"
  );
  // The three cuts, as ratios of the LEG — not of the fee. `fee × share / 130`
  // is a different floor at some amounts, and the shares must sum to the leg
  // to the wei: team and holders floored, dev the remainder (T1, dust to the
  // dev). The order is load-bearing: the treasury remainder above is taken
  // from the fee BEFORE any share is cut, so no share can reach it.
  ok(
    /uint256 teamCut = shareOfLeg\(creatorLeg, teamBps\);\s*uint256 holdersCut = shareOfLeg\(creatorLeg, holdersBps\);\s*uint256 devCut = creatorLeg - teamCut - holdersCut;/.test(
      libFn(feeLibSrc, "cuts")
    ) && /\(uint256 teamCut, uint256 holdersCut, uint256 devCut\) =\s*SigmaFeeSplit\.cuts\(creatorLeg, s\.teamBps, s\.holdersBps\);/.test(routeFee),
    "team and holders are floored shares OF THE LEG and the dev share is the leg's remainder (SigmaFeeSplit.cuts, called with the STORED split)"
  );
  ok(
    /function shareOfLeg\(uint256 creatorLeg, uint16 share\) internal pure returns \(uint256\) \{\s*return \(creatorLeg \* share\) \/ CREATOR_FEE_BPS;\s*\}/.test(
      feeLibSrc
    ),
    "and a share is leg × bps / CREATOR_FEE_BPS — one formula (SigmaFeeSplit.shareOfLeg), read by cuts and holdersCutOf alike"
  );
  // The three destinations, by name. A team credit to anything but the split's
  // wallet, a holders credit to anything but the token, a dev credit to
  // anything but creator-or-vault — each is a redirect by another spelling.
  ok(
    /if \(teamCut > 0\) \{\s*claimable\[s\.teamWallet\] \+= teamCut;\s*\}/.test(routeFee),
    "the team share is credited to the split's team wallet"
  );
  ok(
    /goldRefund = _goldWaived\(m\.token, fee\);\s*if \(goldRefund == 0 && holdersCut > 0\) \{\s*claimable\[m\.token\] \+= holdersCut;\s*\}/.test(
      routeFee
    ),
    "the holders share is credited to the TOKEN, or waived inside the hour — and it is the only share the hour touches"
  );
  ok(
    /if \(devCut > 0\) \{\s*claimable\[m\.bigRed == address\(0\) \? m\.creator : m\.bigRed\] \+= devCut;\s*\}/.test(
      routeFee
    ),
    "and the dev share goes to the creator, or to the Big Red vault when one is attached (O3: the vault takes the dev share only)"
  );
  // ⚠️ THE HOUR WAIVES THE HOLDERS CUT ONLY (O4). `_goldWaived` must compute
  // exactly `_routeFee`'s holdersCut — same leg, same share, same floors — or
  // the refund and the skipped credit disagree by a wei and the ledger drifts.
  const goldWaived =
    stripComments(evmCurveSrc).match(/function _goldWaived\([\s\S]*?\n    \}/)?.[0] ?? "";
  ok(
    /uint16 holdersBps = splits\[token\]\.holdersBps;/.test(goldWaived) &&
      /return SigmaFeeSplit\.holdersCutOf\(fee, holdersBps\);/.test(goldWaived) &&
      /return shareOfLeg\(\(fee \* CREATOR_FEE_BPS\) \/ TRADE_FEE_BPS, holdersBps\);/.test(libFn(feeLibSrc, "holdersCutOf")),
    "and _goldWaived is the holders share of the leg by the same two floors — the whole-leg waiver is retired"
  );
  ok(
    !/REFERRAL_FEE_BPS|referralCut|referralWallet|isCashback|isGold\[/.test(routeFee),
    "and nothing of the retired referral slice, Cashback or the isGold bit survives in the splitter"
  );
  // The sweep: the four canonical splits over a range of fees. Conservation on
  // each; Sigma's remainder IDENTICAL across splits — the property a share
  // leaking into the remainder violates.
  const SPLITS = [
    [10n, 20n, 40n],
    [0n, 70n, 0n],
    [35n, 35n, 0n],
    [0n, 0n, 70n],
  ];
  let stranded = 0;
  let houseMoved = 0;
  let legBroken = 0;
  for (let fee = 1n; fee <= 5_000n; fee += 7n) {
    const leg = (fee * EVM_SPLIT.creator) / EVM_SPLIT.total;
    const lp = (fee * EVM_SPLIT.lp) / EVM_SPLIT.total;
    const treasury = fee - leg - lp;
    if (treasury < 0n || leg + lp + treasury !== fee) stranded += 1;
    let treasuryOf = null;
    for (const [team, , holders] of SPLITS) {
      const teamCut = (leg * team) / EVM_SPLIT.creator;
      const holdersCut = (leg * holders) / EVM_SPLIT.creator;
      const devCut = leg - teamCut - holdersCut;
      if (devCut < 0n || teamCut + holdersCut + devCut !== leg) legBroken += 1;
      if (treasuryOf === null) treasuryOf = treasury;
      else if (treasuryOf !== treasury) houseMoved += 1;
    }
  }
  check("and the parsed bps never make the remainder negative", BigInt(stranded), 0n);
  check("and the three shares reconstitute the leg under every canonical split", BigInt(legBroken), 0n);
  check(
    "and Sigma's remainder is IDENTICAL across the splits — the split moves money only inside the creator leg",
    BigInt(houseMoved),
    0n
  );
}
// ── 6. Snipe tax decay ──────────────────────────────────────────────────────
console.log("\n6. SNIPE TAX — 99% opening, halving per second, zero at the window");
// ⚠️ THE CONSTANTS COME FROM THE CONTRACT. This lambda hard-coded 9_900 and 3,
// then asserted itself against 9900/4950/2475/0 — `check(f(0), 9900)` where the
// 9900 is the literal inside f. Changing SNIPE_TAX_OPENING_BPS could not fail
// it.
const SNIPE_OPENING = solBps(evmCurveSrc, "SNIPE_TAX_OPENING_BPS");
// ⚠️ THE UNIT WAS OUTSIDE THE CAPTURE. `= (\d+)` reads the 3 from
// `3 seconds` and from `3 minutes` alike — so widening the window to 3 minutes
// left the gate asserting "the window is 3 seconds" while a buy at t=3s paid
// 1237 bps instead of 0. Capture the unit and convert.
const SNIPE_WINDOW_MATCH = evmCurveSrc.match(
  /uint(?:32|64) public constant SNIPE_TAX_WINDOW = (\d+)\s*(seconds|minutes|hours|days)?;/
);
const SNIPE_UNIT_SECONDS = { seconds: 1n, minutes: 60n, hours: 3600n, days: 86400n };
const SNIPE_WINDOW = SNIPE_WINDOW_MATCH
  ? BigInt(SNIPE_WINDOW_MATCH[1]) * (SNIPE_UNIT_SECONDS[SNIPE_WINDOW_MATCH[2] ?? "seconds"] ?? 1n)
  : -1n;
ok(!!SNIPE_WINDOW_MATCH, "SNIPE_TAX_WINDOW was found with its time unit");
ok(
  (SNIPE_WINDOW_MATCH?.[2] ?? "seconds") === "seconds",
  `and it is declared in SECONDS (got ${SNIPE_WINDOW_MATCH?.[2] ?? "no unit"})`
);
ok(SNIPE_OPENING === 9_900n, `the opening tax is 99% as documented (${SNIPE_OPENING} bps)`);
ok(SNIPE_WINDOW === 3n, `and the window is 3 seconds (${SNIPE_WINDOW}s after unit conversion)`);
// ⚠️ AND THE THIRD CONSTANT. "Halving per second" was the hard-coded
// `>> elapsed` in this lambda: SNIPE_TAX_HALF_LIFE was read nowhere in scripts/
// or src/, so `SNIPE_TAX_HALF_LIFE = 3 seconds` made the contract charge 99% at
// t=1s and t=2s while this printed 4950 and 2475 and passed. Two of three
// constants bound, and the third regenerated the claim.
const SNIPE_HALF_LIFE_MATCH = stripComments(evmCurveSrc, ".sol").match(
  /uint(?:32|64) public constant SNIPE_TAX_HALF_LIFE = (\d+)\s*(seconds|minutes|hours|days)?;/
);
const SNIPE_HALF_LIFE = SNIPE_HALF_LIFE_MATCH
  ? BigInt(SNIPE_HALF_LIFE_MATCH[1]) * (SNIPE_UNIT_SECONDS[SNIPE_HALF_LIFE_MATCH[2] ?? "seconds"] ?? 1n)
  : -1n;
ok(!!SNIPE_HALF_LIFE_MATCH, "SNIPE_TAX_HALF_LIFE was found with its time unit");
ok(SNIPE_HALF_LIFE === 1n, `and the tax halves every 1 second as documented (${SNIPE_HALF_LIFE}s)`);
// The constants are only half the formula: the contract must USE them the way
// this model does. BY SOURCE — the harnesses execute it.
const snipeFn =
  stripComments(evmCurveSrc, ".sol").match(/function snipeTaxBps\([\s\S]*?\n    \}/)?.[0] ?? "";
// 2026-11-04 (parity E1): the tier length is HALF_LIFE x the chain's
// `snipeTaxStep` (12 on Ethereum, 2 on Base, 1 elsewhere — the Solana
// schedule). The model below is the step-1 case; the per-chain step is pinned
// against chainTargets.ts in §6d and executed by test/evm/ParityFixes.t.sol.
// The schedule is SigmaCurveMath.snipeTaxBps(elapsed, step); the venue's
// public view passes its own immutable step.
const snipeLibFn = libFn(curveMathSrc, "snipeTaxBps");
ok(
  /return SigmaCurveMath\.snipeTaxBps\(elapsed, snipeTaxStep\);/.test(snipeFn) &&
    /if \(elapsed >= SNIPE_TAX_WINDOW \* step\) return 0;/.test(snipeLibFn) &&
    /uint256 halvings = elapsed \/ \(SNIPE_TAX_HALF_LIFE \* step\);/.test(snipeLibFn) &&
    /SNIPE_TAX_OPENING_BPS\) >> halvings\)/.test(snipeLibFn),
  "and snipeTaxBps computes OPENING >> (elapsed / (HALF_LIFE x step)), zero from WINDOW x step on"
);
const snipeTaxBps = (elapsed) =>
  elapsed >= SNIPE_WINDOW
    ? 0n
    : SNIPE_HALF_LIFE > 0n
      ? SNIPE_OPENING >> (elapsed / SNIPE_HALF_LIFE)
      : -1n;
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
    // ⚠️ ANCHOR ON buy( AND ON THE FUNCTION'S OWN CLOSING BRACE, NOTHING ELSE.
    // This hardcoded the whole single-line signature — `buy(address token,
    // uint256 minTokensOut) external payable nonReentrant {` — so adding the
    // referrer parameter, which Solidity style then spread over four lines,
    // matched nothing. The extraction returned EMPTY and the length guard on
    // the next line CAUGHT it — that is the check that went red, and it is how
    // the break was found at all. The three body checks below would have gone
    // vacuous on "" had that guard not been there; it was, so they did not.
    // A signature is the wrong thing to pin here: this section is about the
    // BODY, and pinning the signature is what made a reformat able to blind it.
    // Match the name, skip whatever the parameters and modifiers are, and stop
    // at the first brace closed at function indent. The signature is pinned
    // separately just below, so loosening this leaves no arity unguarded.
    // ⚠️ `_buy`, NOT `buy` — AND THE RENAME IS WHY THE GUARD BELOW GREW TEETH.
    // `buy` became a three-line wrapper when `launchAndBuy` needed the same
    // arithmetic (one body, two entry points: taxed and untaxed). The extraction
    // still matched `function buy(`, still returned a non-empty string, and the
    // length guard still passed — over a wrapper containing none of the clamp
    // logic the three checks below assert. Three checks went red rather than
    // vacuous only because they were specific; a looser one would have passed.
    //
    // So: anchor on the function that HOLDS the arithmetic, and make the guard
    // prove it found arithmetic rather than merely found something.
    curveSrc.match(/function _buy\([\s\S]*?\n    \}/)?.[0] ?? "";
  ok(buyBody.length > 0, "_buy() was found, to scope the checks below");
  ok(
    /taxBps/.test(buyBody) && /realTokenReserves/.test(buyBody) && buyBody.length > 1500,
    "and what was found is the BODY, not a wrapper delegating to it",
    `${buyBody.length} chars; a wrapper is ~120 and contains neither taxBps nor realTokenReserves`
  );
  // ⚠️ THE SIGNATURES, PINNED APART FROM THE BODY. The extraction above ignores
  // parameters on purpose, which means nothing there would notice the trailing
  // address being DELETED, or reordered ahead of minTokensOut. sell() had no pin
  // at all anywhere in the repo. Both entry points are named here — the position
  // matters as much as the presence, because a reorder keeps the arity and
  // changes what every caller's third word means.
  //
  // ⚠️ THE PARAMETER IS NAMELESS NOW, AND THAT IS THE POINT.
  // These pinned `address referrer` and went red when §1.6 retired the per-trade
  // referral: the slot survives for ABI and client compatibility, but the name
  // is commented out — `address /* referrer */` — because the curve IGNORES it
  // and a named parameter would read as a promise to honour it. `curveSrc` is
  // comment-stripped, so what is there to match is a bare trailing `address`.
  // Keeping the slot pinned still catches the two breaks this check existed for:
  // deleting it (which silently changes every caller's calldata) and moving it
  // ahead of the amount (which keeps the arity and swaps two arguments).
  ok(
    // `uint256 deadline` follows it since the 2026-11-01 review (EVM-5): the
    // referrer slot is still the THIRD word, after minTokensOut.
    /function buy\(\s*address token,\s*uint256 minTokensOut,\s*address\s*,\s*uint256 deadline\s*\)/.test(curveSrc),
    "buy() still takes the (ignored) referrer slot LAST, after minTokensOut"
  );
  ok(
    /function sell\(\s*address token,\s*uint256 tokensIn,\s*uint256 minQuoteOut,\s*address\s*,\s*uint256 deadline\s*\)/.test(
      curveSrc
    ),
    "and sell() still takes it last too — same arity, same ABI, same splitter"
  );
  // AND THE SLOT IS UNNAMED IN THE SOURCE, which is how a reader of the ABI
  // learns the rule the curve actually follows. A re-named `address referrer`
  // would compile, pass both checks above, and tell every integrator the
  // opposite of §1.6 — so the un-stripped source is checked for the name.
  ok(
    !/function (?:buy|sell)\([^)]*address referrer[^)]*\)/.test(evmCurveSrc),
    "and neither signature NAMES it — the retired per-trade referrer is not re-advertised"
  );
  // The clamp is SigmaCurveMath.priceBuy, shared by _buy and _quoteBuy; _buy
  // must price through it, with the buyer's own tax rate.
  const priceBuyFn = libFn(curveMathSrc, "priceBuy");
  ok(
    /SigmaCurveMath\.priceBuy\(\s*m\.virtualQuote, m\.virtualToken, m\.realTokenReserves, quoteIn, _taxBpsFor\(m, msg\.sender\)\s*\)/.test(buyBody),
    "_buy prices through SigmaCurveMath.priceBuy with the BUYER's tax rate — the one pricing the quote shares"
  );
  ok(
    /uint256 executedGross = taxBps == 0 \? charged : grossUp\(charged, taxBps\);/.test(priceBuyFn),
    "the clamp re-derives the executed GROSS from the charge"
  );
  ok(
    /f\.snipeTax = executedGross - charged;/.test(priceBuyFn),
    "and the tax is the difference, so refunded wei carry none"
  );
  ok(
    // `quoteIn` is the parameter `msg.value` became when the body was extracted so
    // launchAndBuy could reuse it. Same quantity, same assertion: the refund is the
    // untaxed remainder of what the buyer sent, not of the post-tax figure.
    /f\.refund = quoteIn - executedGross;/.test(priceBuyFn) && !/refund = afterTax - charged;/.test(priceBuyFn),
    "and the refund returns the untaxed remainder of the amount in, not of afterTax"
  );
}

console.log("\n6e. THE PER-TOKEN SigmaMarket — the same curve, from the same libraries");
{
  // The market must price, tax and step through the SAME library functions
  // the shared curve does (test/evm/SigmaMarket.t.sol runs both side by side
  // and requires identical state, wei for wei). Pinned by source here so a
  // local re-implementation in the market — the drift this split exists to
  // prevent — fails even before the suite runs.
  const marketSrc = stripComments(fs.readFileSync(path.join(ROOT_DIR, "contracts/evm/SigmaMarket.sol"), "utf8"), ".sol");
  const mBuy = marketSrc.match(/function _buy\([\s\S]*?\n    \}/)?.[0] ?? "";
  ok(
    /SigmaCurveMath\.priceBuy\(\s*virtualQuote, virtualToken, realTokenReserves, quoteIn, snipeTaxBpsFor\(buyer\)\s*\)/.test(mBuy),
    "SigmaMarket._buy prices through SigmaCurveMath.priceBuy with the BUYER's rate (creator exempt via snipeTaxBpsFor)"
  );
  ok(
    /SigmaCurveMath\.snipeTaxBps\(nowTs < tradingStartsAt \? 0 : nowTs - tradingStartsAt, snipeTaxStep\)/.test(marketSrc) &&
      /uint32 step = SigmaCurveMath\.snipeStepFor\(block\.chainid\);/.test(marketSrc),
    "and its snipe tax and chain step are SigmaCurveMath's, anchored to the open"
  );
  ok(
    /SigmaCurveMath\.sellQuoteOut\(virtualQuote, virtualToken, received\)/.test(marketSrc) &&
      /virtualToken = SigmaCurveMath\.INIT_VIRTUAL_TOKEN;/.test(marketSrc) &&
      /realTokenReserves = SigmaCurveMath\.CURVE_TOKENS;/.test(marketSrc) &&
      !/\d[\d_]{3,}e18/.test(marketSrc) && // a token literal (1_073_000_000e18), not PRICE_SCALE 1e18
      !/function (?:buyTokensOut|sellQuoteOut|quoteInForTokens|grossUp|feeCut)\(/.test(marketSrc),
    "and its sell, opening reserves and token constants come from SigmaCurveMath — no curve literal and no copy of the math in the market"
  );
}

console.log("\n7. HAND-WRITTEN CLIENT ABIs MATCH THE CONTRACT'S SIGNATURES");
{
  // ⚠️ THE HOLE THIS CLOSES, AND IT WAS A LIVE ONE FOR THE LENGTH OF ONE COMMIT.
  // E3 added `delaySeconds` to createLaunch. src/lib/evm/useEvmLaunch.ts carries its
  // own LAUNCHPAD_ABI literal and did not follow, and NOTHING caught it:
  //   - TypeScript could not. viem types encodeFunctionData FROM the literal, so the
  //     file was internally consistent and wrong about the world.
  //   - The Market-struct gate could not. It pins the markets() TUPLE across three
  //     consumers, which is why the struct change was caught — but no gate pinned a
  //     FUNCTION signature anywhere.
  //   - The revert would not have said so either. A selector hashes the whole
  //     signature, so the stale four-input spelling (0x4aaffa57) names a function
  //     that does not exist rather than calling the real one (0x2ddcc51a) short. The
  //     call hits the fallback and reverts with NO DATA; the UI shows a bare failure.
  //
  // So: derive each signature from the Solidity, derive it again from every client
  // ABI literal that names the same function, and require the two to agree.
  const SOLIDITY_TO_ABI = { uint: "uint256", int: "int256" };
  const sigFromSolidity = (name) => {
    const m = new RegExp(`function ${name}\\(([\\s\\S]*?)\\)\\s*(external|public)`).exec(
      solidityCurveSrc
    );
    if (!m) {
      // A `public` mapping declares a getter the compiler writes: `splits(address)`
      // for `mapping(address => LaunchSplit) public splits;`. It has a selector
      // like any function, so the client's `splits` entry is compared against
      // the key type exactly as a declared function is against its parameters.
      const pm = new RegExp(`mapping\\((\\w+)\\s*=>\\s*[^;]*?\\)\\s*public\\s+${name};`).exec(
        solidityCurveSrc
      );
      if (pm) return `${name}(${SOLIDITY_TO_ABI[pm[1]] ?? pm[1]})`;
      // A `public` state variable (`bool public paused;`, `address public
      // immutable bigRedFactory;`) declares a no-argument getter the same way.
      const pv = new RegExp(`\\b\\w+\\s+public\\s+(?:immutable\\s+)?${name};`).exec(solidityCurveSrc);
      return pv ? `${name}()` : null;
    }
    const params = m[1]
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const t = p.split(/\s+/)[0];
        return SOLIDITY_TO_ABI[t] ?? t;
      });
    return `${name}(${params.join(",")})`;
  };

  // curveCapabilities.ts carries the three getters the create path reads
  // BEFORE signing (paused / goldFactory / bigRedFactory, audit 2026-10-17
  // high #1); a drift there would make the pre-sign check read the wrong
  // thing and let a doomed launch through, so it is compared like the hook.
  // launchpadSplitsAbi.ts carries the `splits` getter the record route reads
  // back to verify a launch's split before recording it.
  const CLIENT_ABIS = ["src/lib/evm/useEvmLaunch.ts", "src/lib/evm/curveCapabilities.ts", "src/lib/evm/launchpadSplitsAbi.ts"];
  // THE ONE CREATE AND ITS ATOMIC TWIN (fee-split pivot §6.6 / §6.7). The
  // retired entry points — createLaunch, launchAndBuy, createGoldLaunch,
  // createCashbackLaunch, setLaunchReferral — are checked the other way round
  // below: a client that still declares one of them names a selector the curve
  // no longer answers, and a call to it reverts with no data.
  const FUNCTIONS = ["createLaunchSplit", "launchAndBuySplit", "splits"];
  let comparisons = 0;
  for (const f of CLIENT_ABIS) {
    const src = fs.readFileSync(path.join(ROOT_DIR, f), "utf8");
    // ⚠️ EVERY FUNCTION THE CLIENT DECLARES MUST EXIST ON THE CURVE. The loop
    // below compares only the functions THIS gate names, so a stale entry for
    // a retired function — `createLaunch(string,string,uint16,uint256,uint32)`
    // after the pivot — would be compared against nothing and pass. Read the
    // client's own list: each `type: "function"` entry's name must be a
    // function the Solidity still declares.
    // The literal spells `type` before `name` in every entry (and the event's
    // inputs carry their own `name:` keys AFTER the event's), so the non-greedy
    // hop from a function's `type` to the first `name` is the function's own.
    const declaredFns = [...src.matchAll(/type:\s*"function"[\s\S]*?name:\s*"(\w+)"/g)]
      .map((m) => m[1])
      .filter(Boolean);
    const stale = [...new Set(declaredFns)].filter((fn) => sigFromSolidity(fn) === null);
    ok(
      stale.length === 0,
      `  ${f} declares no function the curve has retired (${[...new Set(declaredFns)].length} declared)`,
      `stale: ${stale.join(", ")} — each names a selector the curve no longer answers; the client ABI literal has not followed the pivot (Stream C, §6.7)`
    );
    for (const fn of FUNCTIONS) {
      // Only the functions this client actually declares — a client may legitimately
      // declare a subset, and demanding all of them would fail on correct code.
      const block = new RegExp(
        `name:\\s*"${fn}"[\\s\\S]*?inputs:\\s*\\[([\\s\\S]*?)\\]`
      ).exec(src);
      if (!block) continue;
      const clientTypes = [...block[1].matchAll(/type:\s*"(\w+)"/g)].map((m) => m[1]);
      const clientSig = `${fn}(${clientTypes.join(",")})`;
      const chainSig = sigFromSolidity(fn);
      ok(chainSig !== null, `  ${fn} was found in the Solidity, to compare against`);
      ok(
        clientSig === chainSig,
        `  ${f} declares ${fn} exactly as the contract does`,
        `client "${clientSig}" vs contract "${chainSig}" — different signature means a ` +
          `different SELECTOR, so the call names a function that does not exist and ` +
          `reverts with no data`
      );
      comparisons += 1;
    }
  }
  // ⚠️ NON-VACUITY. Zero comparisons reads exactly like zero mismatches. If the ABI
  // literal is reformatted past the matcher, or the file moves, this section would
  // otherwise go quiet at precisely the moment it stopped working.
  ok(
    comparisons >= 1,
    `  and at least one client ABI was actually compared (${comparisons})`,
    "no client ABI matched the extractor — the client declares none of createLaunchSplit / launchAndBuySplit / splits, so the checks above proved nothing (the ABI literal has not followed the pivot: Stream C, §6.7)"
  );
}

console.log("\n6d. SNIPE-TAX STEP — SigmaCurveMath.snipeStepFor vs chainTargets.ts (review 2026-11-04, E1)");
{
  const sol = stripComments(evmCurveSrc, ".sol");
  // SigmaCurveMath.snipeStepFor since the library extraction; the venue must
  // derive its immutable step from it.
  const fn = libFn(curveMathSrc, "snipeStepFor");
  ok(fn.length > 0 && /snipeTaxStep = SigmaCurveMath\.snipeStepFor\(block\.chainid\);/.test(sol), "SigmaCurveMath.snipeStepFor() was found, and the venue's step is derived from it");
  const stepOf = (id) => {
    for (const m of fn.matchAll(/if \(([^)]*)\) return (\d+);/g)) {
      const ids = [...m[1].matchAll(/chainId == (\d+)/g)].map((x) => Number(x[1]));
      if (ids.includes(id)) return Number(m[2]);
    }
    const dflt = fn.match(/\n\s*return (\d+);\s*\n\s*\}$/)?.[1];
    return dflt ? Number(dflt) : -1;
  };
  const targetsSrc = stripComments(
    fs.readFileSync(path.join(ROOT_DIR, "scripts/evm/chainTargets.ts"), "utf8")
  );
  const entries = [...targetsSrc.matchAll(/key: "([\w-]+)",\s*chainId: (\d+),[\s\S]*?snipeTaxStepSeconds: (\d+),/g)];
  ok(entries.length >= 8, `every deploy target declares snipeTaxStepSeconds (${entries.length} found)`);
  for (const [, key, id, step] of entries) {
    check(`${key} (${id}) step`, BigInt(stepOf(Number(id))), BigInt(step));
  }
  ok(
    /\(\(uint64\(delaySeconds\) \+ step - 1\) \/ step\) \* step/.test(sol),
    "and _openMarket rounds a delayed open UP to a whole step, so the open lands on a block"
  );
}

console.log("\n6b. GRADUATION POINTS — Pump.fun on Solana, Pons on Robinhood");
{
  const deploySrc = stripComments(
    fs.readFileSync(path.join(ROOT_DIR, "scripts/evm/deploy-launchpad.ts"), "utf8")
  );
  // Since the 2026-11-01 review the target is PER CHAIN, in
  // scripts/evm/chainTargets.ts; the deploy script reads the selected entry.
  // Robinhood's entry must still be the literal 4.2 ETH, by name.
  const targetsSrc = stripComments(
    fs.readFileSync(path.join(ROOT_DIR, "scripts/evm/chainTargets.ts"), "utf8")
  );
  const targetOf = (key) => {
    const ident = targetsSrc.match(new RegExp(`(?:^|\\s)"?${key}"?:\\s*\\{[^}]*?graduationTargetWei:\\s*(\\w+)`, "m"))?.[1];
    const lit = ident ? targetsSrc.match(new RegExp(`const ${ident} = ([\\d_]+)n;`))?.[1] : undefined;
    return BigInt(lit?.replace(/_/g, "") ?? "-1");
  };
  const target = targetOf("robinhood");
  ok(
    /const GRADUATION_TARGET_WEI = DEPLOY_TARGET\.graduationTargetWei;/.test(deploySrc),
    "the deploy script takes its graduation target from the selected chain's entry"
  );
  ok(
    target === EVM_GRADUATION_TARGET_WEI,
    `the deploy script's Robinhood target is 4.2 ETH (${target} wei)`
  );
  ok(
    targetOf("ethereum") === EVM_GRADUATION_TARGET_WEI && targetOf("base") === EVM_GRADUATION_TARGET_WEI,
    `and Ethereum and Base are 4.2 ETH too (${targetOf("ethereum")}, ${targetOf("base")} wei)`
  );
  ok(
    targetOf("bsc") === 12_600_000_000_000_000_000n && targetOf("bsc-testnet") === 12_600_000_000_000_000_000n,
    `and BNB Smart Chain is 12.6 BNB (${targetOf("bsc")} wei)`
  );
  // ⚠️ AND IT MUST NOT GO BACK TO BEING A DOLLAR FIGURE. It was derived as
  // `graduationUsd / ethUsd`, which made an immutable on-chain constant depend
  // on a price typed at the command line and encoded "equal dollar raises
  // across chains" as the goal.
  // ⚠️ TWO SPELLINGS IS NOT A BLOCKLIST. Any other name for the same idea —
  // usdTarget, targetUsd, graduationDollars — passed. Ban the SHAPE: no USD
  // quantity may participate in deriving the scale at all.
  ok(
    !/graduationUsd|GRADUATION_USD|usdTarget|targetUsd|graduationDollars/i.test(deploySrc),
    "and is NOT derived from a USD target, under any of its names"
  );
  ok(
    !/const\s+\w*[Ss]cale\w*\s*=\s*[^;]*[Uu]sd/.test(deploySrc),
    "and no USD quantity appears in the scale's own derivation"
  );
  // ⚠️ AND THE DERIVATION MUST BE THE ONE THAT SHIPS. Matching the EXPRESSION
  // anywhere let it be renamed to a dead binding while a second, USD-derived
  // value was passed to the constructor. Bind the name the deploy actually uses.
  ok(
    /const initVirtualQuote =\s*\(GRADUATION_TARGET_WEI \* CURVE_VIRTUAL_NUM\) \/ CURVE_GRADUATION_NUM;/.test(
      deploySrc
    ),
    "the quote scale is derived from that native target as target * 30 / 85"
  );
  // ⚠️ AND THE DEPLOY MUST ACTUALLY PASS IT. Everything above proves a correct
  // binding EXISTS; none of it proves the constructor receives it. A second,
  // USD-derived value passed in the args array left `initVirtualQuote` a dead
  // local and every check here green — which is the exact scenario the comment
  // above says it closed. The args list uses ES shorthand, so bind the
  // identifier at its position in that list.
  // ⚠️ AND AT ITS POSITION — WHICH THE REGEX HERE NEVER ENCODED. It matched
  // the name on its own line anywhere within 400 characters of `args: [`, so
  // swapping initVirtualQuote with minBuyQuote — the constructor's very next
  // parameter — passed while the curve received ~0.033 ETH as its quote scale:
  // graduation near 0.095 ETH instead of 4.2, and a ~1.48 ETH minimum buy. ABI
  // encoding is positional, so compare POSITIONS: the args array split at its
  // top-level commas, against the constructor's own parameter list.
  const deployArgs = (() => {
    const at = deploySrc.indexOf("args: [");
    if (at < 0) return null;
    const parts = [];
    let depth = 0;
    let quote = null;
    let cur = "";
    for (let i = at + "args: ".length; i < deploySrc.length; i += 1) {
      const ch = deploySrc[i];
      if (quote) {
        cur += ch;
        if (ch === "\\") {
          cur += deploySrc[i + 1] ?? "";
          i += 1;
        } else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === "[" || ch === "(" || ch === "{") {
        depth += 1;
        if (depth === 1) continue;
      } else if (ch === "]" || ch === ")" || ch === "}") {
        depth -= 1;
        if (depth === 0) {
          if (cur.trim()) parts.push(cur.trim());
          return parts;
        }
      } else if (ch === "," && depth === 1) {
        parts.push(cur.trim());
        cur = "";
        continue;
      }
      cur += ch;
    }
    return null;
  })();
  const ctorParams = (solidityCurveSrc.match(/constructor\(([\s\S]*?)\)\s*\{/)?.[1] ?? "")
    .split(",")
    .map((p) => p.trim().split(/\s+/).pop())
    .filter(Boolean);
  ok(
    deployArgs !== null && ctorParams.length > 0 && deployArgs.length === ctorParams.length,
    `the deploy passes one argument per constructor parameter (${deployArgs?.length ?? "no args array"} for ${ctorParams.length})`
  );
  for (const [param, local] of [
    ["initVirtualQuote_", "initVirtualQuote"],
    ["minBuyQuote_", "minBuyQuote"],
  ]) {
    const idx = ctorParams.indexOf(param);
    ok(
      idx >= 0 && deployArgs?.[idx] === local,
      `and THAT binding is what the constructor is handed: ${local} at ${param}'s position (index ${idx}, got ${deployArgs?.[idx] ?? "nothing"})`
    );
  }
  // ⚠️ AND NOT REASSIGNED BETWEEN THE TWO. My first version of this check
  // demanded the name appear exactly TWICE and failed on correct source: it
  // legitimately appears five times — the derivation, the round-trip
  // re-derivation, the console line that states the shortfall, and the
  // argument. Counting occurrences was an invented constraint. The property
  // that actually matters is that nothing ASSIGNS to it after the derivation.
  const assignments = (deploySrc.match(/\binitVirtualQuote\s*=[^=]/g) ?? []).length;
  ok(
    assignments === 1,
    `and is assigned exactly once — no value substituted after it is derived (${assignments})`
  );
  // ⚠️ AND THE 30/85 MUST BE 30 AND 85. GW-082: the check matched the
  // IDENTIFIER names, so redefining CURVE_VIRTUAL_NUM to 60n moved graduation
  // to 2.965 ETH with the gate green.
  ok(
    /const CURVE_VIRTUAL_NUM = 30n;/.test(deploySrc) &&
      /const CURVE_GRADUATION_NUM = 85n;/.test(deploySrc),
    "and the two constants in it are 30 and 85, not merely named that"
  );

  // Solana's stays a token-count invariant read from the Rust, never a dollar
  // figure and never derived from the EVM side.
  // ⚠️ STRIPPED. This read the file RAW, and `String.match` returns the FIRST
  // hit — so a commented-out `// legacy: pub const GRADUATION_SOL_THRESHOLD =
  // 85 * 1_000_000_000;` above a live declaration of any other value satisfied
  // the whole check. That is the SEED RULE, defended by a regex a comment can
  // answer.
  // ⚠️ THE READ AT THE TOP OF THIS FILE, NOT A SECOND ONE. The comment at §3
  // states the discipline — "Both sources are read once, at the top… Two reads
  // of the same file is two chances for one of them to drift to a different
  // path" — and this file violated it three times: constants.rs here,
  // SigmaBondingCurve.sol in §7, fees.ts in §8. Pointing this path at a
  // different file left §0 confronting the original and §6b reading the other,
  // with both green. Now there is one binding per file and no second path to
  // drift.
  const rustConsts = rustConstsSrc;
  const gradExpr = (rustConsts.match(/GRADUATION_SOL_THRESHOLD: u64 = ([^;]+);/) ?? [])[1] ?? "";
  ok(gradExpr.length > 0, "GRADUATION_SOL_THRESHOLD was found in constants.rs");
  // It is written as `85 * 1_000_000_000`, so it has to be EVALUATED. Matching
  // the first integer read 85 lamports and compared it against 85 SOL.
  const gradSol = gradExpr
    ? BigInt(Function(`"use strict";return (${gradExpr.replace(/_/g, "")})`)())
    : -1n;
  ok(gradSol === SOL.graduation, `Solana still graduates at 85 SOL (${gradSol} lamports)`);
  // ⚠️ THIS COMPARED THE SCRIPT TO ITSELF. EVM_INIT_VIRTUAL_QUOTE is defined at
  // the top of this file AS `(EVM_GRADUATION_TARGET_WEI * 30n) / 85n`, so
  // multiplying it back by 85/30 is an identity — setting the target to 1n kept
  // it green. Re-derive from the DEPLOY SCRIPT's own parsed target instead, so
  // both operands come from the source under test.
  const deployedScale = (target * 30n) / 85n;
  // ⚠️ AND THE REPLACEMENT FOR THE SELF-COMPARISON WAS ITSELF VACUOUS.
  // The previous predicate was `roundtrip <= target && roundtrip > target - 10n`.
  // For EVERY non-negative integer t, ((t*30)/85*85)/30 lands in [t-3, t] —
  // verified over 200,000 random t plus the edge cases — so both conjuncts hold
  // for any target the parser returns, including 1n. Deleting the check changed
  // nothing on any input, which is the definition of vacuous. The message also
  // said "within a wei" while the predicate allowed ten.
  //
  // The shortfall is a specific number, so assert THAT number. At the locked
  // 4.2 ETH target it is exactly 1 wei; the theoretical maximum over all
  // residues is 3. Pinning the exact value means a changed derivation — 30/85
  // becoming 60/85, or the division reordered — moves it and fails here.
  const roundTrip = (deployedScale * 85n) / 30n;
  const shortfall = target - roundTrip;
  ok(
    shortfall === 1n,
    `and the scale round-trips to its target with the stated ONE wei short (${shortfall} wei)`
  );
  ok(
    deployedScale === EVM_INIT_VIRTUAL_QUOTE,
    "and agrees with the figure the rest of this file reasons about"
  );
  // ⚠️ "STATED, NOT ROUNDED" MEANS THE OPERATOR SEES IT — not that a comment
  // mentions it. My first version grepped the stripped source for the word
  // "shortfall" and failed on correct code: the explanation is a comment, which
  // stripComments removes, and a gate that requires prose is the
  // anchored-on-a-comment defect this pass has been removing all session.
  //
  // The checkable property is that the deploy DERIVES the graduation the
  // contract will actually compute, and PRINTS it beside the target, so the
  // shortfall is visible before signing.
  ok(
    /const derivedGraduationWei =\s*\(initVirtualQuote \* CURVE_GRADUATION_NUM\) \/ CURVE_VIRTUAL_NUM;/.test(
      deploySrc
    ),
    "the deploy re-derives the graduation the CONTRACT will compute"
  );
  ok(
    /console\.log\([^)]*derivedGraduationWei[\s\S]{0,120}?GRADUATION_TARGET_WEI/.test(deploySrc),
    "and prints it beside the target, so the one-wei shortfall is stated rather than rounded away"
  );
}

console.log("\n6c. THE VOCABULARY BLOCK STATES BOTH POINTS, NOT ONE");
{
  // fees.ts opens with a vocabulary block that declares itself the one place
  // other files may take numbers from — and its GRADUATION definition read
  // "85 SOL on Solana; the same point on the same curve on Robinhood." The
  // curve SHAPE is shared; the graduation POINT is not. Robinhood graduates at
  // 4.2 ETH, and the sentence asserted a per-chain number every other authority
  // on this branch contradicts, in the file most likely to be copied from.
  const vocabRaw = feesRaw.slice(0, feesRaw.indexOf("THE CLIFF"));
  ok(vocabRaw.length > 0, "the vocabulary block was found");
  // ⚠️ NORMALISED FIRST. The block is drawn in a box, so its sentences are
  // broken across lines by `║` and padding — which is the only reason the
  // blocklist below used to pass, and means any reflow of the comment would
  // have failed the gate on CORRECT prose. Strip the frame and collapse
  // whitespace so the checks read sentences rather than line fragments.
  const vocab = vocabRaw.replace(/^\s*\/\/\s*║?/gm, " ").replace(/║/g, " ").replace(/\s+/g, " ");
  // ⚠️ AND THE NUMBERS MUST BE TIED TO THEIR CHAINS. This was two independent
  // substring presences — `/85 SOL/ && /4.2 ETH/` — so a block that assigned
  // both numbers to the WRONG chains satisfied it, in the file that declares
  // itself the one place other files may take numbers from.
  ok(
    /85 SOL on Solana/i.test(vocab),
    "and it ties 85 SOL to Solana, not merely mentions both numbers"
  );
  ok(
    /4\.2 ETH on\s+Robinhood/i.test(vocab),
    "and ties 4.2 ETH to Robinhood"
  );
  // ⚠️ A ONE-PHRASE BLOCKLIST CANNOT DO THIS JOB — and this block deliberately
  // QUOTES the wrong phrase in order to repudiate it, so a bare ban is at odds
  // with correct prose. The property that matters is the positive claim: the
  // point is per-chain and derived from nothing else. Any appearance of the old
  // phrase must be accompanied by its repudiation.
  ok(
    /graduation POINT is not/i.test(vocab),
    "and states outright that the graduation POINT is not shared"
  );
  // One alternative, not two: the second was identical to the first once the
  // whitespace above is collapsed, so it could never matter.
  ok(
    /neither is derived from the other or from a dollar figure/i.test(vocab),
    "and that neither point is derived from the other or from a dollar figure"
  );
  // ⚠️ PER USE, NOT PER BLOCK. The exemption was "the repudiation appears
  // somewhere in the block", so one sentence could ASSERT the old phrase while
  // another, anywhere, carried "…was wrong" — the conflation this section exists
  // to catch, excused by proximity. Each OCCURRENCE of the phrase must itself be
  // the thing repudiated: followed, directly, by "was wrong" (or "a mistake", or
  // "incorrect"). Per occurrence, not per sentence — a sentence can both quote
  // the old wording and assert it.
  const oldPhraseUses = [...vocab.matchAll(/same point on the\s*same curve/gi)];
  const unrepudiated = oldPhraseUses.filter(
    (m) => !/^same point on the\s*same curve"?\s*was (?:wrong|a mistake|incorrect)/i.test(vocab.slice(m.index))
  );
  ok(
    unrepudiated.length === 0,
    `and every quotation of the old wording is its repudiation (${oldPhraseUses.length} use(s))`,
    unrepudiated.map((m) => vocab.slice(Math.max(0, m.index - 40), m.index + 60)).join(" | ")
  );
  ok(
    /Pump\.fun/.test(vocab) && /Pons/.test(vocab),
    "and names the reference venue each one mirrors — the reason they differ"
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
  const rustLib = stripComments(
    fs.readFileSync(path.join(ROOT_DIR, "programs/sigma-launchpad/src/lib.rs"), "utf8"),
    ".rs"
  );
  // ⚠️ SCOPED TO graduate(). This used to be the whole of lib.rs, so `migrate`'s
  // own, unrelated `let lp_sol = pool_sol;` (a separate function and a separate
  // binding) counted as a second binding of graduate's lp_sol and failed the
  // "bound once" check on a correct tree. The body runs from `pub fn graduate(`
  // to the next instruction handler; if either marker moves the slice is empty
  // and both checks below fail loudly rather than passing on nothing.
  const graduateStart = rustLib.indexOf("pub fn graduate(");
  const graduateEnd = graduateStart < 0 ? -1 : rustLib.indexOf("\n    pub fn ", graduateStart + 1);
  const rustGraduate = graduateStart < 0 || graduateEnd < 0 ? "" : rustLib.slice(graduateStart, graduateEnd);
  ok(rustGraduate.length > 0, "Rust: graduate() body located for the lp_sol checks", "pub fn graduate( or the next handler not found");
  // ⚠️ "AND NOTHING ELSE" NEEDS THE WHOLE STATEMENT. The positive check here
  // allowed 120 characters between `.checked_sub(grad_fee)` and
  // `.checked_add(accrued_lp)` — 57 more than the real gap — and the negative
  // was a three-word blocklist of the kind this file condemns above. Inserting
  // `.saturating_add(sponsor_seed)` fit inside the slack and matched no word on
  // the list: a third, externally funded term in the pool seed, both checks
  // green. Read the binding to its semicolon and require exactly its terms.
  const lpSolStmt = (rustGraduate.match(/let lp_sol = ([^;]*);/)?.[1] ?? "").replace(/\s+/g, "");
  ok(
    lpSolStmt ===
      "raised.checked_sub(grad_fee).ok_or(LaunchpadError::MathOverflow)?.checked_add(accrued_lp).ok_or(LaunchpadError::MathOverflow)?",
    "Rust: lp_sol = raised - grad_fee + accrued_lp, and nothing else — the whole statement",
    `found: ${lpSolStmt || "(no lp_sol binding)"}`
  );
  ok(
    (rustGraduate.match(/\blp_sol\s*[+\-*/]?=(?!=)/g) ?? []).length === 1,
    "Rust: and lp_sol is bound once, never reassigned before it seeds the pool"
  );
  // ⚠️ AND THE INLINE STRIPPER IS GONE WITH IT. This carried its own one-line
  // comment pass — `.replace(/(^|[^:])\/\/[^\n]*/g, "$1")` — which is exactly
  // the copy scripts/lib/strip-comments.mjs was written to replace: it handles
  // no block comments at all, so a `/* … */` around live code was invisible to
  // it while a `//` inside a string was destroyed.
  const solGraduate = solidityCurveSrc;
  // Extract graduate()'s ACTUAL lpQuote expression and compare its TERMS, so a
  // third term fails instead of being swallowed by an `||` fallback that
  // matched a prefix of the same line.
  //
  // ⚠️ graduate()'S, NOT THE FILE'S FIRST. `String.match` returned the first
  // `uint256 lpQuote = …` anywhere in the contract, and there are two —
  // graduate()'s and _migrateInto()'s. Moving _migrateInto above graduate, a
  // pure reordering, failed this on correct code; a helper above graduate
  // carrying the right expression would have answered it while graduate()
  // itself grew a third term. The read is scoped to the function it names.
  const graduateBody = solGraduate.match(/function graduate\([\s\S]*?\n    \}/)?.[0] ?? "";
  const lpQuoteDecls = [...graduateBody.matchAll(/uint256 lpQuote = ([^;]+);/g)];
  ok(
    graduateBody.length > 0 && lpQuoteDecls.length === 1,
    `graduate() was found, and declares lpQuote exactly once (${lpQuoteDecls.length})`
  );
  const lpQuoteExpr = lpQuoteDecls[0]?.[1]?.replace(/\s+/g, " ").trim();
  ok(
    lpQuoteExpr === "raised - gradFee + m.lpFeeReserve" ||
      lpQuoteExpr === "raised - gradFee + heldLp",
    "Solidity: lpQuote = raise - graduationFee + accrued LP reserve, and nothing else",
    `found: ${lpQuoteExpr ?? "(no lpQuote assignment)"}`
  );
  // The donation guard belongs to the POOL, not the curve — this previously
  // grepped the curve for a pool variable, so it could never fail whatever
  // either contract did.
  // ⚠️ THROUGH THE SHARED STRIPPER. The comment above says the inline one-line
  // pass is GONE, and fifteen lines later this still used it. It handles no
  // block comments, so `/* was: uint256 quote = expectedQuote; */` left beside
  // a balance-derived seed answered the positive check below while a donation
  // set the pool's price: four block comments reached what this reads as code.
  const poolSrc = stripComments(
    fs.readFileSync(path.join(ROOT_DIR, "contracts/evm/SigmaPool.sol"), "utf8"),
    ".sol"
  );
  ok(
    // Stage 4: the local is `seedQuote` (`quote` is now the pool's quote asset).
    /uint256 seedQuote = expectedQuote;/.test(poolSrc) && /reserveQuote = seedQuote;/.test(poolSrc) &&
      /uint256 tokens = expectedTokens;/.test(poolSrc),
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
  const feesSrc = feesRaw;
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
    const src = fs.readFileSync(path.join(ROOT_DIR, f), "utf8");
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
