// The rows of a profile's lists, worked out from what is on record of somebody:
// what they hold, each time they were in something and out again, and every buy
// and sell. Pure: no database, no network, no clock. bookMath.check.ts runs it;
// book.ts reads the records and hands them in.
//
// IN DOLLARS, BY THE NEWEST TRADE. A launch's trades are kept in SOL or ETH, and
// nothing says what one was worth as each of them landed (portfolio/
// positionEntry.ts has the case). What is known is the launch's price in dollars
// now and what its newest trade paid for a token, so one is turned into the
// other: a trade is worth what it paid at today's rate, and its market cap is
// today's by how its price compares. A launch whose price is not known in
// dollars has its trades and its percents, and no dollars.
//
// ⚠️ NOBODY'S MARGIN. Founder, 2026-12-26: "When I see my own perp positions
// displayed I don't mind seeing the margin. What I don't want is for others to
// see ppls margin metrics." These rows go to whoever asks, so a perp here is its
// side, its leverage, its size and the dollars it has made, as on the Perps page's
// own list of holders: never what was put down for it, the percent that is counted
// on that, where it would be liquidated, or what the account has.

import type { Book, Held, Position, PublicBook, Trade, Trading } from "@/components/profile/phone/book";
import { holderPosition, tokensCompact } from "@/components/token/phone/holderPosition";
import { closedBy, type PerpWay } from "@/features/perps/holders";
import { averageEntry, type EntryFill } from "@/lib/portfolio/averageEntry";
import { roundTrips } from "@/lib/portfolio/closedTrades";
import { stanceFromDir } from "@/lib/thesis/math";

/** What one asset adds to the lists. */
export interface Rows {
  open: Position[];
  closed: Position[];
  trades: Trade[];
  /** How long each closed one was held, in milliseconds, where its start is on
   *  record. */
  holds: number[];
}

/** One recorded buy or sell: whole tokens (a stock's, in shares), and what was
 *  paid in the coin its tape is kept in (a stock's, in dollars). */
export interface TapeFill extends EntryFill {
  key: string;
}

/** Under this many of it a row would say "0". */
const SHOWN = 1e-4;

const idOf = (on: Held): string => on.marketMint ?? on.ticker;

/** A launch as it stands now. */
export interface LaunchNow {
  on: Held;
  priceUsd: number | null;
  capUsd: number | null;
  /** What its newest trade paid for one token, in the tape's coin. */
  newestRate: number | null;
}

/** One launch. `held` is what the chain says they have; null where it could not
 *  be read, and then their own trades say it. `whole` is false for a tape that
 *  was cut short: a part of one has trades to list, and no average and no closed
 *  position to work out. */
export function launchRows(now: LaunchNow, fills: readonly TapeFill[], held: number | null, whole = true): Rows {
  const { on, priceUsd, capUsd, newestRate } = now;
  // Dollars for one of the coin the tape is kept in.
  const per = priceUsd !== null && newestRate !== null ? priceUsd / newestRate : null;
  const usd = (quote: number) => (per === null ? null : quote * per);
  const costed = whole ? fills : [];
  const entry = averageEntry(costed);
  const { closed, openedAt } = roundTrips(costed);
  const out: Rows = {
    open: [],
    closed: [],
    holds: [],
    trades: fills
      .filter((f) => f.quote > 0 && f.tokens > 0)
      .map((f) => ({
        key: f.key,
        on,
        side: f.side,
        usd: usd(f.quote),
        capUsd: capUsd === null || newestRate === null ? null : (capUsd * (f.quote / f.tokens)) / newestRate,
        at: Math.floor(f.at),
      })),
  };
  const tokens = held ?? entry.tokens;
  if (tokens >= SHOWN) {
    const at = holderPosition(priceUsd === null ? null : tokens * priceUsd, entry.avg !== null && newestRate !== null ? entry.avg / newestRate : null, null);
    out.open.push({ key: `${idOf(on)}:open`, on, amount: `${tokensCompact(tokens)} ${on.ticker}`, valueUsd: at.valueUsd, gainUsd: at.gainUsd, gainPct: at.gainPct, at: Math.floor(openedAt ?? 0) });
  }
  closed.forEach((t, i) => {
    // One that cost nothing on record has no gain to state.
    if (!(t.cost > 0)) return;
    out.closed.push({
      key: `${idOf(on)}:closed:${i}`,
      on,
      amount: null,
      valueUsd: usd(t.proceeds),
      gainUsd: usd(t.proceeds - t.cost),
      gainPct: (t.proceeds / t.cost - 1) * 100,
      at: Math.floor(t.closedAt),
    });
    out.holds.push(t.closedAt - t.openedAt);
  });
  return out;
}

/** One stock: what the chain says they have of it, and the buys made here, which
 *  were in dollars. Nothing records a stock's sale, so none is closed. */
export function stockRows(on: Held, fills: readonly TapeFill[], held: { shares: number; valueUsd: number | null; priceUsd: number | null } | null): Rows {
  const entry = averageEntry(fills);
  const out: Rows = {
    open: [],
    closed: [],
    holds: [],
    trades: fills.filter((f) => f.quote > 0 && f.tokens > 0).map((f) => ({ key: f.key, on, side: f.side, usd: f.quote, capUsd: null, at: Math.floor(f.at) })),
  };
  if (held && held.shares >= SHOWN) {
    const at = holderPosition(held.valueUsd, entry.avg !== null && held.priceUsd !== null && held.priceUsd > 0 ? entry.avg / held.priceUsd : null, null);
    out.open.push({
      key: `${idOf(on)}:open`,
      on,
      amount: `${tokensCompact(held.shares)} ${on.ticker}`,
      valueUsd: at.valueUsd,
      gainUsd: at.gainUsd,
      gainPct: at.gainPct,
      at: Math.floor(roundTrips(fills).openedAt ?? 0),
    });
  }
  return out;
}

/** One recorded fill of a perp, as the venue worded it. */
export interface PerpFill {
  /** The order it is a piece of. */
  order: string;
  px: string;
  sz: string;
  dir: string;
  /** The venue's whole row, where it was kept. */
  row: unknown;
  at: number;
}

/** A perp that is open now. */
export interface PerpNow {
  side: PerpWay;
  leverage: number | null;
  sizeUsd: number;
  profitUsd: number;
}

/** How much of a position there was before a fill, unsigned. */
function before(f: PerpFill): number | null {
  const start = f.row && typeof f.row === "object" ? (f.row as { startPosition?: unknown }).startPosition : undefined;
  const n = typeof start === "string" || typeof start === "number" ? Math.abs(Number(start)) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Oldest first. An order fills in pieces within one moment: those that close go
 *  from the most that is left to the least, those that open the other way. */
function inOrder(fills: readonly PerpFill[]): PerpFill[] {
  const turn = (f: PerpFill) => (f.dir.startsWith("Open") ? 1 : -1) * (before(f) ?? 0);
  return [...fills].sort((a, b) => a.at - b.at || turn(a) - turn(b));
}

interface PerpTrip {
  side: PerpWay;
  /** Null for one that was open before the record of it begins. */
  openedAt: number | null;
  /** What of it was closed so far: coins, what they went for, what they made. */
  coins: number;
  out: number;
  profitUsd: number;
}

/** This little of a position left is none of it. */
const REST = 1e-9;

/** One perp. A closed one is one time in and out, at the average it was got out
 *  at and the entry its profit says it had, which is how the Perps page's own
 *  Closed list works out its percent (features/perps/holders closedTotals). */
export function perpRows(on: Held, fills: readonly PerpFill[], now: PerpNow | null): Rows {
  const id = idOf(on);
  const out: Rows = { open: [], closed: [], trades: [], holds: [] };
  const orders = new Map<string, Trade>();
  const note = (f: PerpFill, side: PerpWay, did: Trade["side"], usd: number) => {
    const key = `${id}:${f.order}:${did}`;
    const was = orders.get(key);
    orders.set(key, { key, on, perp: { side }, side: did, usd: (was?.usd ?? 0) + usd, sized: true, capUsd: null, at: f.at });
  };
  const end = (t: PerpTrip, at: number) => {
    const way = t.side === "long" ? 1 : -1;
    const exit = t.out / t.coins;
    const entry = exit - (way * t.profitUsd) / t.coins;
    if (!(entry > 0)) return;
    out.closed.push({ key: `${id}:closed:${out.closed.length}`, on, perp: { side: t.side }, amount: null, valueUsd: t.out, gainUsd: t.profitUsd, gainPct: way * (exit / entry - 1) * 100, at });
    if (t.openedAt !== null) out.holds.push(at - t.openedAt);
  };

  let trip: PerpTrip | null = null;
  for (const f of inOrder(fills)) {
    const px = Number(f.px);
    const size = Math.abs(Number(f.sz));
    if (!(px > 0) || !(size > 0)) continue;
    const start = before(f);
    const shut = closedBy({ userId: "", ...f });
    const stance = stanceFromDir(f.dir);
    if (shut) {
      note(f, shut.side, "sell", shut.coins * px);
      const of: PerpTrip = trip?.side === shut.side ? trip : { side: shut.side, openedAt: null, coins: 0, out: 0, profitUsd: 0 };
      of.coins += shut.coins;
      of.out += shut.coins * px;
      of.profitUsd += shut.profitUsd;
      trip = of;
      if (stance !== null || (start !== null && start - shut.coins <= start * REST)) {
        end(of, f.at);
        trip = null;
      }
    } else {
      // It closed some of one and its record does not say what that made: no
      // gain can be stated for the trade it was a part of.
      const side = /^Close (Long|Short)$/.exec(f.dir)?.[1];
      if (side) {
        note(f, side === "Long" ? "long" : "short", "sell", size * px);
        trip = null;
      }
    }
    if (stance !== null) {
      const side: PerpWay = stance === "LONG" ? "long" : "short";
      const coins = size - (shut?.coins ?? 0);
      if (coins > 0) note(f, side, "buy", coins * px);
      // From nothing, or the rest of one that turned the position round.
      const fresh = start === 0 || f.dir.includes(">");
      if (fresh || trip?.side !== side) trip = { side, openedAt: fresh ? f.at : null, coins: 0, out: 0, profitUsd: 0 };
    }
  }
  out.trades = [...orders.values()];

  if (now) {
    out.open.push({
      key: `${id}:open`,
      on,
      perp: { side: now.side, ...(now.leverage !== null ? { leverage: now.leverage } : {}) },
      amount: null,
      valueUsd: now.sizeUsd,
      gainUsd: now.profitUsd,
      gainPct: null,
      at: trip?.side === now.side ? (trip.openedAt ?? 0) : 0,
    });
  }
  return out;
}

/** How somebody trades: how many buys and sells, and how long they were in what
 *  they have closed. */
export function tradingOf(tradeCount: number, holds: readonly number[]): Trading {
  return { tradeCount, avgHoldSeconds: holds.length > 0 ? holds.reduce((a, b) => a + b, 0) / holds.length / 1000 : null };
}

/** A book without its perps, for a reader their Perps page's lists would not name
 *  this account to (the route). */
export function withoutPerps(book: PublicBook): PublicBook {
  const rest = <T extends { on: Held }>(rows: readonly T[]) => rows.filter((r) => r.on.assetClass !== "PERP");
  const trades = rest(book.trades);
  const closed = rest(book.closed);
  const { tradeCount, avgHoldSeconds } = book.trading;
  return {
    ...book,
    open: rest(book.open),
    closed,
    trades,
    trading: { tradeCount: Math.max(0, tradeCount - (book.trades.length - trades.length)), avgHoldSeconds: closed.length > 0 ? avgHoldSeconds : null },
  };
}

/** Every asset's rows as one book, newest first. */
export function bookOf(rows: readonly Rows[]): Book & { trades: Trade[]; holds: number[] } {
  const newest = (a: { at: number }, b: { at: number }) => b.at - a.at;
  return {
    open: rows.flatMap((r) => r.open).sort(newest),
    closed: rows.flatMap((r) => r.closed).sort(newest),
    trades: rows.flatMap((r) => r.trades).sort(newest),
    holds: rows.flatMap((r) => r.holds),
  };
}
