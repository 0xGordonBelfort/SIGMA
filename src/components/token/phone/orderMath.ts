// The chart's orders: a limit order and a take profit / stop loss pair, set
// from the token page's range row (LimitOrder.tsx, TakeProfitStop.tsx). Pure:
// no React, no fetch, no clock of its own. orderMath.check.ts runs every rule.
//
// Founder, 2026-12-23: "to the right of ALL, is a seri[e]s of three buttons.
// What I want to do is add in two more small little icon buttons. A clock icon
// for limit orders, the user should be able to deploy a limit order straight
// from looking at the chart. Even if he doesn't already have a position or
// even if he does have an open position, maybe he's looking to gain more
// exposure or sell small haircuts of profits. The second small icon button
// added to this row is a target symbol. For TP/ SL which means take profits
// and stop loss. They should be able to activate and utilize these mechanics
// on a stock, on a meme, on an alt coin, NFT token. Anything on our platform
// that has a chart."
//
// ── ⚠️ WHAT IS BEHIND AN ORDER TODAY: NOTHING THAT CAN FILL IT ──
// Read before wiring anything to these. On 2026-12-23 the app has, for every
// spot asset (a Solana launch, a Robinhood launch, a registry stock, an
// outside token):
//   • no table to keep an order in, no route to place one, nothing that
//     watches a price and acts (features/automation is a list in the browser
//     and a dry run; the price alerts' five-minute sweep only notifies);
//   • no way for Sigma to trade for a user who is not there: every spot trade
//     is signed in the browser, by the user's wallet, at the moment it is
//     made, and the app holds no key that can sign for them (the multi-wallet
//     design chose that on purpose and left a signer "only after counsel has
//     opined").
// A stock cannot be sold from Sigma at all yet, and an outside token cannot be
// traded here either way. Only perps has resting limit orders and TP / SL,
// on Hyperliquid's test network, and perps has no phone page.
// So an order made on these screens is KEPT IN THE BROWSER (useTokenOrders)
// and DRAWN ON THE CHART, and nothing fills it. For that reason the two
// buttons are offered in development builds only (PhoneTokenPage), by the
// founder's own rule for a control that cannot act yet (2026-10-19, pinned by
// verify-honest-actions: "wired to the real server path ... or hidden until
// it can be"). A stop loss that looks armed and is not is the worst case of
// what that rule is for. Told to him, with what a real one needs: an orders
// table, a watcher, and above all his decision on who signs when the user is
// away.

import { targetUsdText } from "./targetPick";

export type OrderKind = "limit-buy" | "limit-sell" | "take-profit" | "stop-loss";

export interface TokenOrder {
  id: string;
  kind: OrderKind;
  /** The level, as a price in dollars. */
  priceUsd: number;
  /** A limit order's size in dollars: what to spend (a buy), or how much of
   *  the position to sell at today's price (a sell typed as dollars). Null:
   *  the size is a share of the position (`pct`), or all of it. */
  usd: number | null;
  /** A sell's share of the position, 1 to 100, where its percent chip set it.
   *  A take profit and a stop loss sell all of it. */
  pct: number | null;
  /** When it was placed, in milliseconds. */
  at: number;
}

export const ORDER_NAME: Record<OrderKind, string> = {
  "limit-buy": "Limit buy",
  "limit-sell": "Limit sell",
  "take-profit": "Take profit",
  "stop-loss": "Stop loss",
};

/** Buys are green and sells rose, as the page's Buy and Sell are. A take
 *  profit is green and a stop loss rose, as the perps ticket draws them. */
export const ORDER_TONE: Record<OrderKind, "up" | "down"> = {
  "limit-buy": "up",
  "limit-sell": "down",
  "take-profit": "up",
  "stop-loss": "down",
};

/** A level that waits OVER today's price (a limit sell, a take profit) or
 *  under it (a limit buy, a stop loss). */
export const ORDER_ABOVE: Record<OrderKind, boolean> = {
  "limit-buy": false,
  "limit-sell": true,
  "take-profit": true,
  "stop-loss": false,
};

/** Why a level cannot stand where it is, in the words its button says; null
 *  when it can. An order on the wrong side of today's price would not wait:
 *  a limit buy over the price is simply a buy now, and a stop over it would
 *  go off at once. */
export function levelProblem(kind: OrderKind, priceUsd: number | null, nowUsd: number | null): string | null {
  if (priceUsd == null || !Number.isFinite(priceUsd) || !(priceUsd > 0)) return null;
  if (nowUsd == null || !Number.isFinite(nowUsd) || !(nowUsd > 0)) return null;
  if (ORDER_ABOVE[kind]) return priceUsd > nowUsd ? null : "Set it over today's price";
  return priceUsd < nowUsd ? null : "Set it under today's price";
}

/** "Buy $100.00 at $1,400", "Sell 25% at $1,650", "Sell all at $2,000". */
export function orderWords(order: Pick<TokenOrder, "kind" | "priceUsd" | "usd" | "pct">): string {
  const at = `at ${targetUsdText(order.priceUsd)}`;
  if (order.kind === "limit-buy") return `Buy ${money(order.usd)} ${at}`;
  if (order.pct != null && order.pct < 100) return `Sell ${Math.round(order.pct)}% ${at}`;
  if (order.usd != null && order.kind === "limit-sell") return `Sell ${money(order.usd)} ${at}`;
  return `Sell all ${at}`;
}

function money(usd: number | null): string {
  if (usd == null || !Number.isFinite(usd)) return "—";
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The orders as the chart's own levels, in its unit (market cap): a dashed
 *  line with the order's name where the level is in view, its name and
 *  figure at the plot's edge where it is not (TokenChart `levels`). */
export function orderLevels(
  orders: readonly TokenOrder[],
  priceUsd: number | null,
  capUsd: number | null
): { value: number; label: string; text: string }[] {
  if (priceUsd == null || !(priceUsd > 0) || capUsd == null || !(capUsd > 0)) return [];
  return orders.map((o) => ({ value: capUsd * (o.priceUsd / priceUsd), label: ORDER_NAME[o.kind], text: targetUsdText(o.priceUsd) }));
}

/** A new order laid into the list. A take profit and a stop loss are one of
 *  a kind for a token (the new one takes the old one's place); limit orders
 *  stand side by side, newest first. */
export function withOrder(orders: readonly TokenOrder[], order: TokenOrder): TokenOrder[] {
  const single = order.kind === "take-profit" || order.kind === "stop-loss";
  return [order, ...orders.filter((o) => (single ? o.kind !== order.kind : o.id !== order.id))];
}

/** A stored order, checked: anything else in the browser's storage is left out. */
export function soundOrder(v: unknown): TokenOrder | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<TokenOrder>;
  if (typeof o.id !== "string" || !o.id) return null;
  if (o.kind !== "limit-buy" && o.kind !== "limit-sell" && o.kind !== "take-profit" && o.kind !== "stop-loss") return null;
  if (typeof o.priceUsd !== "number" || !Number.isFinite(o.priceUsd) || !(o.priceUsd > 0)) return null;
  const usd = typeof o.usd === "number" && Number.isFinite(o.usd) && o.usd > 0 ? o.usd : null;
  const pct = typeof o.pct === "number" && Number.isFinite(o.pct) && o.pct > 0 && o.pct <= 100 ? o.pct : null;
  if (o.kind === "limit-buy" && usd === null) return null;
  return { id: o.id, kind: o.kind, priceUsd: o.priceUsd, usd, pct, at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0 };
}
