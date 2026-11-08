// Big Red's EVM auto-fire trigger, in the units the vault compares it in.
//
// ── WHAT THE VAULT COMPARES ──
// `SigmaBigRed.autoTriggerMarketCap` is an immutable constructor argument with
// no setter. The vault arms when `marketCapQuote()` — the pool's TWAP price ×
// total supply ÷ `priceScale` — reaches it. That figure is in the market's
// QUOTE base units: wei on a native-ETH market, 10^-6 USDG on a USDG market.
// The Solana trigger is a pool depth reached through the graduation geometry
// (bigRed.ts); the EVM one is the fully diluted cap itself, so the conversion
// here is a unit change and nothing more.
//
// ── WHY THE UNITS TRAVEL WITH THE QUOTE ──
// The same USD target is 1e12 apart between an 18-decimal and a 6-decimal
// quote. A trigger computed for one quote and signed into a market priced in
// another never arms (1e12 too large) or arms at the thinnest depth the market
// will ever have (1e12 too small), and nothing can correct it afterwards. So
// the result carries the quote key it was computed for, and the signer refuses
// a trigger whose key is not the market's.
//
// ── THE RATE ──
// A dollar-pegged quote (`usdFeed: "assumed-dollar"`) needs no rate. Every
// other quote needs the live rate for its own feed; with that rate unavailable
// there is no honest conversion and this refuses — never a fallback constant.

import type { QuoteAsset } from "@/lib/launchpad/quoteAssets";

export type EvmBigRedTrigger = {
  /** The registry key the raw value is denominated in. */
  readonly quoteKey: string;
  /** Quote base units: wei on native ETH, the token's own base units otherwise. */
  readonly raw: bigint;
};

export type EvmBigRedTriggerResult =
  | { ok: true; trigger: EvmBigRedTrigger }
  | { ok: false; reason: string };

/** Rates are carried at micro-dollar precision so the division stays in bigint. */
const MICROS = 1_000_000;

/** The USD price of one whole unit of `quote`, or null when there is no
 *  honest one. `quoteUsd` is the live rate for the quote's own feed. */
export function evmQuoteUsdPrice(quote: QuoteAsset, quoteUsd: number | null): number | null {
  if (quote.usdFeed === "assumed-dollar") return 1;
  if (quote.usdFeed == null) return null;
  return quoteUsd != null && Number.isFinite(quoteUsd) && quoteUsd > 0 ? quoteUsd : null;
}

/**
 * A whole-dollar fully diluted market cap → the raw `autoTriggerMarketCap` for
 * a market priced in `quote`.
 *
 *   raw = floor(targetMcapUsd × 10^decimals ÷ quoteUsd)
 *
 * Native ETH (18 decimals) yields wei. A 6-decimal stable at $1 yields the
 * target × 1e6.
 */
export function evmBigRedTriggerRaw(a: {
  quote: QuoteAsset;
  targetMcapUsd: number;
  /** The live USD rate for the quote's feed; ignored for a dollar-pegged quote. */
  quoteUsd: number | null;
}): EvmBigRedTriggerResult {
  const { quote, targetMcapUsd } = a;
  if (quote.chain !== "robinhood") {
    return { ok: false, reason: `${quote.symbol} is not a Robinhood quote asset.` };
  }
  // The pool and the vault both refuse a quote above 18 decimals (QuoteInvalid);
  // a value outside 0..18 here is a registry error, not a market.
  if (!Number.isInteger(quote.decimals) || quote.decimals < 0 || quote.decimals > 18) {
    return { ok: false, reason: `${quote.symbol} has ${quote.decimals} decimals; the vault admits 0 to 18.` };
  }
  if (!Number.isSafeInteger(targetMcapUsd) || targetMcapUsd <= 0) {
    return { ok: false, reason: "Enter a whole-dollar target market cap above zero." };
  }
  const usd = evmQuoteUsdPrice(quote, a.quoteUsd);
  if (usd == null) {
    return {
      ok: false,
      reason: `The live ${quote.symbol}/USD rate is unavailable, so the target can't be converted to ${quote.symbol} right now.`,
    };
  }
  const usdMicros = BigInt(Math.round(usd * MICROS));
  if (usdMicros <= 0n) {
    return { ok: false, reason: `The ${quote.symbol}/USD rate is too small to convert against.` };
  }
  const raw = (BigInt(targetMcapUsd) * 10n ** BigInt(quote.decimals) * BigInt(MICROS)) / usdMicros;
  // 0 on chain means MANUAL — a target that rounds to nothing must not
  // silently become a manual vault.
  if (raw === 0n) {
    return { ok: false, reason: `$${targetMcapUsd} is below one base unit of ${quote.symbol}.` };
  }
  return { ok: true, trigger: { quoteKey: quote.key, raw } };
}
