// What a sample collection's pieces are for sale at, and the figures its page has. A
// sample's alone: nothing real has a floor yet, on any network.

import { stepsOf, type Counted, type ReachRange } from "@/components/profile/phone/reachMath";
import { SAMPLE_HANDLES, unitOf } from "@/components/token/phone/phoneTokenMath";
import type { Collection } from "./types";

const DAY = 86_400_000;

/** How old every sample collection is. */
export const FLOOR_AGE_MS = 38 * DAY;

export interface Listing {
  n: number;
  usd: number;
  handle: string;
}

export interface Floor {
  /** What its orders, its drawings and its samples are kept under. */
  key: string;
  usd: number;
  /** Over a day, in percent. */
  move: number;
  volumeUsd: number;
  topOfferUsd: number;
  lastUsd: number;
  holders: number;
  /** The cheapest first. */
  forSale: readonly Listing[];
}

/** Its floor, the move of it over a day, and what was traded in that day. One that is
 *  still being minted stands a little under what a new one costs. */
const FLOORS: Record<string, readonly [usd: number, move: number, volumeUsd: number]> = {
  trenchers: [22.8, 6.4, 18_420],
  "delta-seats": [47.5, -2.1, 9_310],
  "ticker-tape": [17.9, 3.3, 2_840],
  "green-candle-club": [11.4, 12.7, 21_650],
  "vault-scans": [26.8, -4.6, 7_120],
  "cue-cards": [4.2, 1.8, 6_980],
  netizens: [61.4, 18.2, 34_700],
  "paper-hands": [148, -6.3, 12_900],
  "big-red-originals": [236, 9.1, 15_480],
};

/** To five cents. */
export const toFive = (usd: number): number => Math.round(usd * 20) / 20;

const made = new Map<string, Floor>();

/** Null for a real one, and for one with nothing for sale: it has not opened. */
export function floorOf(one: Collection): Floor | null {
  const figures = one.real ? undefined : FLOORS[one.slug];
  if (!figures) return null;
  const was = made.get(one.slug);
  if (was) return was;
  const [usd, move, volumeUsd] = figures;
  const key = `demo-nft-${one.slug}`;
  const u = (k: string) => unitOf(`${key}:${k}`);
  const many = Math.min(64, Math.max(12, Math.round(one.minted * 0.03)));
  const taken = new Set(one.mine.map((piece) => piece.n));
  const forSale: Listing[] = [];
  let at = usd;
  for (let i = 0; i < many; i += 1) {
    let n = 1 + Math.floor(u(`n${i}`) * one.minted);
    while (taken.has(n)) n = (n % one.minted) + 1;
    taken.add(n);
    forSale.push({
      n,
      usd: i === 0 ? usd : toFive(at),
      handle: SAMPLE_HANDLES[Math.floor(u(`by${i}`) * SAMPLE_HANDLES.length) % SAMPLE_HANDLES.length],
    });
    at *= 1.002 + 0.02 * u(`up${i}`) ** 2 + (i % 9 === 8 ? 0.05 : 0);
  }
  const floor: Floor = {
    key,
    usd,
    move,
    volumeUsd,
    topOfferUsd: toFive(usd * 0.94),
    lastUsd: toFive(usd * 1.01),
    holders: Math.round(one.minted * (0.34 + 0.2 * u("holders"))),
    forSale,
  };
  made.set(one.slug, floor);
  return floor;
}

export interface FloorVolume {
  /** In dollars, the oldest first; the last one ends now. */
  bars: number[];
  stepMs: number;
  volume: Counted;
}

/** What was traded in each hour, day or week of a window. Today's is the figure the page
 *  has for a day. */
export function floorVolume(floor: Floor, range: ReachRange, now: number): FloorVolume {
  const u = (k: string) => unitOf(`${floor.key}:${k}`);
  const dayOf = (back: number) => (back === 0 ? floor.volumeUsd : back * DAY < FLOOR_AGE_MS ? floor.volumeUsd * (0.3 + 1.3 * u(`day${back}`)) : 0);
  const days = (from: number, many: number) => Array.from({ length: many }, (_, i) => dayOf(from + i)).reduce((sum, usd) => sum + usd, 0);
  const { count, stepMs } = stepsOf(range, now - FLOOR_AGE_MS, now);
  if (stepMs < DAY) {
    const parts = Array.from({ length: count }, (_, i) => 0.12 + u(`hour${i}`) ** 2);
    const all = parts.reduce((sum, part) => sum + part, 0);
    return { bars: parts.map((part) => (floor.volumeUsd * part) / all), stepMs, volume: { now: floor.volumeUsd, before: dayOf(1) } };
  }
  const each = stepMs / DAY;
  const many = count * each;
  const bars = Array.from({ length: count }, (_, i) => days((count - 1 - i) * each, each));
  // Set against the window before it, where the collection is old enough to have one.
  return { bars, stepMs, volume: { now: days(0, many), before: 2 * many * DAY <= FLOOR_AGE_MS ? days(many, many) : null } };
}
