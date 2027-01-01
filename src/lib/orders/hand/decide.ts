// Spot orders: how the hand (hand.ts) prices a trade, and what it does after one
// that did not go through. Pure. hand.check.ts runs it.

import {
  HAND_BACK_AFTER_TRIES,
  HAND_KIND_COMES_BY,
  LATER_MOST_MS,
  LATER_MS,
  MONEY_SLACK,
  NEXT_TRY_MOST_MS,
  OWN_PRICE_WITHIN_BPS,
  STOP_STEPS_BPS,
  TELL_AFTER_MS,
  TELL_AFTER_TRIES,
} from "../constants";
import { tokensToSell } from "../fill";
import { ORDER_SIDE, type FillSizing, type OrderKind, type OrderRecord } from "../types";
import { baseUnits, inWhole } from "../units";
import type { Said } from "../permit/ports";
import type { Cannot, Offer, TradeAsk, Try } from "./ports";

/** The price a trade of this order may not be worse than, on the whole of it.
 *  Null for a stop, which gets out at what there is. */
export function worstUsd(order: Pick<OrderRecord, "kind" | "levelUsd">): number | null {
  if (order.kind === "stop-loss") return null;
  const part = OWN_PRICE_WITHIN_BPS / 10_000;
  return order.levelUsd * (ORDER_SIDE[order.kind] === "buy" ? 1 + part : 1 - part);
}

/** How much less than the market offers a try may bring: a few percent, and more
 *  on each next one. (On a limit order and a take profit its own price stands
 *  behind that, whatever this comes to.) */
export const withinBps = (tries: number): number => STOP_STEPS_BPS[Math.min(Math.max(0, tries), STOP_STEPS_BPS.length - 1)];

/** How long the next try waits after `tries` that did not go through: the first
 *  goes again at once, and none waits longer than a minute. */
export const waitAfter = (tries: number): number => (tries <= 1 ? 0 : Math.min(NEXT_TRY_MOST_MS, 5_000 * 2 ** (tries - 2)));

/** ... and after one that could not even be made because something did not
 *  answer: a little, and longer the longer that has gone on. */
export const waitLater = (readyFor: number): number => Math.min(LATER_MOST_MS, Math.max(LATER_MS, readyFor / 20));

/** What comes first where an account has several to make, and what is not left
 *  off a list that is too short for all of them (permit/grants.ts): what gets
 *  out, then what takes a profit, then what buys. */
export const COMES: Record<OrderKind, number> = { "stop-loss": 0, "take-profit": 1, "limit-sell": 2, "limit-buy": 3 };

/**
 * In what turn the orders of a look are seen to. There can be more of them than it
 * has time for, and none may be left out look after look without a word:
 *   • first what has a trade under way, and what is at its level with its owner not
 *     told yet; then those whose owner knows (hand.ts, rule 4)
 *   • everybody's first before anybody's second, and a kind that comes first
 *     (`COMES`) ahead of a few more of its own account's: so nobody can hold up the
 *     others with many orders that no market takes
 *   • among equals, by chance
 */
export function inTurn<T extends { order: OrderRecord }>(jobs: readonly T[], random: () => number): T[] {
  const nth = new Map<string, number>();
  const turn = ({ order }: T): [number, number, number] => {
    if (order.status === "filling") return [0, 0, random()];
    const its = `${order.userId} ${order.kind}`;
    const n = nth.get(its) ?? 0;
    nth.set(its, n + 1);
    return [wasTold(order) ? 1 : 0, COMES[order.kind] * HAND_KIND_COMES_BY + n, random()];
  };
  return [...jobs]
    .sort((a, b) => (a.order.triggeredAt ?? 0) - (b.order.triggeredAt ?? 0))
    .map((job) => ({ job, at: turn(job) }))
    .sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.at[2] - b.at[2])
    .map(({ job }) => job);
}

// ─────────────────────────── one trade's figures ───────────────────────────

/** The coin's decimal places, those of what it is paid for in, and what one of
 *  that is worth in dollars. */
export interface Money {
  decimals: number;
  payDecimals: number;
  payUsd: number;
}

const more = (a: bigint, b: bigint): bigint => (a > b ? a : b);

/**
 * What a trade comes to that pays `pays` and is told it will bring `brings`.
 * `floor`: the figure that its market holds the trade's own least against, where
 * that is under what it says it brings.
 */
export function offerOf(ask: Pick<TradeAsk, "order" | "permit" | "worstUsd" | "withinBps">, m: Money, pays: bigint, brings: bigint, floor = brings): Offer {
  const buying = ORDER_SIDE[ask.order.kind] === "buy";
  const paid = inWhole(pays, buying ? m.payDecimals : m.decimals);
  const got = inWhole(brings, buying ? m.decimals : m.payDecimals);
  const priceUsd = buying ? (paid * m.payUsd) / got : (got * m.payUsd) / paid;
  // What it must bring at its own price ... (and the wallet's list names the
  // fewest tokens a buy may take).
  let must = 0n;
  if (ask.worstUsd !== null) {
    must = buying
      ? baseUnits((paid * m.payUsd) / ask.worstUsd, m.decimals, true)
      : baseUnits((paid * ask.worstUsd) / m.payUsd, m.payDecimals, true);
  }
  if (buying && ask.permit.grant.least !== null) must = more(must, BigInt(ask.permit.grant.least));
  // ... and by what the market offers right now.
  const near = (floor * BigInt(10_000 - ask.withinBps)) / 10_000n;
  return { pays, brings, least: more(more(near, must), 1n), priceUsd, meets: brings > 0n && brings >= must };
}

/** How many a sell of this size sells of what is held. Null: it is in dollars,
 *  and its market says how many those are. */
export function unitsToSell(sizing: FillSizing, held: bigint, decimals: number): bigint | null {
  if ("usd" in sizing) return null;
  if ("pct" in sizing) return sizing.pct >= 100 ? held : (held * BigInt(Math.round(sizing.pct * 100))) / 10_000n;
  const has = inWhole(held, decimals);
  const sells = tokensToSell(sizing.tokens, has);
  if (sells === has) return held;
  const units = baseUnits(sells, decimals);
  return units < held ? units : held;
}

export const cannot = (why: Cannot["cannot"], said: string): Cannot => ({ cannot: why, why: said });

/** No signature was to be had. */
export function unsigned({ trouble, said }: Extract<Said<never>, { ok: false }>): Cannot {
  if (trouble === "later") return cannot("later", `Privy: ${said}`);
  return cannot(trouble === "wrong" ? "owner" : "refused", `Privy: ${said}`);
}

/** What a buy spends of its chain's coin: what its dollars come to, and never more
 *  than was set aside for it (`most`, types.ts `payMostRaw`); or what there is, where
 *  that is short of it by next to nothing. Null: it is not there. */
export function toSpend(dollars: bigint, most: bigint | null, has: bigint, keeps: bigint): bigint | null {
  const wants = most === null || dollars < most ? dollars : most;
  const there = has - keeps;
  if (there >= wants) return wants;
  return there > 0n && Number(wants - there) <= Number(wants) * MONEY_SLACK ? there : null;
}

/** The record of these tries, for the readiness the order is in now. */
export function triesOf(order: Pick<OrderRecord, "id" | "triggeredAt">, kept: Try | undefined): Try {
  const readyAt = order.triggeredAt ?? 0;
  if (kept && kept.readyAt === readyAt) return kept;
  // Ready anew: they count from nothing. What is known of the last trade stays.
  return { orderId: order.id, readyAt, tries: 0, nextAt: null, slide: kept?.slide ?? 0, sent: kept?.sent ?? null, settled: kept?.settled ?? false };
}

/** Has its owner been told that it is ready, this time? */
export const wasTold = (order: Pick<OrderRecord, "lastNotifiedAt" | "triggeredAt">): boolean =>
  order.lastNotifiedAt !== null && order.lastNotifiedAt >= (order.triggeredAt ?? 0);

export type AfterTries = "go-on" | "tell" | "hand-back";

/** After so many that did not go through: go on, go on and tell its owner, or
 *  leave it to them. */
export function afterTries(tries: number): AfterTries {
  if (tries >= HAND_BACK_AFTER_TRIES) return "hand-back";
  return tries >= TELL_AFTER_TRIES ? "tell" : "go-on";
}

/** Its price has been there this long with no trade to be had: its owner is told. */
export const waitedLong = (order: Pick<OrderRecord, "triggeredAt">, now: number): boolean => order.triggeredAt !== null && now - order.triggeredAt >= TELL_AFTER_MS;
