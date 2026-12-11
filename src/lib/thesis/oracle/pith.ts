// Pith — the future STOCK-PAIR LIQUIDITY layer (founder 2026-12-11: "Pith
// stays stubbed as the future stock-pair liquidity layer — one key swap when
// it goes live in four to six weeks"). It is needed for meme-token-to-stock
// pairs, NOT for thesis pricing: stock prices come from the EVM oracle.
//
// WHAT "ONE KEY SWAP" MEANS HERE. Setting PITH_API_KEY turns pithStatus() live,
// and anything that needs stock-pair liquidity asks pithStockPairQuote(). Pith
// has not published its API to Sigma, so the request mapping inside that
// function is the one piece left to write when it does. Until then a live key
// answers PITH_NOT_WIRED rather than inventing a request shape.

type Env = Record<string, string | undefined>;

export const PITH_ENV_KEY = "PITH_API_KEY";
export const PITH_ENV_URL = "PITH_API_URL";

export type PithStatus = { live: false; code: "PITH_NOT_LIVE" } | { live: true; baseUrl: string | null };

export function pithStatus(env: Env = process.env): PithStatus {
  if (!env[PITH_ENV_KEY]?.trim()) return { live: false, code: "PITH_NOT_LIVE" };
  return { live: true, baseUrl: env[PITH_ENV_URL]?.trim() || null };
}

export interface StockPairLiquidityRequest {
  /** The meme token's identity: a Solana mint or an EVM address. */
  memeToken: { chain: string; address: string };
  /** The paired stock token's registry identity (src/lib/stocks/spotEquities.ts). */
  stockToken: { chain: string; address: string };
  side: "BUY" | "SELL";
  /** Raw units of the asset being spent. */
  amountRaw: bigint;
}

export type StockPairLiquidityQuote =
  | { ok: true; amountOutRaw: bigint; source: "PITH" }
  | { ok: false; code: "PITH_NOT_LIVE" | "PITH_NOT_WIRED"; detail: string };

export async function pithStockPairQuote(
  _request: StockPairLiquidityRequest,
  env: Env = process.env
): Promise<StockPairLiquidityQuote> {
  if (!pithStatus(env).live) {
    return { ok: false, code: "PITH_NOT_LIVE", detail: "Pith is not live yet: set PITH_API_KEY when it launches." };
  }
  // ── PITH GOES HERE ──
  // Map the request onto Pith's quote endpoint once its API is published, send
  // PITH_API_KEY the way it specifies, and return amountOutRaw.
  return { ok: false, code: "PITH_NOT_WIRED", detail: "PITH_API_KEY is set, but Pith's quote API has not been mapped yet." };
}
