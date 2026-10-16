// THE one place a marketplace price becomes a string.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS FILE EXISTS: THE RATE WAS A CONSTANT
// ─────────────────────────────────────────────────────────────────────────────
// The collection page and the NFT modal render ~75 figures through money() and
// compactMoney(), and both read `SOL_USD = 150` — a hardcoded display rate in a
// fixtures module. Every one of those figures was therefore wrong whenever SOL
// was not exactly $150, in the Crypto view.
//
// This codebase already refuses that explicitly. useSolUsd.ts: "`price ??
// SOL_USD` is precisely the pattern the USD-first rules forbid"; usdDisplay.ts:
// "Oracle down → the figure is WITHHELD ... NEVER fabricated". A wrong rate is
// not an approximation, it is a fabricated number on a money surface — the same
// class of bug that once rendered a 4.2 ETH raise as $840,000,000,000.
//
// So the rate lives here as a value that is SET from the live oracle, and when
// it is unset the Crypto view WITHHOLDS the figure and prints an em dash. The
// USD view never depends on it: USD is what the data already is.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY A MODULE-LEVEL RATE RATHER THAN A PARAMETER
// ─────────────────────────────────────────────────────────────────────────────
// money() is called at ~75 sites that have a `currency` in scope and no rate.
// Threading a rate through all of them means touching every one, and a site
// that was missed would silently keep the constant — the exact failure mode
// being fixed. A module-level rate, pushed once by the hook that owns the
// oracle subscription, makes the fix total and leaves the call signature alone:
// a missed site shows the wrong FORMAT at worst, never a wrong NUMBER.
//
// The trade-off, recorded honestly: this is mutable module state, so it is not
// safe to render two different rates in one tree, and on the server it is
// always null (there is no subscriber there) — which means a server-rendered
// Crypto figure withholds. Both are correct for this surface: there is one rate
// and the toggle is a client control.
//
// ⚠️ NOTHING HERE NAMES THE SETTLEMENT ASSET. Sigma's front end is denominated
// in USD; the real asset is USDC on Solana and whatever the user holds is
// swapped silently before the instruction fires. The Crypto toggle is a DISPLAY
// switch over the same USD values, not a conversion of stored ones — which is
// why a missed call site cannot produce a wrong number.

/** Display currency. "Crypto" is a display switch, not a stored unit. */
export type Currency = "USD" | "Crypto";

/** The em dash every withheld figure prints. One constant so "unknown" looks
 *  identical everywhere, and can never be confused with $0.00. */
export const WITHHELD = "—";

/** The native coin a chain quotes in. Solana is SOL; Robinhood is an EVM
 *  chain (4663) whose native coin is ETH, which is why the oracle map in
 *  useSolUsd.ts points `robinhood` at /api/oracle/eth-usd. */
export type NativeSymbol = "SOL" | "ETH";

/** Live native/USD, or null when the oracle has not answered.
 *
 *  Null is the STARTING state and the oracle-down state, and both withhold.
 *  There is deliberately no default: a default is the constant this file
 *  exists to remove. */
let displayRate: number | null = null;

/** Which coin that rate is FOR.
 *
 *  ⚠️ THE SYMBOL IS NOT A COSMETIC SUFFIX — IT WAS THE SECOND HALF OF THE BUG.
 *  The previous formatter divided by a SOL constant and appended the literal
 *  string "SOL" unconditionally, so an Ethereum or Robinhood collection
 *  printed its price in SOL. The same mistake, in its token form, once
 *  rendered a 4.2 ETH raise as $840,000,000,000 — which is why useNativeUsd
 *  takes a chain that "cannot be defaulted away on a surface that renders
 *  both". Rate and symbol are therefore set TOGETHER and can never disagree. */
let displaySymbol: NativeSymbol = "SOL";

/**
 * Push the live rate in, with the coin it belongs to. Called by
 * useMarketMoney() in ./client, which owns the oracle subscription.
 *
 * Setting the two in one call is the invariant: a rate without its symbol is
 * how a SOL price comes to wear an ETH label.
 */
export function setDisplayNative(rate: number | null, symbol: NativeSymbol): void {
  // Guard against a nonsense rate reaching the formatter. A zero or negative
  // rate would divide every figure into infinity or flip its sign; withholding
  // is the only safe response.
  displayRate = rate != null && Number.isFinite(rate) && rate > 0 ? rate : null;
  displaySymbol = symbol;
}

export function getDisplayNative(): { rate: number | null; symbol: NativeSymbol } {
  return { rate: displayRate, symbol: displaySymbol };
}

/** Which native coin a collection's chain quotes in. */
export function nativeSymbolForChain(
  chain: "Solana" | "Ethereum" | "Robinhood" | null | undefined
): NativeSymbol {
  return chain === "Ethereum" || chain === "Robinhood" ? "ETH" : "SOL";
}

/** Plain USD, two decimals. */
export function usd(n: number): string {
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** USD, abbreviated for a stat box. */
export function compactUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return usd(n);
}

/**
 * THE formatter. One call per figure, so the currency toggle governs all of
 * them from one place.
 *
 * A null value withholds — an unknown figure is never 0. That is the USD-first
 * law: MarketToken makes every figure nullable for exactly this reason ("a
 * token DexScreener has no market cap for must read '—', never $0").
 */
export function money(usdValue: number | null | undefined, currency: Currency): string {
  if (usdValue == null || !Number.isFinite(usdValue)) return WITHHELD;
  if (currency === "USD") return usd(usdValue);
  const rate = displayRate;
  // Oracle down or not yet answered: WITHHOLD. Never fall back to a constant.
  if (rate == null) return WITHHELD;
  const native = usdValue / rate;
  return `${native.toFixed(native < 1 ? 3 : 2)} ${displaySymbol}`;
}

export function compactMoney(
  usdValue: number | null | undefined,
  currency: Currency
): string {
  if (usdValue == null || !Number.isFinite(usdValue)) return WITHHELD;
  if (currency === "USD") return compactUsd(usdValue);
  const rate = displayRate;
  if (rate == null) return WITHHELD;
  const native = usdValue / rate;
  if (native >= 1000) return `${(native / 1000).toFixed(1)}K ${displaySymbol}`;
  return `${native.toFixed(native < 1 ? 3 : 1)} ${displaySymbol}`;
}

/** A percentage, signed, or an em dash. Percentages need no rate — they are
 *  already proportional — so they render identically in both currencies. */
export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || !Number.isFinite(n)) return WITHHELD;
  const s = n.toFixed(digits);
  return `${n > 0 ? "+" : ""}${s}%`;
}

/** A plain count, or an em dash. */
export function count(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return WITHHELD;
  return n.toLocaleString("en-US");
}
