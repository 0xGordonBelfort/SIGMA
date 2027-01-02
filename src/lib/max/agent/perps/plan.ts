// A perps order, worked out: from what was asked for to what is read back.
//
// A model can only ASK. Which market it is, what it costs, where it would be lost, whether the
// person's rules allow it and every word of the answer are made here, out of the exchange's own
// figures. It is all held against the account twice: here, and again when it was confirmed.
//
// Getting out is never in anybody's way. Closing, calling off and moving a stop loss go through
// while he is paused, over his limits, and from wherever the person is, and ask the exchange for
// as little as they can.

import "server-only";
import { decideEligibility } from "@/features/perps/eligibility";
import { PERPS_TRADING_REGION, perTesterBlockedReason } from "@/features/perps/config";
import { MAX_LEVERAGE } from "@/features/perps/hl/exec";
import { roundSize } from "@/features/perps/hl/rounding";
import { backToBalance } from "@/features/perps/phone/perpMath";
import { marketsForBrowser } from "@/features/perps/server/venueReads";
import { isBuilderWhitelisted } from "@/lib/perps/builderWhitelist";
import { wholePurse } from "../asked";
import { rulesOf, type Ready as ReadyOf } from "../store";
import type { ModelId } from "../types";
import { dollars, plainName, SAY } from "../words";
import { accountOf, bookOr, coinOn, openNow, readBook, seen, type PerpBook, type PerpWallet } from "./book";
import { FAR, fit, keyIn, leastIn, LEAST_USD, levelPrice, levelWrong, liquidationOf, marketFor, meant, mostIn, nameOf, sizeOf, type Asked, type Market } from "./sums";
import { LEVELS, type Level, type Levels, type PerpPlan, type Side } from "./types";
import { atLeast, cancelLines, cancelSaid, cancelTitle, closeLines, closeSaid, closeTitle, levelsLines, levelsSaid, levelsTitle, openLines, openSaid, openTitle, partOf, PERP_SAY, priceText } from "./words";

/** Whose Max it is, and where they are. */
export interface PerpWho {
  userId: string;
  model: ModelId;
  wallet: PerpWallet;
  /** Perps can be traded where they are (perpsHere). */
  perpsHere: boolean;
}

/** Ready to be read back. */
export type Ready = ReadyOf<PerpPlan>;

/** Whether this person may trade perps from where they are: the rule of the app's own perps page
 *  (api/perps/eligibility), and nothing of our own on top. */
export async function perpsHere(userId: string, headers: Headers): Promise<boolean> {
  return decideEligibility({
    signedIn: true,
    whitelisted: await isBuilderWhitelisted(userId),
    country: headers.get("x-vercel-ip-country"),
    region: headers.get("x-vercel-ip-country-region"),
    gate: PERPS_TRADING_REGION,
    production: process.env.NODE_ENV === "production",
  }).allowed;
}

const couldNot = (what: string) => (e: unknown): null => {
  console.warn(`[max] could not read ${what}:`, e instanceof Error ? `${e.name}: ${e.message}` : e);
  return null;
};
const other = (side: Side): Side => (side === "long" ? "short" : "long");

type On = Market & { name: string; symbol: string };
/** The market somebody means, as it is now, or why not. */
async function marketOf(asked: string): Promise<On | string> {
  const markets = await marketsForBrowser().catch(couldNot("the perps prices"));
  if (!markets) return PERP_SAY.noPrices;
  const is = marketFor(markets, asked);
  if (!is) {
    const key = keyIn(asked);
    // He can show every market there is, and the engine trades those of the exchange itself.
    return key.includes(":") ? `I can't trade ${plainName(nameOf(key).name, 24) || "those"} perps right now.` : `I can't find ${plainName(key, 24) || "that one"} among the perps.`;
  }
  return is.markPx > 0 ? { ...is, ...nameOf(is.coin) } : PERP_SAY.noPrices;
}

/* ── opening ────────────────────────────────────────────────────────────── */

export interface OpenAsk {
  market: string;
  side: Side;
  /** What is put in, in dollars. */
  usd: number;
  leverage?: number | null;
  /** The price it waits for. Left out: it is made now. */
  price?: number | null;
  /** Or how far from the price now that is, in percent: -10 is ten percent lower. */
  movePct?: number | null;
  takeProfit?: Asked | null;
  stopLoss?: Asked | null;
}

/** Why he opens nothing at all, whatever it is. */
function closedTo(who: PerpWho): string | null {
  const rules = rulesOf(who.wallet);
  if (perTesterBlockedReason() !== null) return PERP_SAY.off;
  if (!who.perpsHere) return PERP_SAY.notHere;
  if (!rules) return SAY.noWallet;
  if (who.wallet.pausedAt) return SAY.paused;
  if (!rules.can.includes("perps")) return PERP_SAY.notAllowed;
  return accountOf(who.wallet) ? null : PERP_SAY.noMoney;
}

/** `agreed`: it was read back before, and this is the second look at it. */
export async function planOpen(who: PerpWho, ask: OpenAsk, agreed = false): Promise<Ready | string> {
  const no = closedTo(who);
  if (no) return no;
  const [market, book, purse] = await Promise.all([
    marketOf(ask.market),
    readBook(who.wallet, agreed ? { since: Date.now() } : {}).catch(couldNot("a perps account")),
    wholePurse(who.wallet).catch(couldNot("the wallet")),
  ]);
  if (typeof market === "string") return market;
  if (!book) return PERP_SAY.cantCheck;
  const { coin, name, symbol, szDecimals, markPx: now } = market;
  const { side } = ask;

  // One market has one side and one leverage, for what is open there and what waits alike.
  const there = book.open.find((p) => p.coin === coin) ?? null;
  const waiting = book.waiting.filter((o) => o.coin === coin);
  if (there && there.side !== side) return `There's a ${there.side} open on ${name}. That one has to be closed first.`;
  if (waiting.some((o) => o.side !== side)) return `There's a ${other(side)} waiting on ${name}. That one has to be called off first.`;
  const has = there?.leverage ?? waiting[0]?.leverage ?? null;
  const leverage = ask.leverage ?? has ?? 1;
  const highest = Math.min(market.maxLeverage, MAX_LEVERAGE);
  if (!Number.isInteger(leverage) || leverage < 1) return "The leverage has to be a whole number, like 5x.";
  if (leverage > highest) return `${highest}x is the most there is on ${name}.`;
  if (has !== null && leverage !== has) return `What I have on ${name} is at ${has}x, so this has to be at ${has}x as well.`;

  const to = ask.price ? meant(ask.price, coin, now) : ask.movePct ? now * (1 + ask.movePct / 100) : null;
  const at = to === null ? null : fit(to, szDecimals);
  if (at !== null && !agreed) {
    if (!(at > 0) || Math.abs(at / now - 1) > FAR) return `That's too far from what ${name} costs now, ${priceText(now)}.`;
    if (side === "long" ? at >= now : at <= now) return `Before a ${side} I can only wait for ${name} to ${side === "long" ? "fall" : "rise"}. It's at ${priceText(now)} now.`;
  }

  const price = at ?? now;
  // To the cent, as it is said. What was read back once stays as it is.
  const asked = agreed ? ask.usd : Math.round(ask.usd * 100) / 100;
  const least = leastIn(price, szDecimals, leverage, at === null ? LEAST_USD.now : LEAST_USD.waits);
  if (!(asked >= least - 1e-9)) return `The least I can put in there at ${leverage}x is ${atLeast(least)}.`;
  const size = sizeOf(asked * leverage, price, szDecimals);
  // Only whole steps of it can be had. Where that makes a difference, the real figures are said.
  const off = Math.abs(size.usd / (asked * leverage) - 1) > 0.01;
  const putIn = off ? size.usd / leverage : asked;
  const sizeUsd = off ? size.usd : asked * leverage;

  const liquidation = liquidationOf({ side, coins: size.coins, price, putIn: size.usd / leverage, maxLeverage: market.maxLeverage, was: there });
  const levels: Levels = { takeProfit: null, stopLoss: null };
  for (const kind of LEVELS) {
    const wanted = ask[kind];
    if (!wanted) continue;
    const level = levelPrice(kind, wanted, { side, base: price, leverage, coin, szDecimals });
    const wrong = levelWrong(kind, level, { side, base: price, liquidation });
    if (wrong) return wrong;
    levels[kind] = level;
  }

  const why = mayNot(who, { name, putIn, leverage, least, there: (there?.putIn ?? 0) + waiting.reduce((n, o) => n + o.putIn, 0), book, today: purse?.todayUsd ?? null });
  if (why) return why;

  const o = { name, symbol, side, leverage, putIn, sizeUsd, at, now, liquidation, ...levels };
  return {
    said: openSaid(o),
    title: openTitle(o),
    card: { lines: openLines(o), coin: coinOn({ coin, symbol, name }) },
    plan: { do: "perp", account: book.account, name, now, putIn, what: { act: "open", coin, side, at, sizeUsd, leverage, worst: at === null ? now * (side === "long" ? 1 + PAST : 1 - PAST) : null, ...levels } },
  };
}
/** So much worse than what was read back one that is made now may be offered at. The engine offers
 *  2% past the price of that moment, and the price can have moved a little on the way there. */
const PAST = 0.04;

/** The person's rules, and the money. In the words the rest of his trading has for them
 *  (rules.ts), but what counts is what is put in, and there are no two dollars to begin with. */
function mayNot(who: PerpWho, o: { name: string; putIn: number; leverage: number; least: number; there: number; book: PerpBook; today: number | null }): string | null {
  const { positionUsd, dayLossUsd } = rulesOf(who.wallet) as NonNullable<ReturnType<typeof rulesOf>>;
  const { book, putIn, there, name } = o;
  if (o.today === null) return PERP_SAY.cantCheck;
  const lost = Math.max(0, -(o.today + book.todayUsd));
  if (lost >= dayLossUsd) return `I'm down ${dollars(lost)} today, and ${dollars(dayLossUsd)} is the most I may lose in a day. I can close what's open, but I won't open anything until tomorrow.`;
  if (there + putIn > positionUsd + 0.005) return `That's over your ${dollars(positionUsd)} a position.${there >= 0.01 ? ` I already have ${dollars(there)} in ${name}.` : ""}`;
  const most = mostIn(book.free, o.leverage);
  if (putIn <= most) return null;
  if (book.value < 0.01) return PERP_SAY.noMoney;
  const free = `There's only ${dollars(book.free)} free in my perps account`;
  return most < o.least ? `${free}. Add some on my card at the top.` : `${free}, and an order costs a little of it. The most I can put in is ${dollars(most)}.`;
}

/* ── closing ────────────────────────────────────────────────────────────── */

/** Nothing is open there. `waits`: what to say where something waits there, if that can be seen. */
async function nothingOn(who: PerpWho, asked: string, waits: (name: string) => string): Promise<string> {
  const market = await marketOf(asked);
  if (typeof market === "string") return market;
  const book = await bookOr(who.wallet, null);
  return book?.waiting.some((o) => o.coin === market.coin) ? waits(market.name) : `I have nothing open on ${market.name}.`;
}

export async function planClose(who: PerpWho, ask: { market: string } & ({ share: number } | { usd: number })): Promise<Ready | string> {
  const account = accountOf(who.wallet);
  const open = account ? await openNow(account, { since: Date.now() }).catch(couldNot("a perps account")) : [];
  if (!open) return PERP_SAY.cantCheck;
  const p = marketFor(open, ask.market);
  if (!account || !p) return nothingOn(who, ask.market, (name) => `Nothing is open on ${name}. What I have there still waits for its price.`);
  const { coin, name, symbol } = p;
  const worth = p.coins * p.now;
  const part = Math.min(1, Math.max(0, "usd" in ask ? ask.usd / worth : ask.share / 100));
  let coins = p.coins;
  if (part < 0.9995) {
    const market = await marketOf(coin);
    if (typeof market === "string") return market;
    coins = Math.min(coins, roundSize(coins * part, market.szDecimals));
    // The exchange takes no small order, but for one that closes everything.
    if (coins < p.coins && !(coins * p.now >= LEAST_USD.now)) return `The smallest part I can close is ${atLeast(LEAST_USD.now)} of it, unless it's all of it. It's ${dollars(worth)} in all.`;
  }
  const share = (coins / p.coins) * 100;
  const o = { name, symbol, side: p.side, part: partOf(share), backUsd: backToBalance(p.putIn, p.profitUsd, coins / p.coins), profitUsd: (p.profitUsd * coins) / p.coins, now: p.now };
  return {
    said: closeSaid(o),
    title: closeTitle(o),
    card: { lines: closeLines(o), coin: coinOn(p) },
    plan: { do: "perp", account, name, now: p.now, putIn: p.putIn, what: { act: "close", coin, side: p.side, size: coins < p.coins ? String(coins) : null, usd: coins * p.now, share } },
  };
}

/* ── its take profit and stop loss ──────────────────────────────────────── */

/** "off": it comes off. Left out: it stays as it is. */
export type LevelAsk = Asked | "off" | null;

export async function planLevels(who: PerpWho, ask: { market: string } & Partial<Record<Level, LevelAsk>>): Promise<Ready | string> {
  const account = accountOf(who.wallet);
  const now = Date.now();
  const [market, open] = await Promise.all([marketOf(ask.market), account ? openNow(account, { since: now, lists: now }).catch(couldNot("a perps account")) : []]);
  if (typeof market === "string") return market;
  if (!open) return PERP_SAY.cantCheck;
  const { coin, name, symbol, szDecimals } = market;
  const p = open.find((x) => x.coin === coin);
  if (!account || !p) return nothingOn(who, coin, () => `That one on ${name} still waits for its price. I can call it off, and you tell me again with the take profit and the stop loss you want.`);
  const was: Levels = { takeProfit: p.takeProfit, stopLoss: p.stopLoss };
  const then: Levels = { ...was };
  for (const kind of LEVELS) {
    const wanted = ask[kind];
    if (!wanted) continue;
    if (wanted === "off") {
      then[kind] = null;
      continue;
    }
    // So many percent are of what was put in, which is counted from where it was opened.
    const level = levelPrice(kind, wanted, { side: p.side, base: p.entry, leverage: p.leverage, coin, szDecimals });
    const wrong = levelWrong(kind, level, { side: p.side, base: p.now, liquidation: p.liquidation });
    if (wrong) return wrong;
    then[kind] = level;
  }
  if (LEVELS.every((k) => was[k] === then[k])) return LEVELS.some((k) => ask[k]) ? "That's how it is already." : "Where should I take profit, or stop?";
  const o = { name, symbol, side: p.side, was, is: then };
  return {
    said: levelsSaid(o),
    title: levelsTitle(o),
    card: { lines: levelsLines(o), coin: coinOn(p) },
    plan: { do: "perp", account, name, now: p.now, putIn: p.putIn, was, what: { act: "levels", coin, side: p.side, ...then } },
  };
}

/* ── calling one off ────────────────────────────────────────────────────── */

/** `id`: as the list of what waits has it (book.ts, waitsOf). */
export async function planCancel(who: PerpWho, ask: { id: string }): Promise<Ready | string> {
  if (!accountOf(who.wallet)) return PERP_SAY.noOrder;
  const book = await readBook(who.wallet, { must: true }).catch(couldNot("a perps account"));
  if (!book) return PERP_SAY.cantCheck;
  const o = book.waiting.find((x) => x.action === ask.id || String(x.order) === ask.id);
  if (!o) return PERP_SAY.noOrder;
  return {
    said: cancelSaid(o),
    title: cancelTitle(o),
    card: { lines: cancelLines(o), coin: coinOn(o) },
    plan: { do: "perp", account: book.account, name: o.name, now: o.at, putIn: o.putIn, what: { act: "cancel", coin: o.coin, side: o.side, order: o.order, takeProfit: o.takeProfit, stopLoss: o.stopLoss } },
  };
}

/* ── the yes ────────────────────────────────────────────────────────────── */

/** So much worse than what was read back is another price, and is read back again. */
const MOVED = 0.01;

/** The second look, when it was confirmed. Null: it stands, and goes as it was read back. Words:
 *  why it doesn't go any more. Or it is ready to be read back again, because its price moved. */
export async function again(who: PerpWho, plan: PerpPlan): Promise<Ready | string | null> {
  const { what, name, putIn, now } = plan;
  if (plan.account !== accountOf(who.wallet)) return PERP_SAY.cantCheck;
  if (what.act === "open") {
    const level = (at: number | null): Asked | null => (at === null ? null : { price: at });
    const is = await planOpen(who, { market: what.coin, side: what.side, usd: putIn, leverage: what.leverage, price: what.at, takeProfit: level(what.takeProfit), stopLoss: level(what.stopLoss) }, true);
    if (typeof is === "string" || what.at !== null) return typeof is === "string" ? is : null;
    const worse = (is.plan.now / now - 1) * (what.side === "long" ? 1 : -1);
    return worse > MOVED ? is : null;
  }
  const since = Date.now();
  if (what.act === "cancel") {
    const is = await seen(plan.account, what.order, since).then((o) => o?.status ?? "none", couldNot("an order"));
    return is === null ? PERP_SAY.cantCheck : is === "open" ? null : PERP_SAY.noOrder;
  }
  const open = await openNow(plan.account, { since, ...(what.act === "levels" ? { lists: since } : {}) }).catch(couldNot("a perps account"));
  if (!open) return PERP_SAY.cantCheck;
  const p = open.find((x) => x.coin === what.coin && x.side === what.side);
  if (!p) return `I have nothing open on ${name} any more.`;
  if (what.act === "close") return null;
  for (const kind of LEVELS) {
    const at = what[kind];
    const wrong = at === null || at === p[kind] ? null : levelWrong(kind, at, { side: p.side, base: p.now, liquidation: p.liquidation });
    if (wrong) return wrong;
  }
  return null;
}
