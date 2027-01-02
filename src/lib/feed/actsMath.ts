// What people did with their money, as the phone's Home has it between the posts: which trades,
// in what order, and a page at a time. Pure: no database, no network, no clock.
// actsMath.check.ts runs it; acts.ts reads the records and hands them in.
//
// What a trade was worth, the market cap it was made at and what a position made are the
// profile's own figures (profile/bookMath). Nothing of that is worked out a second time here.
//
// ⚠️ THESE ROWS GO TO OTHER PEOPLE. Founder, 2026-12-26: "What I don't want is for others to see
// ppls margin metrics." So a perp is its side, its size and the dollars it made: never a percent,
// what was put down for it, or where it would be liquidated. Nothing on record says what leverage
// a trade was made at, so none is stated.

import { LARGE_USD, type Act, type FeedTrade, type Trader } from "@/components/feed/phone/feedRows";
import type { Held } from "@/components/profile/phone/book";
import { launchRows, orderRows, perpRows, type LaunchNow, type PerpFill, type TapeFill } from "@/lib/profile/bookMath";

/** As many rows as one answer has. */
export const PAGE = 30;
/** For You has one person once in any ten of these rows: whoever trades all day does not fill it. */
export const STRETCH = 10;

/** Where a row stands: newest first, and of one moment by its name, the same in every reading. */
export interface Mark {
  at: number;
  id: string;
}

/** A trade, and whose it is by their account alone. */
export type Made = Omit<FeedTrade, "who"> & { who: string };

/* ───────────── a page at a time ───────────── */

export const inOrder = (a: Mark, b: Mark): number => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** Further down than where the last page ended. */
export const isPast = (row: Mark, before: Mark | null): boolean => before === null || row.at < before.at || (row.at === before.at && row.id < before.id);

export const written = (m: Mark): string => `${m.at}:${m.id}`;

/** What `written` wrote. Undefined for anything else. */
export function readMark(raw: string | null): Mark | null | undefined {
  if (raw === null) return null;
  const is = /^(\d{1,15}):([0-9a-z~-]{1,40})$/.exec(raw);
  return is ? { at: Number(is[1]), id: is[2] } : undefined;
}

/** What one table gave of its newest rows. */
export interface Found<T> {
  rows: readonly T[];
  /** The oldest moment that was read, where the reading stopped before the table did. */
  cut: number | null;
}

/** After every name there is. */
const LAST = "~";

/** The next rows of several tables as one list, and where the page after them goes on. */
export function pageOf<T extends Mark>(found: readonly Found<T>[], before: Mark | null, size: number = PAGE): { page: T[]; next: Mark | null } {
  // A table that stopped short has more from that moment on, so what the others have of then and
  // earlier waits for the next page: nothing is put in above what was already read.
  const edge = Math.max(...found.map((f) => f.cut ?? -Infinity));
  const all = found
    .flatMap((f) => f.rows)
    .filter((r) => r.at > edge && isPast(r, before))
    .sort(inOrder);
  const page = all.slice(0, size);
  if (all.length > size) return { page, next: { at: page[size - 1].at, id: page[size - 1].id } };
  if (edge === -Infinity) return { page, next: null };
  const next = { at: edge, id: LAST };
  // One moment with more rows than are read at once would be asked for again and again.
  return { page, next: isPast(next, before) ? next : { at: edge - 1, id: LAST } };
}

/** One person once in a stretch: their newest stands. */
export function thinned<T extends { who: string }>(rows: readonly T[], stretch: number = STRETCH): T[] {
  const out: T[] = [];
  for (const row of rows) {
    if (!out.slice(Math.max(0, out.length - stretch + 1)).some((o) => o.who === row.who)) out.push(row);
  }
  return out;
}

/* ───────────── what was done ───────────── */

/** One coin of somebody's, and what they did in it. */
export interface SpotTape {
  who: string;
  /** What was launched on Sigma has the rate its newest trade paid; what was bought for dollars
   *  needs none. */
  now: LaunchNow | Omit<LaunchNow, "newestRate">;
  /** Their keys are the rows' names. Those of one moment are in the order they were made. */
  fills: readonly TapeFill[];
  /** All they ever did in it is there. Without it nothing is said to have ended a position. */
  whole: boolean;
}

/** A launch, a stock or a coin from outside: what each trade was, and what the one that ended a
 *  position made. */
export function spotMade({ who, now, fills, whole }: SpotTape): Made[] {
  const tape = [...fills].sort((a, b) => a.at - b.at);
  // Each goes by its place, so that a trade is found again by the position it ended.
  const placed = tape.map((f, i) => ({ ...f, at: i }));
  const { trades, closed } = "newestRate" in now ? launchRows(now, placed, 0, whole) : orderRows(now, placed, 0, whole);
  const ended = new Map(closed.map((c) => [c.at, c.gainUsd]));
  return trades.map((t) => {
    const f = tape[t.at];
    return {
      id: f.key,
      who,
      did: t.side === "buy" ? "bought" : "sold",
      on: t.on,
      usd: t.usd,
      priceUsd: t.usd === null ? null : t.usd / f.tokens,
      capUsd: t.capUsd,
      gainUsd: ended.get(t.at) ?? null,
      at: Math.floor(f.at),
    };
  });
}

/** How much of a position there was before a fill. Null where its record does not say. */
function startOf(f: PerpFill): number | null {
  const start = (f.row as { startPosition?: unknown } | null)?.startPosition;
  return typeof start === "string" || typeof start === "number" ? Math.abs(Number(start)) : null;
}

/** Some orders of one person in one perps market. */
export interface PerpOrders {
  who: string;
  on: Held;
  /** The rows' names, by the venue's number of the order. */
  names: ReadonlyMap<string, string>;
  /** Every fill of them. */
  pieces: readonly PerpFill[];
  /** All that is on record of the person there. Null where it was not read whole: then nothing is
   *  said to have ended a position. */
  history: readonly PerpFill[] | null;
}

/** What each of these orders did. It stands at the last piece of it, and one that turned a
 *  position round is two rows, the opening above the closing. */
export function perpMade({ who, on, names, pieces, history }: PerpOrders): Made[] {
  const ended = history ? [...perpRows(on, history, null).closed] : [];
  return [...names].flatMap(([order, id]) => {
    const own = pieces.filter((f) => f.order === order);
    const coins = own.reduce((n, f) => n + Math.abs(Number(f.sz)), 0);
    const paid = own.reduce((n, f) => n + Number(f.px) * Math.abs(Number(f.sz)), 0);
    const starts = own.map(startOf);
    // From nothing, or from the other side. Where that is not on record, as the profile says it.
    const fresh = starts.includes(0) || starts.every((n) => n === null) || own.some((f) => f.dir.includes(">"));
    return perpRows(on, own, null).trades.map((t): Made => {
      const shut = t.side === "sell";
      // The positions whose last piece is one of this order's.
      const its = shut ? ended.filter((c) => c.perp?.side === t.perp?.side && own.some((f) => f.at === c.at)) : [];
      for (const c of its) ended.splice(ended.indexOf(c), 1);
      return {
        id: `${id}-${shut ? 1 : 2}`,
        who,
        did: shut ? "closed" : fresh ? "opened" : "increased",
        on,
        perp: t.perp && { side: t.perp.side },
        usd: t.usd,
        priceUsd: coins > 0 ? paid / coins : null,
        capUsd: null,
        gainUsd: its.length > 0 ? its.reduce((n, c) => n + (c.gainUsd ?? 0), 0) : null,
        at: t.at,
      };
    });
  });
}

/* ───────────── whose it is ───────────── */

/** Whose trades Following has: the people the reader follows, and the reader. Nobody who
 *  blocked them, or whom they blocked. */
export function followedBy(reader: string, follows: readonly string[], blocked: readonly string[]): string[] {
  const hidden = new Set(blocked);
  return [...new Set([reader, ...follows])].filter((id) => id === reader || !hidden.has(id));
}

/** Whose trades For You may have: anybody but the reader and the people they follow, whose
 *  trades Following has, and nobody on either side of a block. */
export function strangersTo(reader: string, ids: readonly string[], follows: readonly string[], blocked: readonly string[]): string[] {
  const not = new Set([reader, ...follows, ...blocked]);
  return [...new Set(ids)].filter((id) => !not.has(id));
}

/** Large enough to be brought up before somebody who does not follow whoever made it. */
export const isLarge = (m: Pick<Made, "usd">): boolean => m.usd !== null && m.usd >= LARGE_USD;

/** The rows as they are answered. Each field is named: nothing else can get out with them. A row
 *  of somebody who is not among `people` is not answered. */
export function actsOf(rows: readonly Made[], people: ReadonlyMap<string, Trader>): Act[] {
  return rows.flatMap(({ id, who, did, on, perp, usd, priceUsd, capUsd, gainUsd, at }): Act[] => {
    const by = people.get(who);
    return by ? [{ kind: "trade", trade: { id, who: by, did, on, ...(perp ? { perp } : {}), usd, priceUsd, capUsd, gainUsd, at } }] : [];
  });
}
