// An order that waits for its price, worked out: from what was asked for to what is read back.
//
// A model can only ASK. Which coin it is, whether it can wait for a price at all, where that
// price is, what it comes to, whether the rules allow it and every word of the answer are made
// here.
//
// ── TWO PRICES HAVE TO AGREE ──
// The desk fires an order by a price of its own (execution/solana/trigger.ts), and ours is what is
// read out. So theirs is asked for too. A coin they know no price for can't wait, one whose two
// prices are well apart is left alone for the moment, and a level has to be on the same side of
// both: otherwise it would fire as soon as it is there.
//
// ── A SALE IS IN THE WAY OF NO LIMIT ──
// To sell once a price is there, at a gain or to stop a loss, is getting out: it goes through
// while he is paused and over his limits, as a sale does.

import "server-only";
import { available, LEAST_USD, pricedAt, TriggerRefused } from "@/lib/execution/solana/trigger";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";
import { STOCKS_NOT_HERE } from "@/lib/stocks/region";
import { wholePurse } from "./asked";
import { fuelFor, TO_SET, withFuel } from "./fuel";
import { notThat } from "./markets";
import { callOff, orderLines, orderSaid, orderTitle, type Order } from "./orderWords";
import { withTheDay } from "./perps/book";
import type { Asked } from "./perps/sums";
import { mainnet, readPurse, sellable, usdIn, whyNot } from "./purse";
import { cardOf, orderLeft, placedOf, planOf, restingOf, type AgentWallet, type CancelPlan, type OrderPlan, type Ready } from "./store";
import { tradable, type Tradable } from "./trade";
import type { ModelId } from "./types";
import { dollars, SAY, shownPrice, shownUnits } from "./words";

/** Whose Max it is, and where they are. */
export interface OrderWho {
  userId: string;
  model: ModelId;
  wallet: AgentWallet;
  /** Stocks can be bought where they are. */
  stocksHere: boolean;
}

export interface OrderAsk {
  address: string;
  side: "buy" | "sell";
  /** So many dollars of it. */
  usd?: number | null;
  /** To sell: or so much of what is held, in percent. */
  share?: number | null;
  /** The price it waits for. */
  price?: number | null;
  /** Or how far from the price now that is, in percent: -10 is ten percent lower. */
  movePct?: number | null;
  /** Percent are of the price it is bought at, and where nothing is bought, of the price now. */
  takeProfit?: Asked | null;
  stopLoss?: Asked | null;
}

/** So long one waits. */
const WAITS_DAYS = 30;
/** So many of a wallet wait at the most: each one has to be asked after. */
const MOST = 10;
/** One token may be this much more or less than one share. Which of the two the desk goes by, it
 *  doesn't say, and with one that stands for eight the difference would sell it at once. */
const SHARE_OFF = 0.01;
/** Their price and ours are of the same market, if they are no further apart than this. */
const APART = 0.05;

const cents = (usd: number): bigint => BigInt(Math.round(usd * 100)) * 10_000n;
const couldNot = (e: unknown): null => {
  console.warn("[max] could not read the wallet:", e instanceof Error ? `${e.name}: ${e.message}` : e);
  return null;
};

/** What one costs now: by what he says, and by what the desk goes by. */
interface Prices {
  now: number;
  theirs: number;
}
/** Or why it can't wait for a price. */
async function pricesOf(c: Pick<Tradable, "address" | "name" | "perToken" | "priceUsd">): Promise<Prices | string> {
  const cant = `I can't wait for a price on ${c.name}. I can buy or sell it right now.`;
  if (c.address === WSOL_MINT || Math.abs(c.perToken - 1) > SHARE_OFF) return cant;
  if (c.priceUsd === null || !(c.priceUsd > 0)) return SAY.notNow;
  try {
    const theirs = await pricedAt(c.address);
    if (theirs === null) return cant;
    if (Math.abs(theirs / c.priceUsd - 1) <= APART) return { now: c.priceUsd, theirs };
    console.warn(`[max] ${c.address}: ${c.priceUsd} here, and ${theirs} at the desk`);
  } catch (e) {
    if (!(e instanceof TriggerRefused)) throw e;
  }
  return SAY.notNow;
}

/** A price as it can be named: to five figures. */
const plain = (price: number): number => Number(price.toPrecision(5));
const levelAt = (asked: Asked | null | undefined, way: 1 | -1, from: number): number | null =>
  !asked ? null : plain("price" in asked ? asked.price : from * (1 + (way * Math.abs(asked.percent)) / 100));
/** It is there already, or so near that the two prices stand on either side of it. */
const reached = (level: number, { now, theirs }: Prices): boolean => (level - now) * (level - theirs) <= 0;
const atOnce = (side: OrderAsk["side"]): string => `It costs about that right now. Say ${side} it, and I do it at once.`;

/** Nothing is set yet, and this is why it can't be. */
export async function planOrder(who: OrderWho, ask: OrderAsk): Promise<Ready<OrderPlan> | string> {
  if (!available()) return "I can't set orders that wait for a price right now. I can buy or sell at once.";
  return ask.side === "buy" ? buying(who, ask) : selling(who, ask);
}

const full = (waits: number): string | null => (waits >= MOST ? `${MOST} orders are waiting already. One of them has to be called off first.` : null);
const SMALL = `The smallest order that waits is ${dollars(LEAST_USD)}.`;
const LEAST = cents(LEAST_USD);

/* ── buying at a price ──────────────────────────────────────────────────── */

async function buying(who: OrderWho, ask: OrderAsk): Promise<Ready<OrderPlan> | string> {
  const connection = mainnet();
  const [coin, purse] = await Promise.all([tradable(ask.address, connection), withTheDay(who.wallet, wholePurse(who.wallet, connection).catch(couldNot))]);
  if (typeof coin === "string") return coin;
  if (coin.kind === "stocks" && !who.stocksHere) return STOCKS_NOT_HERE;
  if (!purse) return SAY.cantCheck;
  if (!ask.price && !ask.movePct) return "At what price should I buy it?";
  if (!ask.usd) return "How much should I put in?";
  const [is, other] = await Promise.all([pricesOf(coin), notThat(coin)]);
  if (typeof is === "string") return is;

  const at = plain(ask.price ?? is.now * (1 + (ask.movePct as number) / 100));
  if (!(at > 0)) return "At what price should I buy it?";
  if (reached(at, is)) return atOnce("buy");
  const [profit, loss] = [levelAt(ask.takeProfit, 1, at), levelAt(ask.stopLoss, -1, at)];
  if (profit !== null && profit <= at) return "The take profit has to be above the price I buy it at.";
  if (loss !== null && !(loss > 0 && loss < at)) return "The stop loss has to be below the price I buy it at.";
  // The desk takes the two together, or none of them.
  if (profit !== null && loss === null) return "And where should I stop the loss? I need both, or neither.";
  if (loss !== null && profit === null) return "And where should I take the profit? I need both, or neither.";

  const asked = cents(ask.usd);
  const usd = Number(asked) / 1e6;
  const why = full(purse.orders.length) ?? (asked < LEAST ? SMALL : whyNot(who.wallet, purse, coin, usd));
  if (why) return why;
  const needs = fuelFor(purse.sol, purse.solUsd, TO_SET);
  if (needs === 0n && purse.sol < TO_SET.low) return SAY.notNow; // nobody knows what it costs
  const { total, fuel } = withFuel(asked, purse.cash, needs);
  if ((needs > 0n && fuel === 0n) || total < LEAST) {
    const room = "I need a dollar or two free beside it.";
    return purse.cash - needs < LEAST ? `${SMALL} ${room}` : `${room} Make it a little less.`;
  }

  const until = Date.now() + WAITS_DAYS * 24 * 60 * 60_000;
  const order: Order = {
    name: coin.name,
    ticker: coin.symbol || coin.name,
    then: "buy",
    now: is.now,
    at,
    usd: Number(total) / 1e6,
    units: Number(total) / 1e6 / at,
    profit,
    loss,
    until: new Date(until).toISOString(),
  };
  return {
    said: `${orderSaid(order)}${other}`,
    title: orderTitle(order),
    card: { lines: orderLines(order), coin: { symbol: coin.symbol, imageUrl: coin.imageUrl, chain: "solana", address: coin.address } },
    plan: { do: "order", coin: coin.address, name: coin.name, kind: coin.kind, decimals: coin.decimals, perToken: coin.perToken, raw: total.toString(), usd, fuel: fuel.toString(), order, until },
  };
}

/* ── selling once it is worth it, or before it is worth less ────────────── */

async function selling(who: OrderWho, ask: OrderAsk): Promise<Ready<OrderPlan> | string> {
  const purse = await readPurse(who.wallet, mainnet()).catch(couldNot);
  if (!purse) return SAY.cantCheck;
  const c = purse.coins.find((x) => x.address === ask.address);
  if (!c) return "I don't hold any of that.";
  if (c.frozen) return `Whoever issued ${c.name} has frozen it, so it can't be moved.`;
  const waits = c.free < c.raw;
  const most = sellable(c);
  if (most <= 0n) return waits ? `All of your ${c.name} already waits for its price. That has to be called off first.` : "That's too little to sell.";
  const is = await pricesOf(c);
  if (typeof is === "string") return is;

  // A price by itself says which of the two it is.
  let [profit, loss] = [levelAt(ask.takeProfit, 1, is.now), levelAt(ask.stopLoss, -1, is.now)];
  const to = ask.price || ask.movePct ? plain(ask.price || is.now * (1 + (ask.movePct as number) / 100)) : null;
  if (to !== null && to > is.now) profit ??= to;
  else if (to !== null) loss ??= to;
  if (profit === null && loss === null) return "At what price should I sell it?";
  if (profit !== null && reached(profit, is)) return atOnce("sell");
  if (loss !== null && loss > 0 && reached(loss, is)) return atOnce("sell");
  if (profit !== null && profit <= is.now) return "The take profit has to be above what it costs now.";
  if (loss !== null && !(loss > 0 && loss < is.now)) return "The stop loss has to be below what it costs now.";

  // By the lower of the two prices, because the smallest one is theirs to hold it against.
  const each = (Math.min(is.now, is.theirs) * c.perToken) / 10 ** c.decimals;
  const share = ask.usd ? null : Math.min(100, Math.max(0, ask.share ?? 100));
  const wanted = share === null ? BigInt(Math.floor(Math.min(Number(most), (ask.usd as number) / ((is.now * c.perToken) / 10 ** c.decimals)))) : ((waits ? c.raw : most) * BigInt(Math.round(share * 100))) / 10_000n;
  // A crumb that could never be sold by itself goes along.
  const all = wanted * 1_000n >= most * 995n || Number(most - wanted) * each < 0.5;
  const raw = all ? most : wanted;
  const why = full(purse.orders.length) ?? (Number(raw) * each < LEAST_USD * 1.02 ? `An order to sell has to be worth a little more than ${dollars(LEAST_USD)}.` : null);
  if (why) return why;
  const fuel = fuelFor(purse.sol, purse.solUsd, TO_SET);
  if (fuel === 0n && purse.sol < TO_SET.low) return SAY.notNow; // nobody knows what it costs
  if (fuel > purse.cash) return "I need a dollar or two free to set that. Add a little money first.";

  const units = (Number(raw) / 10 ** c.decimals) * c.perToken;
  const part = all ? (waits ? "the rest of it" : "all of it") : share === null ? `${dollars(ask.usd as number)} of it` : share === 50 ? "half of it" : `${Number(share.toFixed(1))}% of it`;
  const until = Date.now() + WAITS_DAYS * 24 * 60 * 60_000;
  const order: Order = { name: c.name, ticker: c.symbol || c.name, then: "sell", now: is.now, units, part, profit, loss, until: new Date(until).toISOString() };
  return {
    said: orderSaid(order),
    title: orderTitle(order),
    card: { lines: orderLines(order), coin: { symbol: c.symbol, imageUrl: c.imageUrl, chain: "solana", address: c.address } },
    plan: { do: "order", coin: c.address, name: c.name, kind: c.kind, decimals: c.decimals, perToken: c.perToken, raw: raw.toString(), usd: units * is.now, fuel: fuel.toString(), order, until },
  };
}

/* ── calling one off ────────────────────────────────────────────────────── */

/** `id`: the action it was set with. Null: none of his orders has that number. */
export async function planCallOff(who: Pick<OrderWho, "userId" | "model">, id: string): Promise<Ready<CancelPlan> | null> {
  const a = (await restingOf(who.userId, who.model)).find((x) => x.id === id);
  if (!a) return null;
  const [plan, placed] = [planOf(a) as OrderPlan, placedOf(a)];
  const { coin, name, decimals, perToken } = plan;
  const units = ((placed?.holds ?? []).reduce((n, h) => (h.token === USDC_MINT ? n : n + Number(h.raw)), 0) / 10 ** decimals) * perToken;
  const { said, title, lines } = callOff(orderLeft(plan, placed), { usd: usdIn(a), units });
  return { said, title, card: { lines, coin: cardOf(a).coin }, plan: { do: "cancel", order: a.id, coin, name } };
}
