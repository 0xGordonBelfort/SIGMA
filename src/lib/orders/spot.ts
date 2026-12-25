// Spot orders: what a venue's reserves say one token is worth right now.
// Pure arithmetic: whole numbers in, one JS number out, nothing imported.
// spot.check.ts proves it against cases worked by hand.
//
// ── WHAT IS BEING MEASURED ──
// Every venue a Sigma launch trades on prices by the ratio of two reserves:
// the bonding curve over its virtual reserves, the pool over its real ones.
// That ratio is the price of the next, vanishingly small trade, before the
// venue's fee and before the trade's own push on the reserves. It is what the
// venue itself calls its price, and it is what an order's level is judged
// against. It is NOT what a fill pays: a real trade pays the fee and moves
// the reserves as it goes, so it always lands a little worse. What a fill
// pays is the engine's own quote at the moment the owner slides (fill.ts).
//
// ── WHY THE RESERVES ARE NOT SIMPLY DIVIDED AS NUMBERS ──
// A reserve is a whole number of the smallest unit: lamports, wei, a token's
// own base units. On Robinhood those run to twenty-seven digits and more, and
// a JS number keeps only the first fifteen or sixteen, so turning each
// reserve into a number first throws the end of both away before the
// division has started, and dividing each by its unit first rounds twice
// more. Here the division is done on the whole numbers themselves and rounded
// ONCE, at the very end, to the nearest value a JS number can hold. A token
// worth a billionth of a SOL and one worth a thousand SOL both come out as
// exactly as a JS number can say them.
//
// ── WHEN THERE IS NO PRICE ──
// A reserve of zero (or less, or not a whole number at all) has no ratio.
// Every function here answers null then, and never zero: a zero reads as a
// real price to everything after it, and a stop loss waits UNDER the price.

/** How many bits of the quotient are worked out before it is rounded. A JS
 *  number keeps 53; the eleven to spare, the last of which is made to record
 *  "there was a remainder", are what make the single rounding at the end come
 *  out the same as rounding the exact fraction would. */
const KEPT_BITS = 64;

/** The smallest number a double holds at full precision. Under it a double
 *  starts dropping digits, and a price that small is not one anybody can
 *  trade at. */
const SMALLEST_WHOLE_PRECISION = 2.2250738585072014e-308;

/** The most decimals a unit may be said to have here. No coin or token Sigma
 *  trades has more than eighteen; the bound only stops a wrong argument from
 *  building a number with thousands of digits. */
const MAX_DECIMALS = 36;

/** SOL is counted in lamports: nine decimals. */
const SOL_DECIMALS = 9;
/** ETH is counted in wei: eighteen decimals. */
const ETH_DECIMALS = 18;
/** A token launched on Robinhood has eighteen decimals: the launchpad mints
 *  it itself, from token contracts that never say otherwise. (A Solana
 *  launch's six are the program's own constant, and the callers of the two
 *  Solana functions below hand that constant in: it has one home in
 *  TypeScript, src/lib/solana/programs.ts, and no second one here.) */
export const ROBINHOOD_LAUNCH_DECIMALS = 18;

/** How many binary digits a whole number over zero has. */
function bitLength(n: bigint): number {
  return n.toString(2).length;
}

function isDecimals(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= MAX_DECIMALS;
}

/**
 * `numer / denom` as the nearest JS number: the exact fraction, rounded once.
 * Null unless both are whole numbers over zero and the answer is a positive
 * number a double holds at full precision.
 *
 * The numerator is shifted up until the whole-number quotient has KEPT_BITS
 * binary digits, the division is done exactly, a remainder is recorded in the
 * quotient's last bit, and only then is the quotient turned into a JS number.
 * That conversion rounds to nearest; the shift is undone by dividing by a
 * power of two, which changes no digit.
 */
export function ratioToNumber(numer: bigint, denom: bigint): number | null {
  if (typeof numer !== "bigint" || typeof denom !== "bigint") return null;
  if (numer <= 0n || denom <= 0n) return null;

  const shift = Math.max(0, KEPT_BITS + bitLength(denom) - bitLength(numer));
  const scaled = numer << BigInt(shift);
  let quotient = scaled / denom;
  // Something was left over: the true value lies just above this quotient.
  // Marking the last bit keeps the rounding on the true value's side of every
  // halfway point (the last bit is far below the 53 a JS number keeps).
  if (scaled % denom !== 0n) quotient |= 1n;

  let value = Number(quotient);
  if (!Number.isFinite(value)) return null;
  // Two to the power of the whole shift can be more than a double holds, so
  // the shift is undone in steps that each can.
  for (let left = shift; left > 0; ) {
    const step = Math.min(left, 1000);
    value /= 2 ** step;
    left -= step;
  }
  return value >= SMALLEST_WHOLE_PRECISION ? value : null;
}

/**
 * What one WHOLE token is worth in the venue's coin, from the two reserves in
 * their smallest units:
 *
 *   (quote reserve / 10^quote decimals) / (token reserve / 10^token decimals)
 *
 * worked as one exact fraction, so neither unit conversion rounds anything.
 * Null when either reserve is not over zero.
 */
export function spotFromReserves(
  quoteRaw: bigint,
  quoteDecimals: number,
  tokenRaw: bigint,
  tokenDecimals: number
): number | null {
  if (!isDecimals(quoteDecimals) || !isDecimals(tokenDecimals)) return null;
  if (typeof quoteRaw !== "bigint" || typeof tokenRaw !== "bigint") return null;
  if (quoteRaw <= 0n || tokenRaw <= 0n) return null;
  return ratioToNumber(quoteRaw * 10n ** BigInt(tokenDecimals), tokenRaw * 10n ** BigInt(quoteDecimals));
}

/**
 * A Solana launch on its bonding curve: SOL per whole token, from the
 * curve's VIRTUAL reserves (lamports, and the token's base units). The
 * virtual pair is what the program prices every curve trade against; the real
 * reserves only say how much has been raised and how much is left to sell.
 */
export function solanaCurveSpotSol(
  virtualSolLamports: bigint,
  virtualTokenRaw: bigint,
  tokenDecimals: number
): number | null {
  return spotFromReserves(virtualSolLamports, SOL_DECIMALS, virtualTokenRaw, tokenDecimals);
}

/**
 * A graduated Solana launch in its Sigma pool: SOL per whole token, from the
 * reserves the pool KEEPS (lamports, and the token's base units). The pool
 * trades against those kept figures and not against its balances, so coins
 * sent to it from outside do not move this.
 *
 * Only for a pool whose quote side is SOL. A paired pool keeps another
 * token's units in the same field, and the caller must have turned it away
 * before this is asked.
 */
export function sigmaPoolSpotSol(
  solReservesLamports: bigint,
  tokenReservesRaw: bigint,
  tokenDecimals: number
): number | null {
  return spotFromReserves(solReservesLamports, SOL_DECIMALS, tokenReservesRaw, tokenDecimals);
}

/**
 * A Robinhood launch on its bonding curve: ETH per whole token, from the
 * curve's virtual reserves (wei, and the token's base units; eighteen
 * decimals each, so the two units cancel).
 */
export function robinhoodCurveSpotEth(virtualQuoteWei: bigint, virtualTokenRaw: bigint): number | null {
  return spotFromReserves(virtualQuoteWei, ETH_DECIMALS, virtualTokenRaw, ROBINHOOD_LAUNCH_DECIMALS);
}

/**
 * A graduated Robinhood launch in its pool: ETH per whole token, straight
 * from the pool's two reserves. Exact at any price. Only for a pool whose
 * quote is ETH.
 */
export function robinhoodPoolSpotEth(reserveQuoteWei: bigint, reserveTokenRaw: bigint): number | null {
  return spotFromReserves(reserveQuoteWei, ETH_DECIMALS, reserveTokenRaw, ROBINHOOD_LAUNCH_DECIMALS);
}

/**
 * The same price, from the pool's own fixed-point figure: reserveQuote ×
 * 1e18 / reserveToken, cut down to a whole number (evmTradeCore.ts
 * `poolSpotPriceX18`, and the pool's `_spotPriceX18` on chain). On an ETH
 * pool of an eighteen-decimal token that is wei per whole token.
 *
 * The cut is why `robinhoodPoolSpotEth` is the one to price with when the
 * reserves are in hand: this figure keeps eighteen places after the point and
 * no more, so a price of a millionth of a billionth of an ETH has four digits
 * left of it. A figure of zero is a price that was cut away altogether, and
 * is null here like any other absence of a price.
 */
export function robinhoodPoolSpotEthFromX18(spotX18: bigint): number | null {
  if (typeof spotX18 !== "bigint" || spotX18 <= 0n) return null;
  return ratioToNumber(spotX18, 10n ** BigInt(ETH_DECIMALS));
}

/**
 * Dollars per whole token: the venue's price in its own coin times what that
 * coin is worth in dollars. Null unless both are positive numbers and so is
 * the product. One multiplication, so one more rounding, in the sixteenth
 * digit.
 */
export function spotUsd(spotNative: number, nativeUsd: number): number | null {
  if (typeof spotNative !== "number" || !Number.isFinite(spotNative) || !(spotNative > 0)) return null;
  if (typeof nativeUsd !== "number" || !Number.isFinite(nativeUsd) || !(nativeUsd > 0)) return null;
  const usd = spotNative * nativeUsd;
  return Number.isFinite(usd) && usd >= SMALLEST_WHOLE_PRECISION ? usd : null;
}
