// The marketplace take rate, on-chain-aligned (basis points). The settlement program
// (Phase 3) enforces this split atomically; this TS constant is the single source of
// truth the frontend reads and MUST stay in sync with the program's Rust constant when it
// lands (mirrors how launchpad/fees.ts pairs with its on-chain constants — study ref only).
// Matches lib/diamonds/format.ts PLATFORM_FEE_PCT (0.1), expressed in bps.

export const DIAMOND_PLATFORM_FEE_BPS = 1000; // 10%
const BPS_DENOM = 10_000;

// Note: `price * BPS` loses precision above ~9,007 SOL (Number.MAX_SAFE_INTEGER / 1000) —
// irrelevant for diamond listings, but the on-chain Rust constant will use u64 (exact).

/** Platform's cut of a sale, in lamports (integer-safe). fee + sellerProceeds === price. */
export function platformFeeLamports(priceLamports: number): number {
  return Math.floor((priceLamports * DIAMOND_PLATFORM_FEE_BPS) / BPS_DENOM);
}

/** What the seller receives after the platform fee, in lamports. */
export function sellerProceedsLamports(priceLamports: number): number {
  return priceLamports - platformFeeLamports(priceLamports);
}
