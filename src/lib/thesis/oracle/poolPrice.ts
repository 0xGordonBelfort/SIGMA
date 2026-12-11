// A Sigma token's USD price from its own pool reserves (founder 2026-12-11).
// The math only, kept pure so it is checked without a chain; ./sources reads
// the reserves.
//
// Every venue prices a trade against a constant-product ratio, so the spot
// price is quoteReserve / tokenReserve, scaled by each side's decimals and by
// the quote coin's USD price:
//   SOLANA_CURVE  virtualSol / virtualToken     (lamports 1e9, token 1e6)
//   SOLANA_DEX    solReserves / tokenReserves   (after migration)
//   EVM_CURVE     virtualQuote / virtualToken   (wei 1e18, token 1e18)
//   EVM_POOL      reserveQuote / reserveToken   (after graduation; the curve's
//                 virtual reserves freeze at graduation — indexMarkets.ts)
//
// FAIL CLOSED ON A THIN POOL. With less than MIN_POOL_QUOTE_USD of real
// quote-side liquidity, one trade moves the price anywhere, so it does not
// settle real money: refuse, never mark. Same floor and reason as stockMarks'
// MIN_MARK_LIQ_USD (src/lib/stocks/stockPrices.ts).

export const SOLANA_QUOTE_DECIMALS = 9;
/** sigma-launchpad::TOKEN_DECIMALS */
export const SOLANA_TOKEN_DECIMALS = 6;
export const EVM_QUOTE_DECIMALS = 18;
/** SigmaLaunchToken */
export const EVM_TOKEN_DECIMALS = 18;
export const MIN_POOL_QUOTE_USD = 1_000;

export type PoolVenue = "SOLANA_CURVE" | "SOLANA_DEX" | "EVM_CURVE" | "EVM_POOL";

export interface PoolReserves {
  venue: PoolVenue;
  /** The reserves the spot price is taken from (the virtual ones on a curve). */
  priceQuote: bigint;
  priceToken: bigint;
  /** Real quote-side liquidity: what a trade has to move against. */
  liquidityQuote: bigint;
}

const DECIMALS: Record<PoolVenue, { quote: number; token: number }> = {
  SOLANA_CURVE: { quote: SOLANA_QUOTE_DECIMALS, token: SOLANA_TOKEN_DECIMALS },
  SOLANA_DEX: { quote: SOLANA_QUOTE_DECIMALS, token: SOLANA_TOKEN_DECIMALS },
  EVM_CURVE: { quote: EVM_QUOTE_DECIMALS, token: EVM_TOKEN_DECIMALS },
  EVM_POOL: { quote: EVM_QUOTE_DECIMALS, token: EVM_TOKEN_DECIMALS },
};

/** Fixed-point scale for the bigint ratio. At 1e18 a 3e-8-SOL meme price kept
 *  only ~11 significant digits; 1e30 keeps ~18 for any price a pool can hold. */
const SCALE = BigInt(10) ** BigInt(30);

export type PoolPrice =
  | { ok: true; priceUsd: number; liquidityUsd: number }
  | { ok: false; code: string; detail: string };

export function poolPriceUsd(r: PoolReserves, quoteUsd: number): PoolPrice {
  if (!Number.isFinite(quoteUsd) || quoteUsd <= 0) {
    return { ok: false, code: "QUOTE_USD_UNAVAILABLE", detail: "No usable USD price for the pool's quote coin." };
  }
  if (r.priceQuote <= BigInt(0) || r.priceToken <= BigInt(0)) {
    return { ok: false, code: "POOL_EMPTY", detail: "The pool holds no reserves to price from." };
  }
  const d = DECIMALS[r.venue];
  // Quote coin per WHOLE token: (q / 10^dq) / (t / 10^dt), scaled by SCALE.
  const ratio =
    (r.priceQuote * BigInt(10) ** BigInt(d.token) * SCALE) / (r.priceToken * BigInt(10) ** BigInt(d.quote));
  const priceUsd = (Number(ratio) / Number(SCALE)) * quoteUsd;
  const liquidityUsd = (Number(r.liquidityQuote) / 10 ** d.quote) * quoteUsd;
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
    return { ok: false, code: "POOL_UNPRICEABLE", detail: `The reserves price the token at ${priceUsd}.` };
  }
  if (!(liquidityUsd >= MIN_POOL_QUOTE_USD)) {
    return {
      ok: false,
      code: "THIN_POOL",
      detail: `Only $${liquidityUsd.toFixed(2)} of quote-side liquidity (floor $${MIN_POOL_QUOTE_USD}): one trade moves this price.`,
    };
  }
  return { ok: true, priceUsd, liquidityUsd };
}
