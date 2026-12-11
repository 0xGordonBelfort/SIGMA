// Thesis-market prices — the shared shapes (founder, 2026-12-11).
//
// A real-money thesis market settles on one number: the USD price of the asset
// it is about, at its deadline. Where that number comes from depends on the
// asset:
//
//   MAJOR  Pyth — the feeds the prediction escrow already settles price
//          markets on (SOL, BTC).
//   SIGMA  a token launched on Sigma — its own pool reserves, read over the
//          Solana RPC or the EVM endpoint. CoinGecko fills gaps.
//   STOCK  Hyperliquid equity-perp marks (mainnet's xyz venue), ONE canonical
//          price per share whichever chain the token settles on, with the
//          EVM oracle (Chainlink) as the cross-check (./stocks).
//
// Pith is not a price source. It is the future stock-pair LIQUIDITY layer,
// stubbed in ./pith.
//
// Same contract as src/lib/predictions/oracle/resolvers.ts: a source answers
// EXACT (a reading FOR the deadline), APPROXIMATE (a reading near it), or it
// refuses with a code. It never guesses, and it never identifies an asset by
// ticker symbol.

import type { StockUnderlying } from "./stocks";

export type ThesisPriceCategory = "MAJOR" | "SIGMA" | "STOCK";

export type SigmaAsset =
  | { category: "SIGMA"; chain: "solana"; mint: string; label: string }
  | { category: "SIGMA"; chain: "robinhood"; token: `0x${string}`; label: string };

export type StockAsset = {
  category: "STOCK";
  underlying: StockUnderlying;
  /** The equity perp that prices it, e.g. "xyz:NVDA" (./stocks HL_EQUITY_COINS). */
  hlCoin: string;
  label: string;
};

export type ThesisAsset = { category: "MAJOR"; pythFeedId: string; label: string } | SigmaAsset | StockAsset;

export type Exactness = "EXACT" | "APPROXIMATE";

export interface PriceReading {
  priceUsd: number;
  /** When the source observed this price (ms). */
  observedAtMs: number;
  exactness: Exactness;
  /** Human-checkable provenance, shown on the market page. */
  source: string;
  /** The raw reading, for audit. */
  evidence: string;
}

export type Refusal = { ok: false; code: string; detail: string };
export type PriceResult = { ok: true; reading: PriceReading } | Refusal;
