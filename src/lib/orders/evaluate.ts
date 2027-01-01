// Spot orders: the evaluator. Given one order and one reading of its asset's
// price, what should happen to the order? Pure: no clock of its own, no
// fetch, no store. evaluate.check.ts runs every rule below.
//
// ── THE RULES, AND WHY EACH ONE IS THERE ──
//
// 1. NO PRICE IS NOT A PRICE. A reading that is missing, older than
//    MAX_PRICE_AGE_MS, stamped in the future, or not a positive number
//    decides nothing. An order is never moved on a figure the watcher did not
//    just read. This fails toward waiting: a watcher that has gone blind does
//    not fire stops off the last thing it saw, and the order's own
//    `lastPriceAt` lets a screen say that it is not being watched.
//
// 2. A LEVEL MUST BE SEEN REACHED TWICE. The first reading past the level
//    only starts a count (`pending`); the order becomes ready on a SECOND
//    reading, taken at least CONFIRM_AFTER_MS later and no more than
//    CONFIRM_WITHIN_MS later, that is still past it. One thin trade, one bad
//    tick of the dollar rate, or one stale answer from a node cannot set an
//    order off by itself: it has to still be true a moment later. The two
//    readings are told apart by their OWN time (`observedAt`), so one cached
//    answer read twice is one reading. A stock's two must be a full minute
//    apart (STOCK_CONFIRM_AFTER_MS): its price is one feed's. So must a
//    launch's while its dollar rate rests on one answer (`oneAnswer`).
//
//    AND TIME ONLY RUNS FORWARD. A reading older than one the order has
//    already been judged against decides nothing: two looks can overlap, a
//    node can be behind, and the older answer is not the news. For the same
//    reason a first sighting that a NEWER reading did not bear out is none,
//    whether or not its count was dropped then: the look that saw the price
//    away may have read the order before it was sighted.
//
// 3. REACHING IS INCLUSIVE; WAITING IS STRICT. An order is placed only with
//    its level strictly on its waiting side of the price (rules.ts), and it
//    is reached when the price is at the level or past it.
//
// 4. A READY ORDER THAT IS NOT FILLED GOES BACK TO WAITING, BUT NOT ON A
//    HAIR. Once the price has gone back past the level by REARM_BAND_FRACTION
//    the order is `open` again and can become ready on the next crossing.
//    Inside the band it stays ready, so a price resting on the level does not
//    flip it on every look. Nor in a hurry: it stays ready for at least
//    REARM_AFTER_MS, and goes back only on a reading taken after that. And
//    not without end: after MAX_TRIGGERS_PER_ORDER times it stays ready
//    until its owner fills or cancels it.
//
// 5. AN END DATE IS AN END DATE. It is checked first and needs no price.
//
// 6. A SPLIT IS NOT A FALL. A stock's level and its price are dollars per
//    SHARE. When the stock splits, the price of one falls with nobody any
//    poorer, and a buy that waits under it would look reached. What a TOKEN
//    costs does not move: only the count of shares that it stands for does.
//    So an order is judged in ITS OWN shares, whatever count the reading came
//    with (`inShares`): each process of the app keeps a count of its own, and
//    no wrong one makes a level look reached, or keeps one that was. The order
//    itself is put into the new shares, level and all, as a broker puts an
//    open order on the day of a split (`splitInto`), when the token says that
//    it has split, and on nobody else's word.

import {
  CONFIRM_AFTER_MS,
  CONFIRM_WITHIN_MS,
  MAX_CLOCK_SKEW_MS,
  MAX_PRICE_AGE_MS,
  MAX_TRIGGERS_PER_ORDER,
  REARM_AFTER_MS,
  REARM_BAND_FRACTION,
  SPLIT_FROM,
  STOCK_CONFIRM_AFTER_MS,
} from "./constants";
import { ORDER_WAITS_ABOVE, type OrderKind, type OrderRecord, type PriceObservation } from "./types";

/** The part of an order the evaluator reads. */
export interface WatchedOrder {
  kind: OrderKind;
  levelUsd: number;
  status: "open" | "triggered";
  pendingSince: number | null;
  expiresAt: number | null;
  /** How many times it has become ready so far. Absent means none. */
  triggerCount?: number;
  /** When it last became ready. Read only for a ready order. */
  triggeredAt?: number | null;
  /** The time of the newest reading it has been judged against, and what that
   *  one said. */
  lastPriceAt?: number | null;
  lastPriceUsd?: number | null;
}

export interface WatchPolicy {
  maxPriceAgeMs: number;
  maxClockSkewMs: number;
  confirmAfterMs: number;
  stockConfirmAfterMs: number;
  confirmWithinMs: number;
  rearmBandFraction: number;
  rearmAfterMs: number;
  maxTriggers: number;
}

export const DEFAULT_WATCH_POLICY: WatchPolicy = {
  maxPriceAgeMs: MAX_PRICE_AGE_MS,
  maxClockSkewMs: MAX_CLOCK_SKEW_MS,
  confirmAfterMs: CONFIRM_AFTER_MS,
  stockConfirmAfterMs: STOCK_CONFIRM_AFTER_MS,
  confirmWithinMs: CONFIRM_WITHIN_MS,
  rearmBandFraction: REARM_BAND_FRACTION,
  rearmAfterMs: REARM_AFTER_MS,
  maxTriggers: MAX_TRIGGERS_PER_ORDER,
};

export type Decision =
  /** Looked at with a usable price; nothing changes. */
  | { type: "none"; priceUsd: number; observedAt: number }
  /** Could not be judged (rule 1). Nothing changes. */
  | { type: "unpriced"; why: "no-price" | "old-price" | "bad-price" }
  /** First sighting past the level (rule 2). */
  | { type: "pending"; since: number; priceUsd: number; observedAt: number }
  /** A sighting that did not hold: the count is dropped. */
  | { type: "clear-pending"; priceUsd: number; observedAt: number }
  /** Confirmed: the order is ready. */
  | { type: "trigger"; priceUsd: number; observedAt: number }
  /** A ready order whose price went back (rule 4). */
  | { type: "rearm"; priceUsd: number; observedAt: number }
  /** Rule 5. */
  | { type: "expire" };

/** Is the level reached at this price? At the level counts (rule 3). */
export function levelReached(kind: OrderKind, priceUsd: number, levelUsd: number): boolean {
  return ORDER_WAITS_ABOVE[kind] ? priceUsd >= levelUsd : priceUsd <= levelUsd;
}

/** Has the price gone back past the level by the band (rule 4)? */
export function levelLeft(
  kind: OrderKind,
  priceUsd: number,
  levelUsd: number,
  bandFraction: number = REARM_BAND_FRACTION
): boolean {
  const band = levelUsd * bandFraction;
  return ORDER_WAITS_ABOVE[kind] ? priceUsd < levelUsd - band : priceUsd > levelUsd + band;
}

/** The reading's price if it may be used at `now`, or why it may not. */
export function usablePrice(
  obs: PriceObservation | null | undefined,
  now: number,
  policy: WatchPolicy = DEFAULT_WATCH_POLICY
): { ok: true; priceUsd: number; observedAt: number } | { ok: false; why: "no-price" | "old-price" | "bad-price" } {
  if (!obs) return { ok: false, why: "no-price" };
  const { priceUsd, observedAt } = obs;
  if (typeof priceUsd !== "number" || !Number.isFinite(priceUsd) || !(priceUsd > 0)) return { ok: false, why: "bad-price" };
  if (typeof observedAt !== "number" || !Number.isFinite(observedAt)) return { ok: false, why: "bad-price" };
  if (observedAt - now > policy.maxClockSkewMs) return { ok: false, why: "bad-price" };
  if (now - observedAt > policy.maxPriceAgeMs) return { ok: false, why: "old-price" };
  // A reading a moment ahead of this clock is a reading from now.
  return { ok: true, priceUsd, observedAt: Math.min(observedAt, now) };
}

/** Is a count of shares that moved by this factor a SPLIT? Not a dividend. */
export const isSplit = (by: number): boolean => by >= SPLIT_FROM || by <= 1 / SPLIT_FROM;

/** By how much two counts of a stock's shares differ, where that is a split:
 *  a fifth or more (SPLIT_FROM). Null where it is not: a dividend moves the
 *  count too, by a percent or so, and leaves a level where its owner set it.
 *  Null too where either is no count at all. */
function splitBetween(was: number | null | undefined, is: number | null | undefined): number | null {
  const counts = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  return counts(was) && counts(is) && isSplit(was / is) ? was / is : null;
}

/** Rule 6. A stock's reading, told in shares of which a token is `count`: the
 *  same price of the same token. As it is, where its own count differs by no
 *  split, and where there is no count to go by. */
export function inShares(obs: PriceObservation, count: number | null): PriceObservation {
  const by = splitBetween(obs.sharesPerToken, count);
  return by === null ? obs : { ...obs, priceUsd: obs.priceUsd * by, sharesPerToken: count as number };
}

/** An order's figures that are dollars per share, and the shares they are in. */
export type InShares = Pick<OrderRecord, "sharesPerToken" | "levelUsd" | "placedPriceUsd" | "triggeredPriceUsd">;

/** Rule 6. The order's figures in shares of which a token is `count`, by the
 *  token's own word, where the stock has split since they were written; null
 *  where there is nothing to do. */
export function splitInto(order: InShares, count: number | null): InShares | null {
  const by = splitBetween(order.sharesPerToken, count);
  if (by === null) return null;
  return {
    sharesPerToken: count,
    levelUsd: order.levelUsd * by,
    placedPriceUsd: order.placedPriceUsd * by,
    triggeredPriceUsd: order.triggeredPriceUsd === null ? null : order.triggeredPriceUsd * by,
  };
}

/** Which of two prices a level was set by: the one it is nearer to, by how many
 *  times the one is the other. (Both are the same token's, in two counts.) */
export const nearerTo = (levelUsd: number, a: number, b: number): "a" | "b" => (Math.abs(Math.log(levelUsd / b)) < Math.abs(Math.log(levelUsd / a)) ? "b" : "a");

/** What an order's history says of a split. */
export const splitLine = (was: number, is: number): string => `${was} to ${is} shares to the token`;

/** Has a reading newer than the first sighting shown the price away from the
 *  level again? */
function notBorneOut(o: WatchedOrder): boolean {
  if (o.pendingSince === null || typeof o.lastPriceAt !== "number" || typeof o.lastPriceUsd !== "number") return false;
  return o.lastPriceAt > o.pendingSince && !levelReached(o.kind, o.lastPriceUsd, o.levelUsd);
}

export function evaluateOrder(
  order: WatchedOrder,
  obs: PriceObservation | null | undefined,
  now: number,
  policy: WatchPolicy = DEFAULT_WATCH_POLICY
): Decision {
  // Rule 5.
  if (order.expiresAt !== null && now >= order.expiresAt) return { type: "expire" };

  // Rule 1.
  const price = usablePrice(obs, now, policy);
  if (!price.ok) return { type: "unpriced", why: price.why };
  const { priceUsd, observedAt } = price;

  // A level that is not a positive number can never be judged.
  if (!Number.isFinite(order.levelUsd) || !(order.levelUsd > 0)) return { type: "unpriced", why: "bad-price" };

  // Older than what it has already been judged against: no news.
  if (typeof order.lastPriceAt === "number" && observedAt < order.lastPriceAt) return { type: "none", priceUsd, observedAt };

  if (order.status === "triggered") {
    // Rule 4, with its bound: an order that has become ready as many times as
    // it may stays ready until its owner acts.
    if ((order.triggerCount ?? 0) >= policy.maxTriggers) return { type: "none", priceUsd, observedAt };
    // Only a reading taken a full minute AFTER the order became ready can
    // send it back. A reading from before it became ready says nothing about
    // now (a reading may be up to ninety seconds old), and the minute keeps a
    // price crossing a level back and forth from making the order ready on
    // every look.
    const readySince = order.triggeredAt ?? null;
    if (readySince !== null && observedAt < readySince + policy.rearmAfterMs) return { type: "none", priceUsd, observedAt };
    if (levelLeft(order.kind, priceUsd, order.levelUsd, policy.rearmBandFraction)) {
      return { type: "rearm", priceUsd, observedAt };
    }
    return { type: "none", priceUsd, observedAt };
  }

  // open
  // A reading from BEFORE the first sighting says nothing new, whichever side
  // of the level it is on: it can neither confirm that sighting nor un-see
  // it. (Two looks can overlap, and the slower one's reading is the older.)
  if (order.pendingSince !== null && observedAt < order.pendingSince) return { type: "none", priceUsd, observedAt };

  if (!levelReached(order.kind, priceUsd, order.levelUsd)) {
    return order.pendingSince !== null
      ? { type: "clear-pending", priceUsd, observedAt }
      : { type: "none", priceUsd, observedAt };
  }

  // Rule 2.
  if (order.pendingSince === null || notBorneOut(order)) return { type: "pending", since: observedAt, priceUsd, observedAt };
  const waited = observedAt - order.pendingSince;
  // The first sighting is too old to be confirmed by this one: count again.
  if (waited > policy.confirmWithinMs) return { type: "pending", since: observedAt, priceUsd, observedAt };
  const oneFeed = obs?.source === "stock-venue" || obs?.oneAnswer === true;
  const apart = oneFeed ? policy.stockConfirmAfterMs : policy.confirmAfterMs;
  if (waited >= apart) return { type: "trigger", priceUsd, observedAt };
  return { type: "none", priceUsd, observedAt };
}
