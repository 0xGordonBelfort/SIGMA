// The STOCK cross-check (founder 2026-12-11): "Pyth covers US-equity feeds on
// Solana as a cross-check." The stock's price is the EVM oracle's (Chainlink,
// through the Max AI reader); Pyth only checks it.
//
// Only the equity feed ids the oracle research verified appear here (they are
// quoted in src/features/max-ai/macro/chainlink.ts). Any other share has no
// cross-check, and the reading says so: the check is skipped, never failed,
// because Pyth is not the source.

import type { PriceReading, StockUnderlying } from "./types";

/** Pyth US-equity feed ids, verified 2026-11-20/21 (Equity.US.<X>/USD). */
export const PYTH_EQUITY_FEEDS: Readonly<Partial<Record<StockUnderlying, string>>> = {
  SPY: "19e09bb805456ada3979a7d1cbb4b6d63babc3a0f8e8a9509f68afa5c4c11cd5",
  QQQ: "9695e2b96ea7b3859da9ed25b7a46a920a776e2fdae19a7bcfdf2b219230452d",
  NVDA: "b1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593",
};

export type PythRead = { ok: true; priceUsd: number } | { ok: false; code: string; detail: string };

export type CrossCheck =
  | { kind: "PASS" | "SKIPPED"; note: string }
  | { kind: "DIVERGED"; detail: string };

export function crossCheckStock(source: PriceReading, pyth: PythRead | null, band: number): CrossCheck {
  if (!pyth) return { kind: "SKIPPED", note: "Pyth cross-check skipped: no verified equity feed for this share" };
  if (!pyth.ok) return { kind: "SKIPPED", note: `Pyth cross-check skipped (${pyth.code})` };
  const gap = Math.abs(source.priceUsd - pyth.priceUsd) / pyth.priceUsd;
  if (gap > band) {
    return {
      kind: "DIVERGED",
      detail: `The EVM oracle's $${source.priceUsd} is ${(gap * 100).toFixed(2)}% from Pyth's $${pyth.priceUsd} (band ${(band * 100).toFixed(2)}%).`,
    };
  }
  return { kind: "PASS", note: `Pyth cross-check passed: $${pyth.priceUsd}, ${(gap * 100).toFixed(2)}% apart` };
}
