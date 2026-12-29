// What an account was worth before, worked out from what is on record of each part of
// it. Pure: no database, no network, no clock. worthPast.check.ts runs it; worth.ts
// reads the records and hands them in.
//
// ⚠️ WHAT IS NOT KNOWN IS NOT MADE UP. A part says what it was at a time, or that this
// is not known. It is then drawn as it was at the nearest later time that is, so that
// a line has no gap and no jump that never happened, and the line says so (`unsure`):
// the page reads no figure off it.

import { eachRange, WORTH_RANGES, type WorthLine, type WorthRange, type WorthRead } from "@/components/profile/phone/worthMath";
import type { Bar } from "@/features/max-ai/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Points to a line. */
export const POINTS = 48;

export interface Point {
  at: number;
  value: number;
}

/** One part of the balance, in dollars. */
export interface Part {
  /** Null: it could not be read. */
  now: number | null;
  /** What it was then. Null: not known. */
  at: (then: number) => number | null;
  /** Its first money on record. */
  since: number | null;
}

/** A part the account does not have. */
export const NONE: Part = { now: 0, at: () => 0, since: null };
export const UNREAD: Part = { now: null, at: () => null, since: null };

/** The last of `times`, the oldest first, that is not after `then`. -1: all are. */
export function lastBy(times: readonly number[], then: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= then) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** What something was at any time, from the times it was read at, the oldest first:
 *  between two of them it is on the way from one to the other. Null before the first. */
export function through(points: readonly Point[]): (then: number) => number | null {
  const times = points.map((p) => p.at);
  return (then) => {
    const i = lastBy(times, then);
    if (i < 0) return null;
    const [a, b] = [points[i], points[i + 1]];
    return b ? a.value + ((b.value - a.value) * (then - a.at)) / (b.at - a.at) : a.value;
  };
}

const inTime = (points: readonly Point[]): Point[] => [...points].sort((a, b) => a.at - b.at);

/** The ledger's cash: what it is now, and its changes, the newest first. `whole`:
 *  they are all of them. */
export function cashPart(nowMicro: bigint, changes: readonly { at: number; micro: bigint }[], whole: boolean): Part {
  const points: Point[] = [];
  let micro = nowMicro;
  for (const c of changes) {
    points.push({ at: c.at, value: Number(micro) / 1e6 });
    micro -= c.micro;
  }
  points.reverse();
  const times = points.map((p) => p.at);
  const before = whole ? Number(micro) / 1e6 : null;
  return { now: Number(nowMicro) / 1e6, at: (then) => points[lastBy(times, then)]?.value ?? before, since: times[0] ?? null };
}

/** The changes of several accounts as those of one, the newest first, and whether
 *  these are all of them. `most`: how many of one account were read at most. One
 *  that has more says nothing of the time before them, and so neither do the rest. */
export function togetherOf<T extends { at: number }>(lists: readonly (readonly T[])[], most: number): [changes: T[], whole: boolean] {
  const cut = lists.filter((l) => l.length >= most).map((l) => l[l.length - 1].at);
  const from = Math.max(-Infinity, ...cut);
  return [lists.flatMap((l) => l.filter((c) => c.at >= from)).sort((a, b) => b.at - a.at), cut.length === 0];
}

/** The perps account: what it is `now`, and what the venue wrote down of it, in any
 *  order. A record that opens on nothing opens with the account; one that opens on
 *  something says nothing of the time before. `past` null: it could not be read. */
export function perpsPart(usd: number | null, past: readonly Point[] | null, now: number): Part {
  const points = inTime((past ?? []).filter((p) => p.at < now));
  const have = usd ?? points[points.length - 1]?.value ?? null;
  if (have === null) return UNREAD;
  const was = through([...points, { at: now, value: have }]);
  const opens = past === null ? null : (points[0]?.value ?? have);
  return { now: have, at: (then) => was(then) ?? (opens === 0 ? 0 : null), since: points.find((p) => p.value > 0)?.at ?? null };
}

/** What a coin cost, from the closes of its candles, in any number of series.
 *  `nowUsd` is what the balance is counted at, and the candles are another market's:
 *  they are a fraction of a percent apart, and the whole record is held to it. */
export function coinPast(series: readonly { stepMs: number; bars: readonly Bar[] }[], nowUsd: number | null, now: number): Point[] {
  const newest = series.reduce<Bar | null>((a, { bars }) => (bars.length > 0 && bars[bars.length - 1].time > (a?.time ?? 0) ? bars[bars.length - 1] : a), null);
  if (!newest) return [];
  const held = nowUsd !== null && newest.close > 0 ? nowUsd / newest.close : 1;
  const closed = series.flatMap(({ stepMs, bars }) => bars.map((b) => ({ at: b.time * 1000 + stepMs, value: b.close * held })));
  return [...inTime(closed.filter((p) => p.at < now)), { at: now, value: newest.close * held }];
}

/** Which of a wallet's transactions, the oldest first, say what it held at these times:
 *  one says it of the time since the one before it, and of the time from it on. The
 *  newest come first. Since its last one a wallet holds what it holds now. */
export function readsFor(times: readonly number[], samples: readonly number[]): number[] {
  const after = [...new Set(samples.map((t) => lastBy(times, t)))].filter((i) => i < times.length - 1).sort((a, b) => b - a);
  const reads: number[] = [];
  let told = Infinity;
  for (const i of after) {
    if (i >= told) continue;
    reads.push(Math.max(i, 0));
    told = Math.max(i, 0) - 1;
  }
  return reads;
}

export interface WalletRecord {
  /** Coins in it now. */
  coins: number;
  /** When each of its transactions was, the oldest first. `whole`: these are all. */
  times: readonly number[];
  whole: boolean;
  /** What it held before and after one of them, where that was read. */
  told: (i: number) => readonly [before: number, after: number] | undefined;
}

export function walletPart(w: WalletRecord, priceNow: number | null, priceAt: (then: number) => number | null): Part {
  const held = (then: number): number | null => {
    const i = lastBy(w.times, then);
    const coins = i === w.times.length - 1 ? w.coins : (w.told(i)?.[1] ?? w.told(i + 1)?.[0] ?? null);
    // Before its first transaction a wallet holds nothing. One that did has more of
    // them than were listed.
    return i >= 0 || (w.whole && coins === 0) ? coins : null;
  };
  const worth = (coins: number | null, price: number | null): number | null => {
    if (coins === 0) return 0;
    return coins === null || price === null ? null : coins * price;
  };
  return { now: worth(w.coins, priceNow), at: (then) => worth(held(then), priceAt(then)), since: w.times[0] ?? null };
}

export type Windows = Readonly<Record<WorthRange, readonly number[]>>;

/** The times the four lines are drawn at, the last of each being now. The fourth opens
 *  with the first thing on record. */
export function windowsOf(now: number, since: number): Windows {
  const from = (start: number) => Array.from({ length: POINTS }, (_, i) => (i === POINTS - 1 ? now : start + ((now - start) * i) / (POINTS - 1)));
  return { "24h": from(now - DAY), "7d": from(now - 7 * DAY), "30d": from(now - 30 * DAY), all: from(Math.min(since, now - HOUR)) };
}

/** Everything together, at those times. */
export function linesOf(parts: readonly Part[], windows: Windows): Omit<WorthRead, "wallet"> {
  const short = parts.some((p) => p.now === null);
  const line = (times: readonly number[]): WorthLine => {
    const points = times.map(() => 0);
    let unsure = short;
    for (const part of parts) {
      let value = part.now;
      for (let i = times.length - 1; i >= 0 && value !== null; i -= 1) {
        const then = i === times.length - 1 ? value : part.at(times[i]);
        if (then === null) unsure = true;
        else value = then;
        points[i] += value;
      }
    }
    return { points: points.map((v) => Math.round(v * 1e4) / 1e4), spanMs: times[times.length - 1] - times[0], ...(unsure ? { unsure: true as const } : {}) };
  };
  const lines = eachRange((r) => line(windows[r]));
  const partial = WORTH_RANGES.some((r) => lines[r.key].unsure);
  return { lines, ...(short ? { short: true as const } : {}), ...(partial ? { partial: true as const } : {}) };
}
