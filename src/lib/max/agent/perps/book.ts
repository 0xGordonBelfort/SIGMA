// What a model's perps account has in it, and what became of an order of its own.
//
// Always asked of the exchange itself, by the account's address. What a device says it did is
// never told to anybody: it is looked up here first.
//
// ── NOT KNOWN IS NEVER ZERO ──
// A read that failed throws. Whoever asks says that it can't be checked, and nothing is held
// against a limit by a figure that is missing.
//
// ── HOW OLD AN ANSWER MAY BE ──
// The exchange lets this server ask for so much a minute: 1,200, in weights of its own. What is in
// an account weighs 2, its list of orders and its list of trades 20 each. The app's own perps pages
// have their shares of that (features/perps/server/venueAccount.ts), and these come on top: 180 +
// 320 + 240 + 120 at the most. So:
//   · the light one is asked for every time, and it shows whether anything was traded;
//   · the two long ones stay good while nothing was, and while this app did nothing there itself,
//     which the record knows on every server;
//   · before money goes in, all three are asked for anew;
//   · getting out, and seeing something through that went out, asks for as little as it can, and
//     a quarter of each share is kept for it.

import "server-only";
import { mapAccount } from "@/features/perps/hl/exec";
import { notingRateLimits, rateLimitedMs } from "@/features/perps/hl/readBudget";
import { testnetInfo } from "@/features/perps/hl/testnetClients";
import { perpLogoUrl } from "@/features/perps/marketNames";
import { sideOfSize } from "@/features/perps/phone/perpMath";
import { withoutCarried } from "@/features/perps/phone/perpSent";
import type { VenueAccountState, VenueOpenOrders } from "@/features/perps/server/venueAccount";
import { prisma } from "@/lib/prisma";
import { DAY_MS } from "../rules";
import type { AgentWallet } from "../store";
import type { Held, ModelWallet, Waits } from "../types";
import { dayOf, freeOf, levelsOn, nameOf, putInto } from "./sums";
import { ADDRESS, type Level, type Levels, type PerpPlan, type Side } from "./types";
import { waitsWhat } from "./words";

/** A model's wallet, with the second one that its perps account is of. Missing and null are the
 *  same: it has none yet. */
export type PerpWallet = AgentWallet & { evm?: string | null };
type Account = `0x${string}`;
/** What is asked of it here. */
type Of = Pick<PerpWallet, "userId" | "model" | "evm">;
/** The address of its perps account. Null: it has none yet. */
export const accountOf = (w: Pick<PerpWallet, "evm">): Account | null => {
  const at = w.evm?.toLowerCase() ?? "";
  return ADDRESS.test(at) ? (at as Account) : null;
};

/* ── asking ─────────────────────────────────────────────────────────────── */

type Info = ReturnType<typeof testnetInfo>;
let client: Info | null = null;
const info = (): Info => (client ??= notingRateLimits(testnetInfo(), "testnet"));

/** `since`: nothing that was asked for before that moment. `must`: somebody wants to get out, or
 *  something went out already and has to be seen through. */
interface How {
  since: number;
  must?: boolean;
}
/** So many accounts are remembered. */
const MOST_KEPT = 300;
function keep<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= MOST_KEPT) break;
    map.delete(oldest);
  }
}
/** One kind of question, and only so many begun in a minute. Those who ask the same at the same
 *  time share an answer. */
function shelf<T>(perMinute: number) {
  const kept = new Map<string, { at: number; answer: Promise<T> }>();
  let begun: number[] = [];
  return {
    /** What is there, however old it is. */
    kept: (key: string): Promise<T> | null => kept.get(key)?.answer ?? null,
    ask(key: string, { since, must = false }: How, read: () => Promise<T>): Promise<T> {
      const now = Date.now();
      const have = kept.get(key);
      if (have && have.at >= since) return have.answer;
      begun = begun.filter((t) => now - t < 60_000);
      if (begun.length >= (must ? 1 : 0.75) * perMinute || (!must && rateLimitedMs("testnet", now) > 0)) return Promise.reject(new Error("the exchange is asked too much right now"));
      begun.push(now);
      const answer = read();
      keep(kept, key, { at: now, answer });
      // One that failed is no answer: whoever asks next tries again. They all hear of it themselves.
      answer.catch(() => kept.get(key)?.answer === answer && kept.delete(key));
      return answer;
    },
  };
}
type Fills = Awaited<ReturnType<Info["userFillsByTime"]>>;
type Status = Awaited<ReturnType<Info["orderStatus"]>>;
const states = shelf<VenueAccountState>(90);
const orders = shelf<VenueOpenOrders>(16);
const fills = shelf<Fills>(12);
const statuses = shelf<Status>(60);

/** When an account was last seen to trade: that always changes its dollars or its sizes. */
const traded = new Map<string, { marks: string; at: number }>();
const stateOf = (user: Account, how: How) =>
  states.ask(user, how, async () => {
    const at = Date.now();
    const is = await info().clearinghouseState({ user });
    const marks = JSON.stringify([is.marginSummary.totalRawUsd, is.assetPositions.map(({ position: p }) => [p.coin, p.szi])]);
    if (traded.get(user)?.marks !== marks) keep(traded, user, { marks, at });
    return is;
  });
const ordersOf = (user: Account, how: How) => orders.ask(user, how, () => info().frontendOpenOrders({ user }));
const fillsOf = (user: Account, how: How) => fills.ask(user, how, () => info().userFillsByTime({ user, startTime: Date.now() - DAY_MS, aggregateByTime: true }));

/** The light one is this old at the most, and the two long ones this old while nothing goes on. */
const STATE_MS = 4_000;
const LISTS_MS = 120_000;
/** What was done is in the two long ones a moment after it. */
const LISTED_MS = 5_000;
/** From when on the two long ones count. `ended`: when this app itself last did something there. */
function listsSince(user: Account, ended: number): number {
  const now = Date.now();
  const at = Math.max(ended, traded.get(user)?.at ?? now);
  return Math.max(now - LISTS_MS, now - at > LISTED_MS ? at + LISTED_MS : at);
}
const endedOf = async (w: Of): Promise<number> =>
  (await prisma.agentAction.findFirst({ where: { userId: w.userId, model: w.model, kind: "perp", endedAt: { not: null } }, orderBy: { createdAt: "desc" } }))?.endedAt?.getTime() ?? 0;

/* ── what is in it ──────────────────────────────────────────────────────── */

/** One that is open. */
export interface Position extends Levels {
  coin: string;
  name: string;
  symbol: string;
  side: Side;
  coins: number;
  leverage: number;
  entry: number;
  /** What one costs now. */
  now: number;
  putIn: number;
  profitUsd: number;
  liquidation: number | null;
  /** All of its take profits and stop losses. The two it is told with are the nearest ones. */
  all: Record<Level, number[]>;
}
/** One that waits for its price. */
export interface Resting extends Levels {
  /** Its number at the exchange. */
  order: number;
  /** The action it was placed with. */
  action: string | null;
  coin: string;
  name: string;
  symbol: string;
  side: Side;
  at: number;
  leverage: number;
  /** What is set aside for it. */
  putIn: number;
}
export interface PerpBook {
  account: Account;
  /** All of it, what is open as it stands now. */
  value: number;
  open: Position[];
  /** The newest first. */
  waiting: Resting[];
  /** Made or lost in the last 24 hours, fees and the open ones that are down with it. */
  todayUsd: number;
  /** Free for another trade. */
  free: number;
}

const openOf = (is: ReturnType<typeof mapAccount>["account"], resting: VenueOpenOrders): Position[] =>
  is.positions.map((p) => {
    const side = sideOfSize(p.size);
    const coins = Math.abs(p.size);
    const now = p.positionValue / coins;
    const all = levelsOn(resting, p.coin, side, now);
    return {
      coin: p.coin,
      ...nameOf(p.coin),
      side,
      coins,
      leverage: p.leverage.value,
      entry: p.entryPx,
      now,
      putIn: putInto(coins, p.entryPx, p.leverage.value),
      profitUsd: p.unrealizedPnl,
      liquidation: p.liquidationPx,
      takeProfit: all.takeProfit[0] ?? null,
      stopLoss: all.stopLoss[0] ?? null,
      all,
    };
  });

/** What is open there and nothing else, for what can't wait. `lists`: with its take profits and
 *  stop losses, out of a list that was asked for no earlier than that. Without it they are left
 *  out, and none of them is missing. */
export async function openNow(account: string, { since, lists }: { since: number; lists?: number }): Promise<Position[]> {
  const user = account as Account;
  const [state, resting] = await Promise.all([stateOf(user, { since, must: true }), lists === undefined ? [] : ordersOf(user, { since: lists, must: true })]);
  return openOf(mapAccount(user, state, resting, null, null, 0).account, resting);
}

/** What was asked for with the orders that rest now: a market's leverage is not in the exchange's
 *  own list of them. */
async function placedWith(w: Of, oids: readonly number[]): Promise<Map<number, { action: string; plan: PerpPlan }>> {
  if (oids.length === 0) return new Map();
  const rows = await prisma.agentAction.findMany({ where: { userId: w.userId, model: w.model, kind: "perp", txId: { in: oids.map(String) } } });
  // Calling one off is an action of its own, and has no number.
  return new Map(rows.map((a) => [Number(a.txId), { action: a.id, plan: a.plan as unknown as PerpPlan }]));
}

/** What a model's perps account has in it. Null: it has none yet. Throws when it can't be read.
 *  `since`: nothing that was asked for before that moment. */
export async function readBook(w: Of, { since, must }: Partial<How> = {}): Promise<PerpBook | null> {
  const account = accountOf(w);
  if (!account) return null;
  const ended = since ?? (await endedOf(w));
  const reading = stateOf(account, { since: since ?? Math.max(Date.now() - STATE_MS, ended), must });
  if (since === undefined) await reading; // it shows whether the other two are still good
  const how = { since: since ?? listsSince(account, ended), must };
  const [state, resting, trades] = await Promise.all([reading, ordersOf(account, how), fillsOf(account, how)]);
  const is = mapAccount(account, state, resting, null, null, 0).account;
  const open = openOf(is, resting);

  const waits = withoutCarried(is.orders).filter((o) => !o.trigger && !o.reduceOnly);
  const placed = await placedWith(w, waits.map((o) => o.oid));
  const were = new Map(resting.map((o) => [o.oid, Number(o.origSz)]));
  const waiting = waits
    .sort((a, b) => b.at - a.at)
    .map((o): Resting => {
      const its = placed.get(o.oid);
      // Nobody else trades this account, so it is always one of his own. Were it not, all of it
      // counts as what is put in, which is the most it can be.
      const what = its?.plan.what;
      const leverage = what?.act === "open" ? what.leverage : (open.find((p) => p.coin === o.coin)?.leverage ?? 1);
      // As it was said, or what is left of that.
      const putIn = its ? its.plan.putIn * (o.size / (were.get(o.oid) || o.size)) : putInto(o.size, o.price, leverage);
      const level = (kind: "tp" | "sl") => o.attached.find((l) => l.kind === kind)?.price ?? null;
      return {
        order: o.oid,
        action: its?.action ?? null,
        coin: o.coin,
        ...nameOf(o.coin),
        side: o.side === "buy" ? "long" : "short",
        at: o.price,
        leverage,
        putIn,
        takeProfit: level("tp"),
        stopLoss: level("sl"),
      };
    });

  const day = trades.map((f) => ({ made: Number(f.closedPnl), paid: Number(f.fee), at: f.time }));
  const aside = waiting.reduce((n, o) => n + o.putIn, 0);
  return {
    account,
    value: is.accountValue,
    open,
    waiting,
    todayUsd: dayOf(day, open, Date.now() - DAY_MS),
    free: freeOf({ value: is.accountValue, used: Number(state.marginSummary.totalMarginUsed), withdrawable: is.withdrawable }, aside),
  };
}

/** The same, where a card or a turn goes on without it. `unread`: nobody could read it, which is
 *  never the same as none. */
export const bookOr = <T>(w: Of, unread: T): Promise<PerpBook | null | T> =>
  readBook(w).catch((e: unknown) => {
    console.warn("[max] a perps account could not be read:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return unread;
  });

/** How a day went on perps alone, to be held against "the most lost in a day" together with the
 *  rest. Zero for a model without a perps account. Null: it can't be told. */
export async function todayOf(w: Of): Promise<number | null> {
  const b = await bookOr(w, "unread" as const);
  return b === "unread" ? null : (b?.todayUsd ?? 0);
}

/** What a wallet holds, for whoever is about to buy with it: its day is the one of its perps as
 *  well. A sale waits for no such thing. */
export async function withTheDay<P extends { todayUsd: number | null }>(w: Of, reading: Promise<P>): Promise<P>;
export async function withTheDay<P extends { todayUsd: number | null }>(w: Of, reading: Promise<P | null>): Promise<P | null>;
export async function withTheDay<P extends { todayUsd: number | null }>(w: Of, reading: Promise<P | null>): Promise<P | null> {
  const [is, perps] = await Promise.all([reading, todayOf(w)]);
  return is && { ...is, todayUsd: is.todayUsd === null || perps === null ? null : is.todayUsd + perps };
}

/* ── as his card lists it ───────────────────────────────────────────────── */

/** A perp, as the charts know it. */
export const coinOn = ({ coin, symbol, name }: { coin: string; symbol: string; name: string }) => ({ symbol, name, imageUrl: perpLogoUrl(coin), chain: "perp", address: coin });

/** Which way one goes that is held, and how far: a coin has neither. */
export interface PerpHeld {
  side: Side;
  leverage: number;
}
export const heldOf = (b: PerpBook): (Held & { perp: PerpHeld })[] =>
  b.open.map((p) => ({ ...coinOn(p), units: p.coins, usd: Math.max(0, p.putIn + p.profitUsd), gainUsd: p.profitUsd, perp: { side: p.side, leverage: p.leverage } }));

export const waitsOf = (b: PerpBook): Waits[] => b.waiting.map((o) => ({ id: o.action ?? String(o.order), coin: coinOn(o), ...waitsWhat(o), usd: o.putIn }));

/** What its card shows of its perps account. Null for `usd`: it could not be read. */
export interface PerpsOn {
  usd: number | null;
  freeUsd: number | null;
}
/** A model's wallet with its perps account beside it: what is open there and what waits comes with
 *  the rest, and the day counts both. `todayUsd`: how the day went for everything else. */
export async function withPerps(w: PerpWallet, wallet: ModelWallet, todayUsd: number | null): Promise<ModelWallet & { perps: PerpsOn | null }> {
  const b = await bookOr(w, "unread" as const);
  const evm = accountOf(w);
  if (b === null) return { ...wallet, evm, perps: null };
  if (b === "unread") return { ...wallet, evm, lostTodayUsd: null, perps: { usd: null, freeUsd: null } };
  return {
    ...wallet,
    evm,
    lostTodayUsd: todayUsd === null ? null : Math.max(0, -(todayUsd + b.todayUsd)),
    held: [...wallet.held, ...heldOf(b)],
    waits: [...wallet.waits, ...waitsOf(b)],
    perps: { usd: b.value, freeUsd: b.free },
  };
}

/* ── what became of one order ───────────────────────────────────────────── */

export interface Seen {
  order: number;
  /** As the exchange calls it: "open", "filled", "canceled" … */
  status: string;
  /** How many there were to be, and how many were traded. */
  of: number;
  coins: number;
  /** The price it was offered at. */
  at: number;
}
/** An order, by its number or by the one we gave it. Null: the exchange has never had it. */
export async function seen(account: string, order: number | string, since: number): Promise<Seen | null> {
  const is = await statuses.ask(`${account} ${order}`, { since, must: true }, () => info().orderStatus({ user: account as Account, oid: order as number }));
  if (is.status !== "order") return null;
  const { order: o, status } = is.order;
  const of = Number(o.origSz);
  return { order: o.oid, status, of, coins: status === "filled" ? of : Math.max(0, of - Number(o.sz)), at: Number(o.limitPx) };
}

/** Up to when what the exchange shows goes: the time of its own state. */
export const shownUpTo = async (account: string, since: number): Promise<number> => (await stateOf(account as Account, { since, must: true })).time;

export interface Trades {
  coins: number;
  price: number;
  /** What it made, with what was paid for it. */
  madeUsd: number;
}
/** What an order was traded at, and what it made. Null: nothing is listed of it, or not yet.
 *  `coins`: how many of it were traded, where that is known. A list that has them all is not
 *  asked for again. */
export async function tradedBy(account: string, order: number, { since, coins }: { since: number; coins: number | null }): Promise<Trades | null> {
  const user = account as Account;
  const sum = (list: Fills): Trades | null => {
    const its = list.filter((f) => f.oid === order);
    const all = its.reduce((n, f) => n + Number(f.sz), 0);
    if (!(all > 0)) return null;
    return { coins: all, price: its.reduce((n, f) => n + Number(f.sz) * Number(f.px), 0) / all, madeUsd: its.reduce((n, f) => n + Number(f.closedPnl) - Number(f.fee), 0) };
  };
  const have = coins === null ? null : sum((await fills.kept(user)?.catch(() => null)) ?? []); // one that failed is asked for again below
  if (have && have.coins >= (coins as number) * 0.9999) return have;
  return sum(await fillsOf(user, { since, must: true }));
}
