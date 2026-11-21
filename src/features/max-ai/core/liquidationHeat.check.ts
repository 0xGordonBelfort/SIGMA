// Self-check for the liquidation heat-map model. Run:
//   npx tsx src/features/max-ai/core/liquidationHeat.check.ts
// Prints one line per case and exits non-zero on any failure. Synthetic
// candles from a seeded generator only — it must never fetch, never use
// Math.random (a failure has to reproduce), and its numbers must never reach
// the UI.
import type { Bar } from "../types";
import type { LiqRange } from "./analysisTypes";
import { liquidationPrice } from "./liquidation";
import {
  HEAT_CANDLES,
  buildLiquidationHeat,
  describeLiquidationHeat,
  modelHeatLevels,
  type LiquidationHeatInput,
} from "./liquidationHeat";

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}

const TIERS = [
  { lowerBound: 0, maxLeverage: 40 },
  { lowerBound: 10_000, maxLeverage: 25 },
];
const T0 = 1_795_000_000; // unix seconds
const OI = 1_000; // base units
const DAY = 86_400;

/** mulberry32: small, seeded, the same sequence on every run. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seeded random walk of `n` candles `step` seconds apart. */
function randomWalk(n: number, step: number, seed: number, start = 60_000): Bar[] {
  const r = prng(seed);
  let px = start;
  return Array.from({ length: n }, (_, i) => {
    const open = px;
    px = px * (1 + (r() - 0.5) * 0.006);
    const high = Math.max(open, px) * (1 + r() * 0.001);
    const low = Math.min(open, px) * (1 - r() * 0.001);
    return { time: T0 + i * step, open, high, low, close: px, volume: 1 + r() * 9 };
  });
}

/** Candles following `mid(i)` with a ±0.05% range; volume from `vol(i)`. */
function path(n: number, mid: (i: number) => number, vol: (i: number) => number, step = 900): Bar[] {
  return Array.from({ length: n }, (_, i) => {
    const m = mid(i);
    return { time: T0 + i * step, open: m, high: m * 1.0005, low: m * 0.9995, close: m, volume: vol(i) };
  });
}

const base = (bars: Bar[], markPx: number, range: LiqRange = "24h"): LiquidationHeatInput => ({
  bars,
  range,
  markPx,
  openInterest: OI,
  maxLeverage: 40,
  marginTiers: TIERS,
});

// 1. Grid dimensions, and every cell a finite non-negative number.
{
  const bars = randomWalk(96, 900, 7);
  const heat = buildLiquidationHeat(base(bars, bars[95].close));
  check(
    "grid is rows × cols with matching axes",
    !!heat &&
      heat.times.length === 48 &&
      heat.prices.length === 36 &&
      heat.cells.length === 36 * 48 &&
      heat.closes.length === 48,
    `cols ${heat?.times.length}, rows ${heat?.prices.length}, cells ${heat?.cells.length}`
  );
  const bad = heat ? heat.cells.filter((v) => !Number.isFinite(v) || v < 0).length : -1;
  const max = heat ? Math.max(...heat.cells) : NaN;
  check(
    "every cell is finite and >= 0, and maxUsd is the largest cell",
    bad === 0 && !!heat && heat.maxUsd === max && max > 0,
    `bad cells ${bad}, maxUsd ${heat?.maxUsd.toFixed(0)}`
  );
  const asc = (xs: number[]) => xs.every((v, i) => i === 0 || v > xs[i - 1]);
  check(
    "times and prices ascend; rowStep matches the price axis",
    !!heat && asc(heat.times) && asc(heat.prices) && Math.abs(heat.prices[1] - heat.prices[0] - heat.rowStep) < 1e-6,
    `rowStep ${heat?.rowStep.toFixed(2)}`
  );
  const few = buildLiquidationHeat(base(randomWalk(10, 900, 7), 60_000));
  check(
    "fewer candles than columns gives one column per candle",
    !!few && few.times.length === 10 && few.cells.length === 36 * 10,
    `cols ${few?.times.length}`
  );
}

// 2. A level created at column c contributes nothing to the columns before c.
{
  // 96 flat candles; only candle 60 carries volume, so every level starts there.
  const bars = path(96, () => 60_000, (i) => (i === 60 ? 5 : 0));
  const heat = buildLiquidationHeat(base(bars, 60_000));
  const m = modelHeatLevels(base(bars, 60_000));
  const c = m?.levels[0]?.startCol ?? -1;
  let before = 0;
  let from = 0;
  if (heat) {
    const cols = heat.times.length;
    heat.cells.forEach((v, k) => {
      if (k % cols < c) before += v;
      else from += v;
    });
  }
  check(
    "nothing is drawn before the column of the candle that implies a level",
    !!heat && c === 30 && before === 0 && from > 0,
    `start column ${c}, notional before it ${before}, from it ${from.toFixed(0)}`
  );
}

// 3. A long level that price later trades through stops at that column.
{
  // Volume only on candle 10 at 100; price rises to 105, then falls to 95.
  const mid = (i: number) => (i < 20 ? 100 : i < 40 ? 100 + (i - 20) * 0.25 : i < 80 ? 105 - (i - 40) * 0.25 : 95);
  const bars = path(96, mid, (i) => (i === 10 ? 5 : 0));
  const input = base(bars, 95);
  const heat = buildLiquidationHeat(input);
  const m = modelHeatLevels(input);
  const price = liquidationPrice((bars[10].high + bars[10].low + bars[10].close) / 3, 40, "long", 40);
  const lv = m?.levels.find((l) => l.side === "long" && Math.abs(l.price - price) < 1e-9);
  // Independently: the first later candle whose low reached the level.
  const hit = bars.findIndex((b, i) => i > 10 && b.low <= price);
  const hitCol = Math.min(47, Math.floor(((bars[hit].time - T0) / (95 * 900)) * 48));
  let right = 0;
  let alive = 0;
  if (heat && lv && lv.row !== null) {
    const cols = heat.times.length;
    for (let c = 0; c < cols; c += 1) {
      const v = heat.cells[lv.row * cols + c];
      if (c > lv.endCol) right += v;
      else if (c >= lv.startCol && v > 0) alive += 1;
    }
  }
  check(
    "a long level traded through later ends in the crossing column and its row is empty to the right",
    !!lv && lv.row !== null && !lv.standing && lv.endCol === hitCol && right === 0 && alive === lv.endCol - lv.startCol + 1,
    `level ${price.toFixed(2)}, columns ${lv?.startCol}–${lv?.endCol} (crossing candle ${hit}, column ${hitCol}), notional to the right ${right}`
  );
  const tenX = m?.levels.find((l) => l.side === "long" && l.price < 95);
  check(
    "a long level price never reached runs to the last column and is standing",
    !!tenX && tenX.standing && tenX.endCol === 47,
    `level ${tenX?.price.toFixed(2)}, end column ${tenX?.endCol}`
  );
}

// 4. Conservation: standing + reached notional on each side is the whole open
//    interest (nothing is rescaled, and nothing vanishes off the grid).
{
  const bars = randomWalk(96, 900, 21);
  const mark = bars[95].close;
  const input = base(bars, mark);
  const m = modelHeatLevels(input);
  const heat = buildLiquidationHeat(input);
  const sum = (side: "long" | "short", standing: boolean) =>
    (m?.levels ?? []).filter((l) => l.side === side && l.standing === standing).reduce((s, l) => s + l.usd, 0);
  const oiUsd = OI * mark;
  const longAll = sum("long", true) + sum("long", false);
  const shortAll = sum("short", true) + sum("short", false);
  check(
    "standing + reached longs equal open interest × mark within 0.5% (and shorts)",
    Math.abs(longAll - oiUsd) / oiUsd < 0.005 && Math.abs(shortAll - oiUsd) / oiUsd < 0.005,
    `longs ${longAll.toFixed(0)}, shorts ${shortAll.toFixed(0)}, open interest ${oiUsd.toFixed(0)}`
  );
  check(
    "longUsd / shortUsd are exactly the standing levels, on the correct side of mark",
    !!heat &&
      Math.abs(heat.longUsd - sum("long", true)) < 1e-6 &&
      Math.abs(heat.shortUsd - sum("short", true)) < 1e-6 &&
      (m?.levels ?? []).every((l) => !l.standing || (l.side === "long" ? l.price < mark : l.price > mark)),
    `standing long ${heat?.longUsd.toFixed(0)}, standing short ${heat?.shortUsd.toFixed(0)}`
  );
}

// 5. A market that only traded ABOVE the current mark reads heavier "long":
//    the volume traded just above the mark, price then ran up 25% and came
//    back (reaching the short levels of that volume on the way), and the long
//    levels below are the pool still standing. Unlike the levels panel there
//    is no ±10% window here, so the side is decided by which levels price
//    reached inside the range — a plain drift away from the volume does not
//    do it (both sides lose the same share), a round trip does.
{
  const spike = (dir: 1 | -1) => (i: number) =>
    i < 30 ? 60_000 : i < 50 ? 60_000 * (1 + (dir * 0.25 * (i - 30)) / 20) : i < 70 ? 60_000 * (1 + (dir * 0.25 * (70 - i)) / 20) : 60_000;
  const bars = path(96, spike(1), (i) => (i < 30 ? 1 + (i % 5) : 0));
  const heat = buildLiquidationHeat(base(bars, 59_900));
  check(
    'market that only traded above the mark reads heavier === "long"',
    heat?.heavier === "long" && heat.longUsd > heat.shortUsd && heat.ratio !== null && heat.ratio >= 1.25,
    `heavier ${heat?.heavier}, long ${heat?.longUsd.toFixed(0)}, short ${heat?.shortUsd.toFixed(0)}, ratio ${heat?.ratio?.toFixed(2) ?? "null"}`
  );
  const line = heat ? describeLiquidationHeat(heat) : "";
  const banned = /\b(buy|sell|enter|exit|should|consider|will|wait|expect)\b/i;
  check(
    "the read and every assumption are worded as detection, and say it is a model",
    line === "Larger estimated liquidation pool is below price" &&
      !!heat &&
      !banned.test([line, ...heat.assumptions].join(" ")) &&
      heat.assumptions.some((a) => a.includes("This is a model, not real positions.")),
    line
  );
  // Mirror: the round trip went down through the long levels instead.
  const down = path(96, spike(-1), (i) => (i < 30 ? 1 + (i % 5) : 0));
  const mirror = buildLiquidationHeat(base(down, 60_100));
  check(
    'mirror: a market that only traded below the mark reads heavier === "short"',
    mirror?.heavier === "short",
    `heavier ${mirror?.heavier}, long ${mirror?.longUsd.toFixed(0)}, short ${mirror?.shortUsd.toFixed(0)}`
  );
  // A one-way drift away from the volume takes the same share from each side.
  const drift = buildLiquidationHeat(base(path(96, (i) => 60_000 * (1 + (0.3 * i) / 95), (i) => 1 + (i % 5)), 59_900));
  check(
    'a one-way climb with the mark back under it reads "balanced" (no window: both sides lose alike)',
    drift?.heavier === "balanced",
    `heavier ${drift?.heavier}, long ${drift?.longUsd.toFixed(0)}, short ${drift?.shortUsd.toFixed(0)}`
  );
  const flat = buildLiquidationHeat(base(path(96, () => 60_000, () => 1), 60_000));
  check(
    'a flat market reads "balanced"',
    flat?.heavier === "balanced",
    `heavier ${flat?.heavier}, ratio ${flat?.ratio?.toFixed(2) ?? "null"}`
  );
}

// 6. The three ranges cut the same 30-day series differently.
{
  const bars = randomWalk(30 * 96, 900, 99); // 30 days of 15m candles
  const mark = bars[bars.length - 1].close;
  const expected: Record<LiqRange, number> = { "24h": 96, "1w": 7 * 96, "1m": 30 * 96 };
  for (const range of ["24h", "1w", "1m"] as const) {
    const m = modelHeatLevels(base(bars, mark, range));
    const heat = buildLiquidationHeat(base(bars, mark, range));
    const spanS = heat ? bars[bars.length - 1].time - heat.times[0] : NaN;
    check(
      `range ${range} uses only its own candles and reports itself`,
      !!m && !!heat && m.barsUsed === expected[range] && heat.range === range && spanS < HEAT_CANDLES[range].seconds,
      `candles ${m?.barsUsed} (expected ${expected[range]}), range ${heat?.range}, span ${(spanS / DAY).toFixed(2)} days`
    );
  }
}

// 7. Degenerate input returns null instead of a picture.
{
  const bars = randomWalk(96, 900, 3);
  const mark = bars[95].close;
  const cases: [string, LiquidationHeatInput][] = [
    ["no candles", base([], mark)],
    ["zero volume", base(bars.map((b) => ({ ...b, volume: 0 })), mark)],
    ["mark 0", base(bars, 0)],
    ["mark NaN", base(bars, NaN)],
    ["open interest 0", { ...base(bars, mark), openInterest: 0 }],
    ["open interest Infinity", { ...base(bars, mark), openInterest: Infinity }],
    ["no margin tiers", { ...base(bars, mark), marginTiers: [] }],
    ["max leverage NaN", { ...base(bars, mark), maxLeverage: NaN }],
    ["cols 0", { ...base(bars, mark), cols: 0 }],
    ["all prices NaN", base(bars.map((b) => ({ ...b, high: NaN, low: NaN, close: NaN })), mark)],
  ];
  const notNull = cases.filter(([, input]) => buildLiquidationHeat(input) !== null).map(([n]) => n);
  check("degenerate inputs return null", notNull.length === 0, notNull.length ? `not null: ${notNull.join(", ")}` : `${cases.length} cases`);
}

// 7b. A quiet market capped at low leverage still gets a picture: the frame
// widens past the 8% floor to hold the nearest level on each side. (At a
// fixed 8% a 3x market had every level off the grid and a blank map.)
{
  for (const lev of [3, 5, 10]) {
    const bars = path(96, (i) => 100 + Math.sin(i / 7) * 0.5, () => 10);
    const input: LiquidationHeatInput = {
      bars,
      range: "24h",
      markPx: 100,
      openInterest: OI,
      maxLeverage: lev,
      marginTiers: [{ lowerBound: 0, maxLeverage: lev }],
    };
    const heat = buildLiquidationHeat(input);
    const m = modelHeatLevels(input);
    let below = 0;
    let above = 0;
    if (heat) {
      const cols = heat.times.length;
      heat.cells.forEach((v, k) => {
        if (!(v > 0)) return;
        if (heat.prices[Math.floor(k / cols)] < heat.markPx) below += 1;
        else above += 1;
      });
    }
    // Every nearest-leverage level has a row; none of them is off the grid.
    const nearestPrices = new Set<number>();
    for (const b of bars) {
      const entry = (b.high + b.low + b.close) / 3;
      nearestPrices.add(liquidationPrice(entry, lev, "long", lev));
      nearestPrices.add(liquidationPrice(entry, lev, "short", lev));
    }
    const nearestOff = m ? m.levels.filter((l) => l.row === null && nearestPrices.has(l.price)).length : -1;
    const nearestOn = m ? m.levels.filter((l) => l.row !== null && nearestPrices.has(l.price)).length : -1;
    const lo = heat ? heat.prices[0] - heat.rowStep / 2 : NaN;
    const hi = heat ? heat.prices[heat.prices.length - 1] + heat.rowStep / 2 : NaN;
    const low = Math.min(...bars.map((b) => b.low));
    const high = Math.max(...bars.map((b) => b.high));
    check(
      `quiet ${lev}x market: cells on both sides of price, frame at least 8% each way`,
      !!heat && heat.maxUsd > 0 && below > 0 && above > 0 && nearestOff === 0 && nearestOn === 2 * bars.length && lo <= low * 0.92 + 1e-9 && hi >= high * 1.08 - 1e-9,
      `cells below ${below}, above ${above}, nearest levels on grid ${nearestOn} of ${2 * bars.length}, frame ${lo.toFixed(2)}–${hi.toFixed(2)}`
    );
  }
}

// 8. Duplicate and out-of-order times neither throw nor change the answer.
{
  const bars = randomWalk(96, 900, 5);
  const mark = bars[95].close;
  const clean = buildLiquidationHeat(base(bars, mark));
  const r = prng(11);
  const messy = [...bars, bars[40], bars[41], bars[95]].sort(() => r() - 0.5);
  let threw = false;
  let again: ReturnType<typeof buildLiquidationHeat> = null;
  try {
    again = buildLiquidationHeat(base(messy, mark));
  } catch {
    threw = true;
  }
  const same =
    !!clean &&
    !!again &&
    clean.cells.length === again.cells.length &&
    clean.cells.every((v, i) => Math.abs(v - again!.cells[i]) < 1e-6) &&
    Math.abs(clean.longUsd - again.longUsd) < 1e-6;
  check("shuffled candles with duplicates give the same grid without throwing", !threw && same, threw ? "threw" : `same ${same}`);
}

if (failed > 0) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
