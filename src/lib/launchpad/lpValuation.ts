// What is an LP position worth, in USD?
//
// ⚠️ THIS EXISTS BECAUSE THE ANSWER WAS ONCE "reserves / 1e9 × THE SOL PRICE",
//    ON EVERY POOL.
// src/app/api/portfolio/lp/route.ts computed
//
//     const solSideUsd = (Number(p.solReserves) / 1e9) * solUsd;
//     valueUsd = share * solSideUsd * 2;
//
// `Pool.sol_reserves` is a u64 of the POOL'S OWN asset. On a quote-denominated
// pool (one with a ["pool_quote", token_mint] sibling) it counts the PAIR
// ASSET's base units, at that mint's decimals — not lamports. So the line was
// wrong twice over: it divided by 1e9 when the mint might have 6 decimals, and
// it multiplied by SOL's price when the asset might be USDC or a tokenised
// stock. For a USDC pool holding 85,000 USDC it reported roughly $15,300 against
// a true ~$170,000, and the direction and size of the error move with the mint.
//
// That is a FABRICATED MONEY FIGURE on a portfolio surface, which this codebase
// treats as worse than showing nothing: see src/lib/launchpad/usdDisplay.ts —
// "Oracle down → the figure is WITHHELD, NEVER shown in SOL and never
// fabricated. A money figure derived from a guessed price is a made-up number on
// a money surface." The same rule applies to a figure derived from the wrong
// ASSET, not just a stale price.
//
// ── WHY A QUOTE POOL WITHHOLDS RATHER THAN CONVERTS ──
// Pricing it honestly needs a USD feed for the pair asset. There isn't one
// server-side yet: `QUOTE_ASSETS[].usdFeed` is populated for some assets and
// deliberately `null` for others (`solana:strcx` carries a comment saying why
// nobody should "fix" it by filling it in), and the Pyth key is still an open
// input. Until that exists, the truthful output is `null` — the same withheld
// figure the oracle-down path already returns. `sharePct` and the LP balance are
// on-chain facts and keep being published.
//
// When a feed does arrive, the decimals MUST come from PoolQuote.quote_decimals.
// Assuming 9 is how this got wrong in the first place.
//
// Tested by scripts/verify-lp-valuation.ts.

export type LpPositionInputs = {
  /** Wallet's LP token balance. */
  walletLp: bigint;
  /** Pool's total LP supply. */
  lpSupply: bigint;
  /** `Pool.sol_reserves` — the pool's own asset, in ITS base units. */
  reserves: bigint;
  /**
   * USD price of the pool's asset, or null when unavailable. For a SOL pool this
   * is SOL/USD. For a quote pool it is the PAIR ASSET's price — pass null until
   * a feed for it exists, which is the current state for every quote pool.
   */
  assetUsd: number | null;
  /** Decimals of the pool's asset: 9 for lamports, `PoolQuote.quote_decimals`
   *  for a quote pool. NEVER assume 9. */
  assetDecimals: number;
  /**
   * Does ["pool_quote", token_mint] exist? Derived from the chain by the caller,
   * never inferred from the ticker or from a config table — a pool's
   * denomination is decided by that account's existence and nothing else.
   */
  isQuotePool: boolean;
};

/** The wallet's share of the pool, 0..1, or null when the pool has no supply. */
export function lpSharePct(walletLp: bigint, lpSupply: bigint): number | null {
  if (lpSupply === 0n) return null;
  return (Number(walletLp) / Number(lpSupply)) * 100;
}

/**
 * USD value of the position, or null when it must be WITHHELD.
 *
 * Withheld when: the pool has no LP supply, the price is unavailable, or the
 * pool is quote-denominated (no pair-asset feed exists server-side yet).
 * Never guesses, never substitutes SOL's price for another asset's.
 */
export function lpPositionValueUsd(i: LpPositionInputs): number | null {
  if (i.lpSupply === 0n) return null;

  // ⚠️ THE QUOTE CASE COMES FIRST, AND IT IGNORES `assetUsd` ENTIRELY.
  // Ordering it after the price check would let a caller that passed SOL/USD
  // "by default" price a USDC pool in SOL — which is the original bug with an
  // extra argument. A quote pool withholds until someone wires a real feed AND
  // changes this function deliberately.
  if (i.isQuotePool) return null;

  if (i.assetUsd == null || !Number.isFinite(i.assetUsd)) return null;

  const whole = Number(i.reserves) / 10 ** i.assetDecimals;
  const share = Number(i.walletLp) / Number(i.lpSupply);
  // Both legs of an AMM position are ~equal value, hence the doubling.
  return share * whole * i.assetUsd * 2;
}
