// Bag Work — token-aware amount + countdown formatting.
//
// Rewards can be SOL, USDC, or any SPL token, so amounts are stored + formatted
// by their token DECIMALS (not a fixed currency). Platform meme coins are 6
// decimals; SOL is 9; USDC is 6.

import type { BountyCurrency } from "./types";

export const LAMPORTS_PER_SOL = 1_000_000_000;
export const USDC_UNITS = 1_000_000;
export const SOL_DECIMALS = 9;
export const USDC_DECIMALS = 6;
export const PLATFORM_TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

export function decimalsForCurrency(currency: BountyCurrency, tokenDecimals?: number): number {
  if (currency === "SOL") return SOL_DECIMALS;
  if (currency === "USDC") return USDC_DECIMALS;
  return tokenDecimals ?? PLATFORM_TOKEN_DECIMALS;
}

/** Base units → a JS number in whole-token units. */
export function rawToNumber(raw: bigint | string | number, decimals: number): number {
  const big = typeof raw === "bigint" ? raw : BigInt(Math.trunc(Number(raw)) || 0);
  const per = 10n ** BigInt(decimals);
  const whole = big / per;
  const frac = Number(big % per) / Number(per);
  return Number(whole) + frac;
}

/** Whole-token units → base units (BigInt), rounded. */
export function toRaw(human: number, decimals: number): bigint {
  return BigInt(Math.round(human * 10 ** decimals));
}

/** Full grouped amount, trailing zeros trimmed: "3.5", "2,000,000", "500.25". */
export function displayAmount(raw: bigint | string | number, decimals: number): string {
  const n = rawToNumber(raw, decimals);
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  const maxFrac = decimals >= 6 ? 4 : 2;
  return n
    .toLocaleString("en-US", { maximumFractionDigits: maxFrac })
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");
}

/** "2M" / "12.1K" / "1,234" — compact for cards. */
export function formatCompactAmount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return n.toFixed(n < 100 ? 2 : 0);
}

/** Card-friendly amount: compacts big token totals (2M), keeps small ones exact. */
export function displayCompact(raw: bigint | string | number, decimals: number): string {
  const n = rawToNumber(raw, decimals);
  if (n >= 100_000) return formatCompactAmount(n);
  return displayAmount(raw, decimals);
}

export function currencyGlyph(currency: BountyCurrency): string {
  return currency === "SOL" ? "◎" : currency === "USDC" ? "$" : "◆";
}

/** Solana purple for SOL, USDC blue, green for meme/SPL tokens. */
export function currencyRgb(currency: BountyCurrency): string {
  if (currency === "SOL") return "153,69,255";
  if (currency === "USDC") return "39,117,202";
  return "74,222,128";
}

export function formatUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}K`;
  if (n < 1) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

export function formatCompactUsd(n: number): string {
  return formatUsd(n);
}

/**
 * Compact countdown to a deadline: "22h 04m" · "06m 12s" · "0s".
 * { urgent } flips true under an hour.
 */
export function formatCountdown(msRemaining: number): { text: string; urgent: boolean; done: boolean } {
  const ms = Math.max(0, msRemaining);
  const done = ms <= 0;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1_000);
  const d = Math.floor(h / 24);
  let text: string;
  if (d > 0) text = `${d}d ${String(h % 24).padStart(2, "0")}h`;
  else if (h > 0) text = `${h}h ${String(m).padStart(2, "0")}m`;
  else if (m > 0) text = `${m}m ${String(s).padStart(2, "0")}s`;
  else text = `${s}s`;
  return { text, urgent: !done && ms < 3_600_000, done };
}
