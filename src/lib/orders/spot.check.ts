// Self-check for the spot-price arithmetic (spot.ts).
// Run:
//   npx tsx src/lib/orders/spot.check.ts
// Pure: fetches nothing, stores nothing. It reads one source file from disk
// (the board's price sweep) to compare against the formula written there.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ratioToNumber,
  robinhoodCurveSpotEth,
  robinhoodPoolSpotEth,
  robinhoodPoolSpotEthFromX18,
  sigmaPoolSpotSol,
  solanaCurveSpotSol,
  spotFromReserves,
  spotUsd,
} from "./spot";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

// ── A second way to the same answer, sharing nothing with spot.ts ──
// Long division in whole numbers to forty significant digits, written out as
// decimal text, and read back by the language's own text-to-number rule
// (which rounds to the nearest double). Forty digits is more than twice what
// a double keeps, so the two can only differ if spot.ts rounded wrongly.
function byLongDivision(numer: bigint, denom: bigint): number {
  let exponent = 0;
  let n = numer;
  while (n < denom) {
    n *= 10n;
    exponent -= 1;
  }
  while (n >= denom * 10n) {
    exponent += 1;
    denom *= 10n;
  }
  let digits = "";
  let rest = n;
  for (let i = 0; i < 40; i += 1) {
    const d = rest / denom;
    digits += d.toString();
    rest = (rest - d * denom) * 10n;
  }
  return Number(`${digits[0]}.${digits.slice(1)}e${exponent}`);
}

/** A repeatable stream of whole numbers under 2^53 (no randomness of the
 *  machine's: a failure here must be the same failure on every run). */
function stream(seed: number): () => number {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
    return Number(s >> 11n);
  };
}

/** How far apart two numbers are, as a share of the second. */
const off = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

const TEN18 = 10n ** 18n;

// ── The division itself ──
check("a third", ratioToNumber(1n, 3n) === 1 / 3);
check("two thirds", ratioToNumber(2n, 3n) === 2 / 3);
check("a tenth", ratioToNumber(1n, 10n) === 0.1);
check("a whole answer from two thirty-one-digit numbers", ratioToNumber(3n * 10n ** 30n, 10n ** 30n) === 3);
check("a power of two far under one", ratioToNumber(1n, 2n ** 80n) === 2 ** -80);
check("a power of two far over one", ratioToNumber(2n ** 80n, 1n) === 2 ** 80);
check("a hair over one is one", ratioToNumber(2n ** 200n + 1n, 2n ** 200n) === 1);
check("exactly halfway between two doubles goes to the even one", ratioToNumber(2n ** 53n + 1n, 1n) === 2 ** 53);
check("just past halfway goes up", ratioToNumber(2n ** 54n + 3n, 2n) === 2 ** 53 + 2);
{
  // The case a division that simply drops its remainder gets wrong: the true
  // value sits a hair ABOVE a halfway point, the dropped remainder leaves the
  // quotient exactly ON it, and "on it" rounds the other way.
  const d = 3n ** 40n;
  const up = ratioToNumber((2n ** 53n + 1n) * d + 1n, d);
  const down = ratioToNumber((2n ** 53n + 1n) * d - 1n, d);
  check("a hair above halfway rounds up (the remainder is not dropped)", up === 2 ** 53 + 2, String(up));
  check("a hair below halfway rounds down", down === 2 ** 53, String(down));
}
{
  // Wherever both numbers fit a double exactly, the language's own division
  // is the correctly rounded answer, and this must be the same number.
  const next = stream(20261223);
  let wrong = 0;
  let first = "";
  for (let i = 0; i < 20_000; i += 1) {
    const a = next() + 1;
    const b = next() + 1;
    const got = ratioToNumber(BigInt(a), BigInt(b));
    if (got !== a / b) {
      wrong += 1;
      if (!first) first = `${a} / ${b}: ${got} vs ${a / b}`;
    }
  }
  check("20,000 divisions of numbers a double holds exactly equal the language's own", wrong === 0, `${wrong} differ; ${first}`);
}
{
  // And where they do not fit a double (thirty digits and more), the long
  // division above is the judge.
  const next = stream(4663);
  let wrong = 0;
  let first = "";
  for (let i = 0; i < 4_000; i += 1) {
    const a = (BigInt(next()) << BigInt(next() % 160)) + BigInt(next()) + 1n;
    const b = (BigInt(next()) << BigInt(next() % 160)) + BigInt(next()) + 1n;
    const got = ratioToNumber(a, b);
    const want = byLongDivision(a, b);
    if (got !== want) {
      wrong += 1;
      if (!first) first = `${a} / ${b}: ${got} vs ${want}`;
    }
  }
  check("4,000 divisions of numbers up to sixty digits equal long division", wrong === 0, `${wrong} differ; ${first}`);
}
check("nothing over something is no price", ratioToNumber(0n, 5n) === null);
check("something over nothing is no price", ratioToNumber(5n, 0n) === null);
check("a negative reserve is no price", ratioToNumber(-5n, 5n) === null && ratioToNumber(5n, -5n) === null);
check(
  "a number that is not a whole number is no price",
  ratioToNumber(5 as unknown as bigint, 5n) === null && ratioToNumber(5n, "5" as unknown as bigint) === null
);
check("an answer too large for a double is no price", ratioToNumber(2n ** 1100n, 1n) === null);
check("an answer too small for a double is no price, not zero", ratioToNumber(1n, 2n ** 1100n) === null);
check("the largest reserves a contract can hold divide", ratioToNumber(2n ** 256n - 1n, 2n ** 256n - 1n) === 1);

// ── Units: a whole token, in the venue's coin ──
// Solana: SOL has nine decimals, a launch token six, so the ratio of the raw
// reserves is a thousand times the price.
check(
  "a Solana curve as it opens: 30 SOL against 1.073 billion tokens",
  solanaCurveSpotSol(30_000_000_000n, 1_073_000_000_000_000n, 6) === 30 / 1_073_000_000,
  String(solanaCurveSpotSol(30_000_000_000n, 1_073_000_000_000_000n, 6))
);
{
  // The same curve sold out. The product of the reserves stays what it was,
  // so with 279.9 million tokens left the SOL side is 30 × 1073 / 279.9.
  const vt = 279_900_000_000_000n;
  const vs = (30_000_000_000n * 1_073_000_000_000_000n) / vt;
  const got = solanaCurveSpotSol(vs, vt, 6);
  const byHand = (30 * 1073) / 279.9 / 279_900_000;
  check("the same curve sold out: about 4.1e-7 SOL", got !== null && off(got, byHand) < 1e-9 && got > 4.1e-7 && got < 4.11e-7, String(got));
  const opening = 30 / 1_073_000_000;
  check("selling the curve out multiplies the price by (1073 / 279.9) squared", got !== null && off(got / opening, (1073 / 279.9) ** 2) < 1e-9);
}
check("a token worth a billionth of a SOL", sigmaPoolSpotSol(1_000_000_000n, 1_000_000_000_000_000n, 6) === 1e-9);
check("a token worth a thousand SOL", sigmaPoolSpotSol(1_000_000_000_000_000n, 1_000_000_000n, 6) === 1000);
check("one lamport against one raw token is a thousandth of a SOL", sigmaPoolSpotSol(1n, 1n, 6) === 0.001);
{
  const most = 2n ** 64n - 1n;
  check(
    "one lamport against the most tokens an account can hold",
    sigmaPoolSpotSol(1n, most, 6) === byLongDivision(1_000_000n, most * 1_000_000_000n),
    String(sigmaPoolSpotSol(1n, most, 6))
  );
  check(
    "the most lamports against one raw token",
    sigmaPoolSpotSol(most, 1n, 6) === byLongDivision(most * 1_000_000n, 1_000_000_000n),
    String(sigmaPoolSpotSol(most, 1n, 6))
  );
}
check("the token's decimals are the caller's to say: nine makes it a thousand times dearer", sigmaPoolSpotSol(5n, 7n, 9) === 5 / 7);
check("a curve with no token reserve has no price", solanaCurveSpotSol(30_000_000_000n, 0n, 6) === null);
check("a curve with no SOL reserve has no price (never zero)", solanaCurveSpotSol(0n, 1_073_000_000_000_000n, 6) === null);
check("a pool with nothing in it has no price", sigmaPoolSpotSol(0n, 0n, 6) === null);
check(
  "decimals that are not a small whole number are refused",
  sigmaPoolSpotSol(1n, 1n, 6.5) === null && sigmaPoolSpotSol(1n, 1n, -1) === null && sigmaPoolSpotSol(1n, 1n, 37) === null && sigmaPoolSpotSol(1n, 1n, Number.NaN) === null
);
check("the general form, with a six-decimal coin against an eight-decimal token", spotFromReserves(2_500_000n, 6, 400_000_000n, 8) === 0.625);

// Robinhood: wei and a launch token both have eighteen decimals.
{
  const openingWei = 1_482_352_941_176_470_588n;
  const openingTokens = 1_073_000_000n * TEN18;
  const got = robinhoodCurveSpotEth(openingWei, openingTokens);
  check("a Robinhood curve as it opens: about 1.38e-9 ETH", got === byLongDivision(openingWei, openingTokens) && got !== null && got > 1.38e-9 && got < 1.39e-9, String(got));
  check("the curve and the pool read the same reserves the same way", robinhoodPoolSpotEth(openingWei, openingTokens) === got);
}
check("equal reserves are one ETH a token", robinhoodCurveSpotEth(5n * TEN18, 5n * TEN18) === 1);
check("a token worth a thousand ETH", robinhoodPoolSpotEth(1000n * TEN18, TEN18) === 1000);
check("a token worth a billionth of an ETH", robinhoodPoolSpotEth(TEN18, 1_000_000_000n * TEN18) === 1e-9);
{
  // Twenty-seven and thirty digits: past what a double keeps of either.
  const q = 123_456_789_012_345_678_901_234_567n;
  const t = 987_654_321_098_765_432_109_876_543_210n;
  check("reserves of twenty-seven and thirty digits", robinhoodPoolSpotEth(q, t) === byLongDivision(q, t), String(robinhoodPoolSpotEth(q, t)));
}
check("an empty Robinhood pool has no price", robinhoodPoolSpotEth(0n, TEN18) === null && robinhoodPoolSpotEth(TEN18, 0n) === null);
{
  // The pool's own fixed point: reserveQuote × 1e18 / reserveToken, cut down.
  const q = 4_117_647_058_823_529_411n;
  const t = 206_900_000n * TEN18;
  const x18 = (q * TEN18) / t;
  const fromFixed = robinhoodPoolSpotEthFromX18(x18);
  const fromReserves = robinhoodPoolSpotEth(q, t);
  check(
    "the pool's fixed-point figure and its reserves agree to the figure's own last digit",
    fromFixed !== null && fromReserves !== null && off(fromFixed, fromReserves) <= 1 / Number(x18),
    `${fromFixed} vs ${fromReserves}`
  );
  check("a fixed-point figure of 1e18 is one ETH", robinhoodPoolSpotEthFromX18(TEN18) === 1);
  check("a fixed-point figure cut away to nothing is no price", robinhoodPoolSpotEthFromX18(0n) === null);
  // Why the reserves are the ones to price with: at a millionth of a
  // billionth of an ETH the fixed point has four digits left.
  const tinyQ = 1_234_567n;
  const tinyT = 1_000_000_000_000_000_000_000n;
  const tinyX18 = (tinyQ * TEN18) / tinyT;
  const coarse = robinhoodPoolSpotEthFromX18(tinyX18);
  const exact = robinhoodPoolSpotEth(tinyQ, tinyT);
  check("at a tiny price the fixed point is coarse and the reserves are exact", tinyX18 === 1_234n && coarse === 1.234e-15 && exact === 1.234567e-15, `${coarse} ${exact}`);
}

// ── Dollars ──
check("a price in the coin times the coin's dollars", spotUsd(0.5, 150) === 75);
check("a tiny price keeps its digits", spotUsd(1e-9, 150) === 1e-9 * 150 && spotUsd(1e-9, 150)! > 1.49e-7 && spotUsd(1e-9, 150)! < 1.51e-7);
check("no price in the coin: no dollars", spotUsd(0, 150) === null && spotUsd(Number.NaN, 150) === null && spotUsd(-1, 150) === null);
check("no rate: no dollars", spotUsd(1, 0) === null && spotUsd(1, Number.NaN) === null && spotUsd(1, -150) === null && spotUsd(1, Number.POSITIVE_INFINITY) === null);
check("dollars too large for a double are no price", spotUsd(1e200, 1e200) === null);
check("dollars rounded away to nothing are no price, not zero", spotUsd(1e-200, 1e-200) === null);
check(
  "something that is not a number is no price",
  spotUsd("1" as unknown as number, 150) === null && spotUsd(1, null as unknown as number) === null
);

// ── The board's own figure for a Solana launch ──
// src/lib/launchpad/aggregateSweep.ts prices every Solana launch on the
// boards with a private function, `reserveSpotPriceSol`. An order's price and
// the board's must be the same price. The function is not exported, so its
// three lines are written again here, and the file is read to see that they
// are still what it does.
{
  const sweepSrc = readFileSync(join(__dirname, "../launchpad/aggregateSweep.ts"), "utf8");
  const lamportsText = /\bconst LAMPORTS_PER_SOL = ([\d_]+)n;/.exec(sweepSrc)?.[1];
  const decimalsText = /\bconst TOKEN_DECIMALS = (\d+);/.exec(sweepSrc)?.[1];
  const sweepLamports = lamportsText ? BigInt(lamportsText.replace(/_/g, "")) : 0n;
  const sweepDecimals = decimalsText ? Number(decimalsText) : Number.NaN;
  const body = /function reserveSpotPriceSol\(([\s\S]*?)\n\}/.exec(sweepSrc)?.[0] ?? "";
  const flat = body.replace(/\s+/g, " ");
  check(
    "the sweep's formula is still the one compared here",
    flat.includes("const solWhole = Number(solRaw) / Number(LAMPORTS_PER_SOL);") &&
      flat.includes("const tokensWhole = Number(tokenRaw) / 10 ** TOKEN_DECIMALS;") &&
      flat.includes("const priceSol = solWhole / tokensWhole;") &&
      flat.includes("return Number.isFinite(priceSol) && priceSol > 0 ? priceSol : null;"),
    "reserveSpotPriceSol in src/lib/launchpad/aggregateSweep.ts changed: bring this check in step with it"
  );
  check("the sweep counts SOL in a billion lamports and a launch token in six decimals", sweepLamports === 1_000_000_000n && sweepDecimals === 6);

  function sweepFormula(solRaw: bigint, tokenRaw: bigint): number | null {
    const solWhole = Number(solRaw) / Number(sweepLamports);
    const tokensWhole = Number(tokenRaw) / 10 ** sweepDecimals;
    if (!(tokensWhole > 0) || !Number.isFinite(solWhole)) return null;
    const priceSol = solWhole / tokensWhole;
    return Number.isFinite(priceSol) && priceSol > 0 ? priceSol : null;
  }

  // Where the sweep's two unit conversions happen to be exact (whole SOL,
  // whole tokens), its one remaining division is correctly rounded and the
  // two figures are the same number, bit for bit.
  const whole: [bigint, bigint][] = [
    [30_000_000_000n, 1_073_000_000_000_000n],
    [85_000_000_000n, 279_900_000_000_000n],
    [1_000_000_000n, 1_000_000_000_000_000n],
    [1_000_000_000_000_000n, 1_000_000_000n],
    [115_000_000_000n, 206_900_000_000_000n],
  ];
  const differ = whole.filter(([s, t]) => solanaCurveSpotSol(s, t, sweepDecimals) !== sweepFormula(s, t));
  check("on whole SOL and whole tokens the two are the same number", differ.length === 0, differ.map(String).join(" | "));

  // Everywhere else the sweep rounds three times (two conversions and the
  // division) where spot.ts rounds once, so the two may part in the last
  // digit a double keeps, and by no more.
  const next = stream(85);
  let worst = 0;
  let disagreeOnNull = 0;
  let compared = 0;
  for (let i = 0; i < 20_000; i += 1) {
    // Reserves as a curve really holds them: 30 to 115 SOL, 280 million to
    // 1.073 billion tokens, down to the last lamport and the last raw unit.
    const sol = 30_000_000_000n + BigInt(next() % 85_000_000_001);
    const tok = 279_900_000_000_000n + BigInt(next() % 793_100_000_000_001);
    const ours = solanaCurveSpotSol(sol, tok, sweepDecimals);
    const theirs = sweepFormula(sol, tok);
    if (ours === null || theirs === null) {
      if (ours !== theirs) disagreeOnNull += 1;
      continue;
    }
    compared += 1;
    worst = Math.max(worst, off(ours, theirs));
  }
  check(
    `over ${compared.toLocaleString("en-US")} real curve states the two agree to the sixteenth digit`,
    compared === 20_000 && disagreeOnNull === 0 && worst <= 4 * Number.EPSILON,
    `worst difference ${worst}`
  );
  check(
    "and they agree on when there is no price at all",
    solanaCurveSpotSol(0n, 5n, sweepDecimals) === null && sweepFormula(0n, 5n) === null && solanaCurveSpotSol(5n, 0n, sweepDecimals) === null && sweepFormula(5n, 0n) === null
  );
}

console.log(`spot: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
