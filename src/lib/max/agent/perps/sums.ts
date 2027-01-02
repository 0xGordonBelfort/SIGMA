// The arithmetic behind a perps order of a model's: which market is meant, how much of it that
// is, what is free for it, where it would be lost. Pure, and every figure handed in is the
// exchange's own.
//
// ── EACH TRADE STANDS ON WHAT WAS PUT INTO IT, AND NOTHING ELSE ──
// The app's own perps page lets the whole account stand behind every trade. A model's doesn't:
// what a person heard is "with $50", so $50 is what can be lost with it, and one trade that goes
// wrong can't take the others along. So where a trade is lost is worked out from what was put
// into it, and not from the account.

import { BUILDER_ADDRESS, BUILDER_FEE_TENTHS_BP } from "@/features/perps/config";
import { positionTriggers } from "@/features/perps/hl/exec";
import { baseSymbol, describeCoin, normalizeQuery, tickerOf } from "@/features/perps/marketNames";
import { liqPrice, marginOf, priceAtGain } from "@/features/perps/phone/perpMath";
import { roundPrice, roundSize } from "@/features/perps/hl/rounding";
import { LEVELS, type Level, type Side } from "./types";
import { LEVEL_NAME, priceText } from "./words";

/* ── which market ───────────────────────────────────────────────────────── */

/** One that can be traded, as the exchange lists it. */
export interface Market {
  coin: string;
  szDecimals: number;
  maxLeverage: number;
  markPx: number;
}

/** What it is called, and how it is written. */
export const nameOf = (coin: string): { name: string; symbol: string } => {
  const { symbol } = baseSymbol(coin);
  return { name: describeCoin(coin, null).name ?? tickerOf(symbol), symbol: coin };
};
/** A market's key out of the address it is told by ("perp:BTC"). */
export const keyIn = (address: string): string => address.trim().replace(/^perp:/i, "");

/** The market somebody means: by its key, its ticker or its whole name, and by nothing less. One
 *  that only looks alike is no answer, because money goes into it. */
export function marketFor<T extends Pick<Market, "coin">>(rows: readonly T[], asked: string): T | null {
  const q = normalizeQuery(keyIn(asked));
  if (!q) return null;
  const ways: ((m: T) => string)[] = [(m) => m.coin, (m) => baseSymbol(m.coin).symbol, (m) => nameOf(m.coin).name];
  for (const way of ways) {
    const hit = rows.find((m) => way(m).toUpperCase() === q);
    if (hit) return hit;
  }
  return null;
}

/* ── how much ───────────────────────────────────────────────────────────── */

/** The exchange takes no smaller order than this, in dollars of the market. One that is made now is
 *  counted at the price it is offered at, which is up to 2% away. */
export const LEAST_USD = { waits: 10, now: 10.3 } as const;

/** How many of it an amount comes to, as the exchange takes it, and what those are worth. */
export function sizeOf(usd: number, price: number, szDecimals: number): { coins: number; usd: number } {
  const coins = roundSize(usd / price, szDecimals);
  return Number.isFinite(coins) ? { coins, usd: coins * price } : { coins: 0, usd: 0 };
}

/** The least that has to be put in there at this leverage. */
export function leastIn(price: number, szDecimals: number, leverage: number, leastUsd: number): number {
  const step = 10 ** -szDecimals;
  return (Math.ceil(leastUsd / price / step - 1e-9) * step * price) / leverage;
}

/** What the exchange takes of an order that is filled at once, and it is the most it takes of any. */
const TAKEN = 0.00045;
/** What an order costs beside what is put in: a share of its size, the exchange's and Sigma's. */
const COSTS = TAKEN + (BUILDER_ADDRESS ? BUILDER_FEE_TENTHS_BP / 100_000 : 0);

/** The most that can be put in of what is free: what the order costs has to be there as well. */
export const mostIn = (freeUsd: number, leverage: number): number => Math.floor((freeUsd / (1 + leverage * COSTS)) * 100 + 1e-6) / 100;

/** What is free for a trade. What waits has its share set aside, whether the exchange has taken it
 *  off already (then both ways come to the same) or not. */
export const freeOf = (account: { value: number; used: number; withdrawable: number }, waitingUsd: number): number =>
  Math.max(0, Math.min(account.withdrawable, account.value - account.used - waitingUsd));

/** What was put into one that is open: as it was opened, whatever it has made since. */
export const putInto = (coins: number, entry: number, leverage: number): number => marginOf(Math.abs(coins) * entry, leverage);

/* ── where it is lost ───────────────────────────────────────────────────── */

/** The price at which what was put in is gone, about. `was`: what is open there already, and this
 *  one goes on top of it. Null: it can't get there. */
export function liquidationOf(o: { side: Side; coins: number; price: number; putIn: number; maxLeverage: number; was?: { coins: number; entry: number; putIn: number } | null }): number | null {
  const was = o.was ?? { coins: 0, entry: 0, putIn: 0 };
  const coins = was.coins + o.coins;
  if (!(coins > 0)) return null;
  const price = (was.coins * was.entry + o.coins * o.price) / coins;
  return liqPrice({ side: o.side, price, coins, accountValue: was.putIn + o.putIn, maxLeverage: o.maxLeverage });
}

/* ── prices ─────────────────────────────────────────────────────────────── */

/** A price as it was said, as the market counts it. Some are traded by the thousand ("kPEPE"), and
 *  nobody says it that way: of the two it is the one that is nearer to what it costs now. */
export function meant(said: number, coin: string, now: number): number {
  const { unit } = baseSymbol(coin);
  const off = (p: number) => Math.abs(Math.log(p / now));
  return unit > 1 && off(said * unit) < off(said) ? said * unit : said;
}
export const fit = (price: number, szDecimals: number): number => roundPrice(price, szDecimals);

/** A level as it was asked for: a price, or so many percent gained or lost of what is put in, as
 *  the app's own page counts them. */
export type Asked = { price: number } | { percent: number };
export function levelPrice(kind: Level, asked: Asked, o: { side: Side; base: number; leverage: number; coin: string; szDecimals: number }): number {
  if ("price" in asked) return fit(meant(asked.price, o.coin, o.base), o.szDecimals);
  const gain = (kind === "takeProfit" ? 1 : -1) * Math.abs(asked.percent);
  return fit(priceAtGain(o.side, o.base, gain, o.leverage), o.szDecimals);
}

/** So far from the price anything can be at the most: the exchange takes nothing further away, and
 *  it is a figure that was misheard. */
export const FAR = 0.8;
/** Why a level can't be there, or null. `base`: the price the trade begins at, or has now. */
export function levelWrong(kind: Level, at: number, o: { side: Side; base: number; liquidation: number | null }): string | null {
  const name = LEVEL_NAME[kind];
  const above = (kind === "takeProfit") === (o.side === "long");
  if (!(at > 0) || (above ? at <= o.base : at >= o.base)) return `On a ${o.side}, the ${name} has to be ${above ? "above" : "below"} ${priceText(o.base)}.`;
  if (Math.abs(at - o.base) / o.base > FAR) return `That ${name} is too far from the price.`;
  if (kind === "stopLoss" && o.liquidation !== null && (o.side === "long" ? at <= o.liquidation : at >= o.liquidation)) {
    return `It would all be gone at about ${priceText(Number(o.liquidation.toPrecision(3)))} already, before that stop loss. Pick one closer to the price.`;
  }
  return null;
}

/** The take profits and the stop losses on what is open in a market, out of the account's orders:
 *  the one that is nearest to the price first. Those that a waiting order brings along aren't. */
export function levelsOn(orders: Parameters<typeof positionTriggers>[0], coin: string, side: Side, now: number): Record<Level, number[]> {
  const out: Record<Level, number[]> = { takeProfit: [], stopLoss: [] };
  for (const o of positionTriggers(orders, coin, side === "long") as readonly { orderType?: string; triggerPx?: string }[]) {
    out[o.orderType?.startsWith("Take Profit") ? "takeProfit" : "stopLoss"].push(Number(o.triggerPx));
  }
  for (const k of LEVELS) out[k].sort((a, b) => Math.abs(a - now) - Math.abs(b - now));
  return out;
}

/* ── a day ──────────────────────────────────────────────────────────────── */

/** How a day went: what was made or lost by closing, with everything that was paid for it, and
 *  how far the open ones are down. What they are up is not made yet. */
export const dayOf = (fills: readonly { made: number; paid: number; at: number }[], open: readonly { profitUsd: number }[], from: number): number =>
  fills.filter((f) => f.at >= from).reduce((n, f) => n + f.made - f.paid, 0) + open.reduce((n, o) => n + Math.min(0, o.profitUsd), 0);
