// What the account says of an order this phone sent.
//
// Founder: "Why would an outcome be unclear? ... we should instantly almost
// know what is executing on the front end and the back end." On a weak signal
// an order can go through while its answer is lost. The account knows, and this
// reads it there, by three rules:
//
//   • ONLY AN ACCOUNT READ AFTER THE SEND MAY ANSWER (`readAt`). One read before
//     it shows no trade whatever happened, and "not traded" said from that is an
//     invitation to trade twice.
//   • WHAT IS OPEN COMES FIRST. The size of the position is in every read of the
//     account. The list of fills can come a moment after it, and is short.
//   • A FILL COUNTS ONCE. One on the other side is not this order's, and nor is
//     one of an order already told as done, which the list may show late.
//
// A LIMIT ORDER is found by its own marks: the way it goes and its price, among
// the orders that were not there before it. The levels it carries are listed twice,
// under it and beside it (withoutCarried).
//
// Pure: no React, no clock, nothing sent. perpSent.check.ts runs it.

import type { TestnetAccount } from "../useTestnet";
import { closedPart, sideOfSize, tradeResult, type PerpHeld, type PerpResult, type PerpSide } from "./perpMath";

type Position = TestnetAccount["positions"][number];
type Resting = TestnetAccount["orders"][number];
export type LevelKind = "tp" | "sl";

/** What is open in a market, on an account. */
export const positionIn = (account: Pick<TestnetAccount, "positions"> | null, coin: string): Position | null =>
  account?.positions.find((one) => one.coin === coin && one.size !== 0) ?? null;

export function heldIn(account: Pick<TestnetAccount, "positions"> | null, coin: string): PerpHeld | null {
  const p = positionIn(account, coin);
  return p && { coins: p.size, entry: p.entryPx, leverage: p.leverage.value };
}

/** The ids of the fills an account lists for a market; null when its list
 *  could not be read, so that one listed later is not taken for a new one. */
export const fillsIn = (account: Pick<TestnetAccount, "fills" | "fillsKnown"> | null, coin: string): ReadonlySet<number> | null =>
  account === null || account.fillsKnown === false
    ? null
    : new Set(account.fills.flatMap((f) => (f.coin === coin && f.tid != null ? [f.tid] : [])));

/** An order as it went out, and what was there before it. */
export interface Sent {
  buy: boolean;
  /** It only takes from what is open. */
  closes: boolean;
  leverage: number;
  /** The levels wanted with it. */
  takeProfit?: number;
  stopLoss?: number;
  held: PerpHeld | null;
  /** The fills listed before it (fillsIn). */
  seen: ReadonlySet<number> | null;
  /** The orders already told as done. */
  told: ReadonlySet<number>;
  /** When its answer was lost, on this phone's clock. */
  at: number;
  /** It rests on the book, and comes off before anything is said of it. */
  oid?: number;
}

export interface Traded {
  coins: number;
  priceUsd: number;
  /** Its order's id; 0 while the account does not list its fills. */
  oid: number;
}

/** What an account read after an order went out shows of it: null when there
 *  is no sign of it there. */
export function tradedSince(
  sent: Sent,
  coin: string,
  account: Pick<TestnetAccount, "positions" | "fills">,
  /** The price now: what a close is told at until its fills are listed. */
  marketUsd: number | null
): Traded | null {
  const is = heldIn(account, coin);
  const was = sent.held;
  const way = sent.buy ? 1 : -1;
  const moved = ((is?.coins ?? 0) - (was?.coins ?? 0)) * way;
  const { seen, told } = sent;
  const fills = seen
    ? account.fills.filter(
        (f) =>
          f.coin === coin &&
          f.side === (sent.buy ? "buy" : "sell") &&
          f.tid != null &&
          !seen.has(f.tid) &&
          !(f.oid != null && told.has(f.oid))
      )
    : [];
  const listed = fills.reduce((sum, f) => sum + f.size, 0);
  const listedAt = listed > 0 ? fills.reduce((sum, f) => sum + f.size * f.price, 0) / listed : null;
  const coins = Math.max(listed, moved);
  if (!(coins > 1e-9)) return null;
  const oid = fills.find((f) => f.oid != null)?.oid ?? 0;
  if (listedAt !== null && listed >= coins * 0.999) return { coins, priceUsd: listedAt, oid };
  // It opened or added, so the position's average price says what it cost.
  if (is && Math.sign(is.coins) === way && (!was || Math.sign(was.coins) === way)) {
    const priceUsd = (is.coins * is.entry - (was ? was.coins * was.entry : 0)) / (is.coins - (was?.coins ?? 0));
    if (priceUsd > 0) return { coins, priceUsd, oid };
  }
  return { coins, priceUsd: listedAt ?? marketUsd ?? is?.entry ?? was?.entry ?? 0, oid };
}

/** What a trade made of what was open before it. */
export function resultOf(sent: Sent, { coins, priceUsd }: Pick<Traded, "coins" | "priceUsd">): PerpResult {
  const was = sent.held;
  if (!sent.closes || !was) {
    return tradeResult(was, { side: sent.buy ? "long" : "short", coins, price: priceUsd, leverage: sent.leverage });
  }
  // A close never opens anything, whatever was open when it was sent.
  const closed = closedPart(was, coins, priceUsd);
  const rest = was.coins - Math.sign(was.coins) * coins;
  return { held: closed.whole ? null : { ...was, coins: rest }, closed, openedUsd: 0, turned: false };
}

/** The orders but for the levels that a waiting one carries. The venue lists each of
 *  those beside it as well, under the same id: they are no levels of what is open. */
export function withoutCarried<T extends Pick<Resting, "oid" | "attached">>(orders: readonly T[]): T[] {
  const carried = new Set(orders.flatMap((o) => (o.attached ?? []).map((one) => one.oid)));
  return orders.filter((o) => !carried.has(o.oid));
}

/** The levels waiting on a trade of a side: what closes it, at a price. */
const levelsOf = (account: Pick<TestnetAccount, "orders">, coin: string, side: PerpSide) =>
  withoutCarried(account.orders).filter((o) => o.coin === coin && o.trigger && o.reduceOnly === true && o.side === (side === "long" ? "sell" : "buy"));

/** Those that came with an order. They are of that order's size: an amount
 *  added later is not theirs, and they wait on when the trade is gone. */
export const looseLevels = (account: Pick<TestnetAccount, "orders"> | null, coin: string, held: PerpHeld | null): number[] =>
  account && held ? levelsOf(account, coin, sideOfSize(held.coins)).flatMap((o) => (o.positionTpsl === true ? [] : [o.oid])) : [];

/** Two levels are one when they agree to the venue's five figures. */
export const sameLevel = (a: number | null, b: number | null): boolean =>
  a == null || b == null ? a === b : Math.abs(a / b - 1) < 0.0001;

/** Which of the levels wanted with an order the account does not show. */
export function levelsMissing(sent: Pick<Sent, "buy" | "takeProfit" | "stopLoss">, coin: string, account: Pick<TestnetAccount, "orders"> | null): LevelKind[] {
  const there = account ? levelsOf(account, coin, sent.buy ? "long" : "short") : [];
  const stands = (kind: LevelKind, at: number | undefined) =>
    at === undefined || there.some((o) => o.trigger?.kind === kind && sameLevel(o.trigger.price, at));
  return [
    ...(stands("tp", sent.takeProfit) ? [] : (["tp"] as const)),
    ...(stands("sl", sent.stopLoss) ? [] : (["sl"] as const)),
  ];
}

// ── A limit order ───────────────────────────────────────────────────────────

/** A limit order that waits for its price. */
export interface PerpLimit {
  oid: number;
  side: PerpSide;
  priceUsd: number;
  coins: number;
  /** What it comes to at its own price. */
  usd: number;
  /** What it would be opened at: the account has one for each market. */
  leverage: number;
  /** The levels it carries. They wait with it and start once it has filled. */
  takeProfitUsd: number | null;
  stopLossUsd: number | null;
  at: number;
}

/** The limit orders that wait in a market, the newest first: the levels of what is
 *  open are none, and nor is one that only takes from it. */
export const waitingIn = (account: Pick<TestnetAccount, "orders"> | null, coin: string): Resting[] =>
  (account?.orders ?? []).filter((o) => o.coin === coin && !o.trigger && o.reduceOnly !== true).sort((a, b) => b.at - a.at);

export function limitOf(order: Resting, leverage: number): PerpLimit {
  const level = (kind: LevelKind) => order.attached?.find((one) => one.kind === kind)?.price ?? null;
  return {
    oid: order.oid,
    side: order.side === "buy" ? "long" : "short",
    priceUsd: order.price,
    coins: order.size,
    usd: order.price * order.size,
    leverage,
    takeProfitUsd: level("tp"),
    stopLossUsd: level("sl"),
    at: order.at,
  };
}

/** A limit order as it went out. */
export interface LimitSent extends Sent {
  /** Its price, in the figures the venue takes. */
  priceUsd: number;
  /** The orders that waited there before it. */
  resting: ReadonlySet<number>;
}

/** That order, where an account read after it shows it waiting. */
export const restingSince = (sent: LimitSent, coin: string, account: Pick<TestnetAccount, "orders">): Resting | null =>
  waitingIn(account, coin).find((o) => (o.side === "buy") === sent.buy && !sent.resting.has(o.oid) && sameLevel(o.price, sent.priceUsd)) ?? null;

/** What an account lists of one order's fills. */
export function fillsOf(account: Pick<TestnetAccount, "fills">, coin: string, oid: number): Traded | null {
  const fills = account.fills.filter((f) => f.coin === coin && f.oid === oid);
  const coins = fills.reduce((sum, f) => sum + f.size, 0);
  return coins > 0 ? { coins, priceUsd: fills.reduce((sum, f) => sum + f.size * f.price, 0) / coins, oid } : null;
}

/** A limit order that is off the list because it filled, as it filled; null while the
 *  account lists no fill of it. */
export function filledAs(order: PerpLimit, coin: string, account: Pick<TestnetAccount, "fills">): PerpLimit | null {
  const got = fillsOf(account, coin, order.oid);
  if (!got) return null;
  // The account lists its newest few fills: where they are all this one's, it had more.
  const coins = got.coins < order.coins && account.fills.every((f) => f.oid === order.oid) ? order.coins : got.coins;
  return { ...order, coins, priceUsd: got.priceUsd, usd: coins * got.priceUsd };
}
