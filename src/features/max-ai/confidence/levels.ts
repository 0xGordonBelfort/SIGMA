// THE NEAREST SIGNIFICANT HIGHER-TIMEFRAME SUPPORT AND RESISTANCE. Fear and
// Greed is never scored alone: it is read against the prevailing trend and
// against where price sits between these two levels (fearGreed.ts), and the
// liquidation sweep looks for pools just beyond them (liquidation.ts).
//
// Levels are the higher timeframe's swing highs and lows (closed candles),
// grouped when they sit within half an ATR of each other. A level touched by
// two or more swings is significant; so is the most recent swing high and the
// most recent swing low, which a trader marks first even when it has been
// touched once.
//
// A LEVEL'S ROLE IS THE SIDE PRICE CAME TO IT FROM: the newest
// higher-timeframe close outside its band. Price that came down to a level
// meets it as support; price that came up to it meets it as resistance. So
// the role holds wherever price is inside the band: a dip a hair under a
// support is price AT that support (the sweep the founder's bounce case is
// about), never "at resistance", because closes that stay inside the band
// (wicks, sweeps) do not move it. And a level that price closed through has
// swapped roles by the time price comes back to it: a breakout retest meets
// the old resistance as support, a breakdown retest meets the old support as
// resistance. A level price has not closed outside of takes its role from its
// own swings (mostly lows: support; mostly highs: resistance; as many of
// each: its newest swing's). Outside every band, support is the nearest level
// below price and resistance the nearest above.
//
// It is read at the MARKET's price (the last close), never at a ticket's
// entry: where price is is a fact about the market, and a limit order placed
// into a level must not move the level (core/marketRead.ts).
import type { Bar } from "../types";
import { atr } from "../core/patterns";
import { swingPivots } from "./swings";
import type { HigherTf } from "./timeframes";
import type { Level, LevelsRead } from "./types";

/** Swing size on the higher timeframe: 1.5 ATR, at least 0.3% of price. */
export const LEVEL_SWING_ATR = 1.5;
/** Swings within this many higher-timeframe ATRs are one level. */
export const LEVEL_MERGE_ATR = 0.5;
/** "At a level" within this many higher-timeframe ATRs… */
export const LEVEL_BAND_ATR = 0.5;
/** …and never inside less than this share of price. */
export const LEVEL_BAND_MIN_PCT = 0.0025;

/** A significant level before it is placed against a price. `pivotRole` is
 *  the role its own swings give it (mostly lows: support; mostly highs:
 *  resistance; as many of each: its newest swing's); it decides only when no
 *  close has left the level's band (see `approachRole`). */
export interface FoundLevel {
  price: number;
  touches: number;
  lastTime: number;
  pivotRole: "support" | "resistance";
}

/** All significant levels on the higher timeframe's closed candles, sorted by
 *  price ascending, with the ATR the bands are sized on. */
export function findLevels(htf: Bar[]): { levels: FoundLevel[]; atr: number | null } {
  if (htf.length < 20) return { levels: [], atr: null };
  const a = atr(htf);
  const lastAtr = a[a.length - 1];
  if (!(lastAtr > 0)) return { levels: [], atr: null };
  const pivots = swingPivots(htf, LEVEL_SWING_ATR, 0.003, a);
  if (pivots.length === 0) return { levels: [], atr: lastAtr };
  const merge = LEVEL_MERGE_ATR * lastAtr;
  // Group by price: walk the pivots sorted by price and start a new group
  // whenever the next is further than `merge` from the group's mean.
  const sorted = [...pivots].sort((x, y) => x.price - y.price);
  const groups: { prices: number[]; times: number[]; idx: number[]; highs: number; lows: number; newest: { i: number; type: "H" | "L" } }[] = [];
  for (const p of sorted) {
    const g = groups[groups.length - 1];
    const mean = g ? g.prices.reduce((s, v) => s + v, 0) / g.prices.length : 0;
    if (g && p.price - mean <= merge) {
      g.prices.push(p.price);
      g.times.push(htf[p.i].time);
      g.idx.push(p.i);
      if (p.type === "H") g.highs += 1;
      else g.lows += 1;
      if (p.i > g.newest.i) g.newest = { i: p.i, type: p.type };
    } else
      groups.push({
        prices: [p.price],
        times: [htf[p.i].time],
        idx: [p.i],
        highs: p.type === "H" ? 1 : 0,
        lows: p.type === "L" ? 1 : 0,
        newest: { i: p.i, type: p.type },
      });
  }
  const lastHigh = [...pivots].reverse().find((p) => p.type === "H");
  const lastLow = [...pivots].reverse().find((p) => p.type === "L");
  const levels = groups
    .filter((g) => g.prices.length >= 2 || g.idx.includes(lastHigh?.i ?? -1) || g.idx.includes(lastLow?.i ?? -1))
    .map((g) => ({
      price: g.prices.reduce((s, v) => s + v, 0) / g.prices.length,
      touches: g.prices.length,
      lastTime: Math.max(...g.times),
      pivotRole:
        g.lows > g.highs || (g.lows === g.highs && g.newest.type === "L") ? ("support" as const) : ("resistance" as const),
    }));
  return { levels, atr: lastAtr };
}

/** The side price came to a level from: the newest higher-timeframe close
 *  outside the level's band. Above it: support (price came down to it).
 *  Below it: resistance (price came up to it). Null when every close is
 *  inside the band. */
export function approachRole(htf: Bar[], level: number, band: number): "support" | "resistance" | null {
  for (let i = htf.length - 1; i >= 0; i--) {
    const c = htf[i].close;
    if (c > level + band) return "support";
    if (c < level - band) return "resistance";
  }
  return null;
}

/** The level price is AT (within the band; the nearest when two are), with
 *  its role, and the nearest significant level on the other side of it; or,
 *  outside every band, the nearest level below and above `price`. */
export function readLevels(htf: Bar[] | null | undefined, tf: HigherTf, price: number): LevelsRead | null {
  if (!htf || !(price > 0)) return null;
  const { levels, atr: a } = findLevels(htf);
  if (a == null || levels.length === 0) return null;
  const band = Math.max(LEVEL_BAND_ATR * a, LEVEL_BAND_MIN_PCT * price);
  const as = (l: FoundLevel, kind: Level["kind"]): Level => ({ price: l.price, touches: l.touches, lastTime: l.lastTime, kind });
  const below = (p: number, skip?: FoundLevel) =>
    levels.filter((l) => l !== skip && l.price <= p).reduce<FoundLevel | null>((best, l) => (!best || l.price > best.price ? l : best), null);
  const above = (p: number, skip?: FoundLevel) =>
    levels.filter((l) => l !== skip && l.price > p).reduce<FoundLevel | null>((best, l) => (!best || l.price < best.price ? l : best), null);
  const at = levels
    .filter((l) => Math.abs(l.price - price) <= band)
    .reduce<FoundLevel | null>((best, l) => (!best || Math.abs(l.price - price) < Math.abs(best.price - price) ? l : best), null);
  if (at) {
    const role = approachRole(htf, at.price, band) ?? at.pivotRole;
    if (role === "support") {
      const r = above(Math.max(price, at.price), at);
      return { tf, support: as(at, "support"), resistance: r ? as(r, "resistance") : null, location: "support", band };
    }
    const s = below(Math.min(price, at.price), at);
    return { tf, support: s ? as(s, "support") : null, resistance: as(at, "resistance"), location: "resistance", band };
  }
  const s = below(price);
  const r = above(price);
  return { tf, support: s ? as(s, "support") : null, resistance: r ? as(r, "resistance") : null, location: "mid", band };
}
