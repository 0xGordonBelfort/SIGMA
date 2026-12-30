// Spot orders: what the bell says of an order, and where its row leads.
// Client-safe and pure: the bell's row renderer (NotificationRow) and anything
// else that names an order in one line read it from here.
//
// A bell row is written when an order is ready, when its trade turns up after
// its slide was over, and when it ends by its date or without its last slide
// settled (machine.ts `moveRings`). It is READ later, and by then the order may
// have filled, been cancelled, or gone back to waiting. So the line is worded
// from the order as it is WHEN THE ROW IS READ, never from the moment the row
// was written: only an order that is still ready invites a slide. And only by the
// order's NEWEST row: one that was ready three times and filled once has two rows
// that its level was reached, and one that it filled. A desktop has it as one line,
// a phone's alerts in parts.

import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { fmtUsd } from "@/lib/thesis/math";
import { ORDER_KIND_WORDS, endedLine, readyLine } from "./copy";
import type { OrderKind, OrderStatus } from "./types";

/** The part of an order a bell row needs. `levelUsd` crosses the wire as a
 *  string, as every order's level does (a float would round a sub-cent level
 *  into another one). */
export interface OrderNotice {
  id: string;
  kind: OrderKind;
  status: OrderStatus;
  chain: string;
  address: string;
  /** The asset's ticker, as the server read it when the order was placed. */
  label: string;
  levelUsd: string;
  /** This row was written when the order's end date passed. */
  ended?: boolean;
  /** The order has had news since, with a row of its own. This one says no more than that
   *  its level was reached, or that its end date had passed. */
  past?: boolean;
  /** It is a limit buy with a take profit or a stop of its own. */
  carried?: boolean;
  /** It was to fill by itself, and there was not enough of what was set aside for it as
   *  this row was written. */
  spent?: boolean;
  /** Of one that has filled: the dollars that were traded, at what price, and when. */
  filledUsd?: number | null;
  filledPriceUsd?: number | null;
  filledAt?: number | null;
}

/** How the order stands, as far as this row goes. */
const stands = (n: OrderNotice): OrderStatus => (!n.past ? n.status : n.ended ? "expired" : "open");

/**
 * A level in dollars as the token page's chart writes an order's level: the
 * thesis row's own format (thesis/math `fmtUsd`), less the cents of a
 * whole-dollar figure. "$1,400", "$0.50", "$0.00000031". Null when the level
 * is not a positive number: a figure that cannot be read is not printed.
 */
export function orderLevelText(levelUsd: string | number): string | null {
  const n = typeof levelUsd === "number" ? levelUsd : Number(levelUsd);
  if (!Number.isFinite(n) || !(n > 0)) return null;
  return fmtUsd(n).replace(/\.00$/, "");
}

/**
 * The bell's line for an order. The row prints the owner's own name before it
 * (the row is theirs: they are its actor and its recipient), so it opens with
 * a dash, as the price alert's line does.
 *
 *   ready (triggered)   "— your stop loss on DOGE reached $0.12. Slide to fill
 *                        it." (also after a slide that came to nothing: the
 *                        line says what there is to do; and where the money of one
 *                        that fills by itself had been spent, that too)
 *   filled              "— your stop loss on DOGE filled."
 *   failed              "— your stop loss on DOGE at $0.12 has ended." (of a
 *                        limit buy that carried its own exits, also that they
 *                        were not set)
 *   the row of an end date that passed
 *                       "— your limit buy on DOGE at $0.12 has ended. Its end
 *                        date passed."
 *   anything else       "— your stop loss on DOGE reached $0.12."
 *                       (waiting again, being filled, cancelled, ended, or told
 *                       of since by a newer row: the level WAS reached, and
 *                       there is nothing to slide)
 */
export function orderNoticeLine(n: OrderNotice): string {
  const what = ORDER_KIND_WORDS[n.kind] ?? "order";
  const label = n.label.trim() || "this token";
  const status = stands(n);
  if (status === "filled") return `— your ${what} on ${label} filled.`;
  const levelText = orderLevelText(n.levelUsd) ?? "its price";
  if (status === "failed") return endedLine({ kind: n.kind, label, levelText, carried: n.carried });
  if (n.ended && status === "expired") return endedLine({ kind: n.kind, label, levelText, date: true });
  if (status === "triggered") return readyLine({ kind: n.kind, label, levelText, spent: n.spent });
  return `— your ${what} on ${label} reached ${levelText}.`;
}

/** What stands out of an order that has filled, on a phone. */
const FILLED_WORDS: Record<OrderKind, string> = {
  "limit-buy": "Limit order filled",
  "limit-sell": "Limit order filled",
  "take-profit": "Take profit hit",
  "stop-loss": "Stop loss hit",
};

/**
 * The same news in the parts that a phone's alerts have (components/alerts/phone): the
 * words that stand out, what follows them, and a line under both.
 *
 *   filled          "Limit order filled" / "$100 of DOGE at $0.12"
 *   anything else   the line above: "Your stop loss on DOGE" "reached $0.12" /
 *                   "Slide to fill it"
 */
export function orderNoticeParts(n: OrderNotice): { lead: string; says: string; under: string | null } {
  const label = n.label.trim() || "this token";
  if (stands(n) === "filled") {
    const [usd, price] = [n.filledUsd, n.filledPriceUsd].map((x) => (typeof x === "number" ? orderLevelText(x) : null));
    return { lead: FILLED_WORDS[n.kind] ?? "Order filled", says: "", under: `${usd ? `${usd} of ` : ""}${label}${price ? ` at ${price}` : ""}` };
  }
  const lead = `— your ${ORDER_KIND_WORDS[n.kind] ?? "order"} on ${label}`;
  const [says, ...more] = orderNoticeLine(n).slice(lead.length + 1, -1).split(". ");
  return { lead: lead.replace("— y", "Y"), says, under: more.join(". ") || null };
}

/** When what the row says was news: as it was written, and a fill that came later when it
 *  came. (One that was found hours after it was made is news as it is found, and its owner's
 *  bell has rung just then.) */
export function orderNoticeAt(n: OrderNotice, writtenAt: number): number {
  return stands(n) === "filled" ? Math.max(n.filledAt ?? writtenAt, writtenAt) : writtenAt;
}

/**
 * Where the row leads, naming the order.
 *
 * A launch: its own page. A STOCK has no page of its own: the token page knows
 * Sigma's launches only, and answers "Token not found" for a stock's address.
 * So a stock's row leads home. Its Stocks list holds every stock on Solana,
 * and a row there opens the ticket that buys it. The few on Base are not on
 * that list, and no page opens one by its address: home is the nearest there
 * is for them too.
 */
export function orderNoticeHref(n: OrderNotice): string {
  const order = `order=${encodeURIComponent(n.id)}`;
  if (stockTokenFor(n.chain, n.address)) return `/feed?${order}`;
  return `/trade-view-v2/${encodeURIComponent(n.address)}?${order}`;
}
