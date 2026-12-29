// stockBuyCopy — every sentence and figure the docking station says about a
// tokenized-stock buy, in one pure module.
//
// ── WHY ONE MODULE ──
// A registry stock is bought from TWO triggers inside the docking station:
// the $ drawer's trade ticket (TradePanel) and the bolt. Both must arm the
// same way, state the same all-in figure, and refuse with the same words,
// or the two halves of one surface disagree about one order. It is also pure
// (no React, no fetch), so scripts/verify-stock-spot-buy.ts executes it.
//
// ── THE RULES THE SENTENCES CARRY ──
//   • Sigma's fee is charged ON TOP of the amount, so the all-in figure is
//     said before the tap that spends (house rule; useCrossChainBuy records
//     it). It is said in a toast and on the CTA's own face — never as a
//     caption under a button.
//   • A refusal names the token. "Nothing was charged" is said only where it
//     is true: before anything was locked.
//   • A buy is never offered beside a sample price (the viewer's demo switch).

import { computeCrossChainFeeMicroUsd, FEE_TIERS } from "@/lib/launchpad/fees";

/** Above this round-trip cost the route is "thin": it still arms, but the
 *  cost is said before the tap that spends. */
export const STOCK_THIN_BPS = 300;

/** How long an armed buy stays armed: long enough to read the all-in figure,
 *  short enough that a stale arm can never fire later. */
export const STOCK_ARM_MS = 8_000;

/** The ticket's quick-fill row and slider stop here; MAX never exceeds it. */
export const STOCK_MAX_ORDER_USD = 15_000;

/** "$50" for a whole size, "$50.50" otherwise — a size the user chose. */
export function money(usd: number): string {
  return Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`;
}

/** Micro-USD to "$50.35" — two decimals always: this is a total, not a size.
 *  Rounded UP to the cent: a figure the user is about to SPEND is never
 *  understated ($5 at 0.70% on top is $5.035 → "$5.04", never "$5.03"). */
export function microMoney(micro: bigint): string {
  const cents = (micro + 9_999n) / 10_000n; // ceil(micro / 10⁴), micro ≥ 0
  return `$${(Number(cents) / 100).toFixed(2)}`;
}

const NOTHING_CHARGED = /nothing (new )?(was|has been) (charged|bought)/i;

/** The arm sentence: the all-in figure, and a thin route's cost first. */
export function armSentence(
  symbol: string,
  amountUsd: number,
  p: { notionalMicroUsd: bigint; sigmaFeeMicroUsd: bigint; costBps: number }
): string {
  const total = p.notionalMicroUsd + p.sigmaFeeMicroUsd;
  const confirm =
    `Tap again to spend ${microMoney(total)} on ${symbol} ` +
    `(incl. ${microMoney(p.sigmaFeeMicroUsd)} fee).`;
  return p.costBps > STOCK_THIN_BPS
    ? `${symbol} is thinly traded — this route costs ` +
        `${(p.costBps / 100).toFixed(1)}% of ${money(amountUsd)}. ${confirm}`
    : confirm;
}

/**
 * A refusal that happened BEFORE anything was locked (a dry run, a quote the
 * server refused, a request that never reached it): the server's own sentence
 * when it has one, made to name the token, and to say nothing was charged.
 * Never use it for a failure after the order went out.
 */
export function ticketRefusal(symbol: string, detail: string): string {
  let s = detail.trim() || `Couldn't price ${symbol} just now.`;
  if (!s.includes(symbol)) s = `${symbol}: ${s}`;
  if (!NOTHING_CHARGED.test(s)) s = `${s.replace(/[.\s]*$/, ".")} Nothing was charged.`;
  return s;
}

/** The rail has no stock sell: the Sell side refuses by name. */
export function stockSellRefusal(symbol: string): string {
  return `Selling ${symbol} isn't available from Sigma yet. Nothing was charged.`;
}

/** Never a real buy beside a sample price. */
export function stockDemoRefusal(symbol: string): string {
  return `${symbol} can't be bought while sample data is on. Nothing was charged.`;
}

/** The ticket and the bolt share one order per stock at a time. */
export function stockInFlightRefusal(symbol: string): string {
  return `An order for ${symbol} is already in progress. Nothing new was charged.`;
}

/** A route through deBridge adds the bridge's operating cost to what is
 *  SPENT (prependOperatingExpenses), and the dry run does not return that
 *  input — so no honest all-in figure exists to confirm. Refused before
 *  anything is armed; nothing was locked. */
export function stockBridgeRefusal(symbol: string): string {
  return `${symbol} would route through a bridge that adds its own operating cost to what you spend, so the total can't be stated up front. Nothing was charged.`;
}

/** The real quote came back different from what was confirmed — a bridge
 *  route, or a larger total. Not signed; the reservation frees itself once
 *  the built order can no longer land. */
export function stockNotSignedSentence(symbol: string, why: "bridge" | "moved"): string {
  return why === "bridge"
    ? `${symbol} would route through a bridge that adds its own operating cost to what you spend, so the total can't be stated up front. Nothing was signed — the money held for it is released within about a minute.`
    : `The total for ${symbol} changed after it was checked. Nothing was signed — the money held for it is released within about a minute. Price it again to see the new total.`;
}

/** The same order is being placed from another window: the server handed its
 *  unsent copy back instead of making a second one. */
export function stockReplayRefusal(symbol: string): string {
  return `You're already placing this ${symbol} order. Nothing new was charged.`;
}

/** The order is with Sigma and its answer is not back yet. It is followed until
 *  it is. Never "it may have gone through" (founder, 2026-12-24: "We don't want
 *  any little text informing buyers that they may have gone through"). */
export function stockUnconfirmedSentence(symbol: string): string {
  return `Your ${symbol} order is still confirming.`;
}

export function stockFilledSentence(symbol: string, amountUsd: number): string {
  return `Bought ${money(amountUsd)} of ${symbol} — it's in your wallet.`;
}

export function stockPendingSentence(symbol: string, amountUsd: number): string {
  return `Sent — ${money(amountUsd)} of ${symbol} is confirming.`;
}

export function stockLateFillSentence(symbol: string, amountUsd: number): string {
  return `${money(amountUsd)} of ${symbol} arrived — it's in your wallet.`;
}

/**
 * The largest notional, in whole cents, whose notional + Sigma's fee fits the
 * available USD balance — what MAX fills. Sigma's fee is `totalBps` of the
 * notional, ON TOP: notional × (1 + bps/10⁴) ≤ available. Rounded DOWN, and
 * capped at STOCK_MAX_ORDER_USD. The dry run stays authoritative: this only
 * suggests a size.
 */
export function maxStockNotionalUsd(availableMicroUsd: bigint, totalBps: number): number {
  if (availableMicroUsd <= 0n || !(totalBps >= 0)) return 0;
  const bps = BigInt(Math.round(totalBps));
  const notionalMicro = (availableMicroUsd * 10_000n) / (10_000n + bps);
  const cents = Number(notionalMicro / 10_000n); // micro-USD → whole cents, down
  return Math.min(cents / 100, STOCK_MAX_ORDER_USD);
}

/**
 * MAX for any registry stock. A Solana stock pays the non-platform Solana tier
 * (0.70% on top); a Base / Robinhood stock token is a bridged buy and pays the
 * cross-chain bands (flat $0.10 under $5, 2% to $47.50, flat $0.95 to $190,
 * 0.5% above) — the same schedule the quote route charges. Unreferred, the
 * larger fee, so MAX never fills an order the quote then refuses.
 */
export function maxStockNotionalUsdFor(chain: string, availableMicroUsd: bigint): number {
  if (chain === "solana") {
    return maxStockNotionalUsd(availableMicroUsd, FEE_TIERS.nonplatform_solana.totalBps);
  }
  if (availableMicroUsd <= 0n) return 0;
  // n + fee(n) never decreases as n grows (the bands meet at every
  // breakpoint), so binary-search the largest whole-cent notional that fits.
  let lo = 0n;
  let hi = availableMicroUsd / 10_000n;
  const cap = BigInt(STOCK_MAX_ORDER_USD * 100);
  if (hi > cap) hi = cap;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    const n = mid * 10_000n;
    if (n + computeCrossChainFeeMicroUsd(n) <= availableMicroUsd) lo = mid;
    else hi = mid - 1n;
  }
  return Number(lo) / 100;
}
