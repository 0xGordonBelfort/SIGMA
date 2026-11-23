// Self-check for the liquidation heat-map model. Run:
//   npx tsx src/features/max-ai/core/liquidationHeat.check.ts
// Prints one line per case and exits non-zero on any failure. Synthetic
// candles from a seeded generator only — it must never fetch, never use
// Math.random (a failure has to reproduce), and its numbers must never reach
// the UI.
import type { Bar } from "../types";
import type { HeatCluster, LiqRange } from "./analysisTypes";
import { formatLiquidationUsd, liquidationPrice } from "./liquidation";
import {
  HEAT_CANDLES,
  HEAT_CLUSTER_BAND_PCT,
  HEAT_MAX_CLUSTERS_PER_SIDE,
  buildLiquidationHeat,
  clusterCoverage,
  clusterHeatLevels,
  describeLiquidationHeat,
  liquidationRatio,
  modelHeatLevels,
  liquidationBiasSentence,
  type HeatLevel,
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
    line === "Larger liquidation pool is below price" &&
      !!heat &&
      // founder 2026-11-23 — no "Estimated"/"est." on liquidation views.
      !/estimat|\best\./i.test([line, ...heat.assumptions].join(" ")) &&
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

// 9. Clusters: the groups are well-formed on random walks of every range.
{
  const seeds = [7, 21, 99, 314];
  const problems: string[] = [];
  let seen = 0;
  for (const seed of seeds) {
    for (const range of ["24h", "1w", "1m"] as const) {
      const bars = randomWalk(30 * 96, 900, seed);
      const mark = bars[bars.length - 1].close;
      const heat = buildLiquidationHeat(base(bars, mark, range));
      const tag = `seed ${seed} ${range}`;
      if (!heat) {
        problems.push(`${tag}: no heat`);
        continue;
      }
      const cs = heat.clusters;
      seen += cs.length;
      if (cs.length === 0) problems.push(`${tag}: no clusters`);
      if (!cs.every((c, i) => i === 0 || c.usd <= cs[i - 1].usd)) problems.push(`${tag}: not sorted by usd`);
      if (new Set(cs.map((c) => c.id)).size !== cs.length) problems.push(`${tag}: duplicate ids`);
      const lastCol = heat.times.length - 1;
      for (const side of ["long", "short"] as const) {
        const mine = cs.filter((c) => c.side === side);
        if (mine.length > HEAT_MAX_CLUSTERS_PER_SIDE) problems.push(`${tag}: ${mine.length} ${side} clusters`);
        // ids are the usd rank within the side.
        if (!mine.every((c, i) => c.id === `${side}:${i}`)) problems.push(`${tag}: ${side} ids out of rank order`);
        const byLow = [...mine].sort((a, b) => a.low - b.low);
        for (let i = 1; i < byLow.length; i += 1) {
          if (byLow[i].low < byLow[i - 1].high - 1e-6) problems.push(`${tag}: ${side} clusters overlap`);
        }
        const standingUsd = mine.filter((c) => c.standing).reduce((sum, c) => sum + c.usd, 0);
        const total = side === "long" ? heat.longUsd : heat.shortUsd;
        if (standingUsd > total * (1 + 1e-9) + 1e-6) problems.push(`${tag}: ${side} standing clusters exceed the side total`);
        // Reached groups only ever FILL a side that has too few standing ones.
        const standingCount = mine.filter((c) => c.standing).length;
        if (mine.some((c) => !c.standing) && standingCount >= HEAT_MAX_CLUSTERS_PER_SIDE) problems.push(`${tag}: reached ${side} group beside a full set`);
      }
      for (const c of cs) {
        if (!(c.low <= c.price && c.price <= c.high)) problems.push(`${tag}: ${c.id} price outside its band`);
        if (!(c.usd > 0) || !Number.isFinite(c.usd)) problems.push(`${tag}: ${c.id} usd ${c.usd}`);
        if (c.startCol < 0 || c.endCol > lastCol || c.startCol > c.endCol) problems.push(`${tag}: ${c.id} columns ${c.startCol}–${c.endCol}`);
        if (c.standing && c.endCol !== lastCol) problems.push(`${tag}: ${c.id} standing but ends early`);
        if (c.standing && (c.side === "long" ? !(c.high <= mark + 1e-6 && c.price < mark) : !(c.low >= mark - 1e-6 && c.price > mark)))
          problems.push(`${tag}: ${c.id} standing on the wrong side of mark`);
        if (Math.abs(c.distancePct - ((c.price - mark) / mark) * 100) > 1e-9) problems.push(`${tag}: ${c.id} distancePct`);
      }
      const cov = clusterCoverage(heat);
      if (!(cov.long >= 0 && cov.long <= 1 && cov.short >= 0 && cov.short <= 1)) problems.push(`${tag}: coverage ${cov.long}, ${cov.short}`);
    }
  }
  check(
    "clusters: capped per side, non-overlapping, price inside its band, standing ones on the correct side of mark, never more than the side total, coverage in 0..1",
    problems.length === 0 && seen > 0,
    problems.length ? problems.slice(0, 4).join("; ") : `${seen} clusters over ${seeds.length * 3} heats`
  );
}

// 10. Two well-separated entry zones give two groups where one tight zone
//     gives one. Near 100 a band is about 0.5 wide. The 40x long level of an
//     entry at 100 sits at 98.73 and of an entry at 98.5 at 97.25: three
//     bands apart, with empty bands between.
{
  const lv40 = (entry: number) => liquidationPrice(entry, 40, "long", 40);
  const holding = (cs: HeatCluster[], price: number) => cs.find((c) => c.side === "long" && c.standing && c.low <= price && price <= c.high);
  // Volume at 98.5 first, then a quiet climb, then volume at 100.
  const two = path(96, (i) => (i < 30 ? 98.5 : i < 40 ? 98.5 + (i - 30) * 0.15 : 100), (i) => (i < 30 || i >= 40 ? 5 : 0));
  const one = path(96, () => 100, () => 5);
  const twoHeat = buildLiquidationHeat(base(two, 100));
  const oneHeat = buildLiquidationHeat(base(one, 100));
  const a = twoHeat ? holding(twoHeat.clusters, lv40(100)) : undefined;
  const b = twoHeat ? holding(twoHeat.clusters, lv40(98.5)) : undefined;
  const near = (h: typeof oneHeat) => (h ? h.clusters.filter((c) => c.side === "long" && c.standing && c.price > 96.8).length : -1);
  check(
    "two separated entry zones give two distinct long clusters; one tight zone gives one",
    !!a && !!b && a.id !== b.id && a.low >= b.high && near(twoHeat) === 2 && near(oneHeat) === 1,
    `two zones: ${a?.id} at ${a?.price.toFixed(2)} and ${b?.id} at ${b?.price.toFixed(2)} (${near(twoHeat)} groups above 96.8); one zone: ${near(oneHeat)} group`
  );
  // A group spans a whole number of bands, each a fixed RATIO of price, and
  // its edges are rungs of the fixed ladder (a whole power of the ratio).
  const step = Math.log1p(HEAT_CLUSTER_BAND_PCT / 100);
  const whole = (x: number) => Math.abs(x - Math.round(x)) < 1e-6;
  check(
    "the band constant is the one the groups were cut with, on a ladder that does not depend on the mark",
    !!a && whole(Math.log(a.high / a.low) / step) && whole(Math.log(a.low) / step) && Math.round(Math.log(a.high / a.low) / step) >= 1,
    `band ${a?.low.toFixed(2)}–${a?.high.toFixed(2)} = ${a ? Math.round(Math.log(a.high / a.low) / step) : "?"} band(s) of ${HEAT_CLUSTER_BAND_PCT}%`
  );
}

// 10b. STABILITY. The live hook rebuilds the model whenever the mark drifts
//      0.05%. A group a reader has quoted must not move, merge or split
//      because of that: with the same levels, the cluster set is the same at
//      mark, mark + 0.05% and mark − 0.05% (only distancePct, and the edge of
//      a band the mark itself is inside, may differ).
{
  const problems: string[] = [];
  let compared = 0;
  for (const seed of [7, 21, 99, 314]) {
    for (const range of ["24h", "1w", "1m"] as const) {
      const bars = randomWalk(30 * 96, 900, seed);
      const mark = bars[bars.length - 1].close;
      const m = modelHeatLevels(base(bars, mark, range));
      if (!m) {
        problems.push(`seed ${seed} ${range}: no levels`);
        continue;
      }
      const ref = clusterHeatLevels(m.levels, mark);
      for (const k of [1.0005, 0.9995]) {
        const moved = clusterHeatLevels(m.levels, mark * k);
        const tag = `seed ${seed} ${range} ×${k}`;
        if (moved.length !== ref.length) {
          problems.push(`${tag}: ${ref.length} groups became ${moved.length}`);
          continue;
        }
        for (const c of ref) {
          const d = moved.find((x) => x.id === c.id);
          compared += 1;
          // An edge may differ only where it was trimmed to the mark.
          const edge = (a: number, b: number, mk: number, mk2: number) => a === b || a === mk || b === mk2;
          if (!d || d.price !== c.price || d.usd !== c.usd || d.standing !== c.standing || d.startCol !== c.startCol || d.endCol !== c.endCol)
            problems.push(`${tag}: ${c.id} at ${c.price.toFixed(2)} changed`);
          else if (!edge(c.low, d.low, mark, mark * k) || !edge(c.high, d.high, mark, mark * k))
            problems.push(`${tag}: ${c.id} band ${c.low.toFixed(2)}–${c.high.toFixed(2)} became ${d.low.toFixed(2)}–${d.high.toFixed(2)}`);
        }
      }
    }
  }
  check(
    "the same levels give the same clusters when the mark moves 0.05% either way",
    problems.length === 0 && compared > 0,
    problems.length ? problems.slice(0, 4).join("; ") : `${compared} groups compared, all at the same price, size and band`
  );
  // End to end through buildLiquidationHeat, where the mark also scales open
  // interest in USD: a quiet market whose levels are all more than 1% from
  // price keeps every group's quoted price and band to the cent.
  const quiet = path(96, (i) => 100 + Math.sin(i / 7) * 0.2, () => 10);
  const at = (mark: number) =>
    (buildLiquidationHeat(base(quiet, mark))?.clusters ?? [])
      .map((c) => `${c.side}@${c.price.toFixed(4)}[${c.low.toFixed(4)}-${c.high.toFixed(4)}]${c.standing ? "" : "x"}`)
      .sort()
      .join(" ");
  const a0 = at(100);
  check(
    "a rebuilt heat 0.05% away quotes every group at the same price and band",
    a0.length > 0 && at(100.05) === a0 && at(99.95) === a0,
    `${a0.split(" ").length} groups, e.g. ${a0.split(" ")[0]}`
  );
}

// 11. A group price has reached is returned as swept, and a partly-reached
//     group reports only what is left.
{
  // Same path as case 3: volume at 100, up to 105, down to 95 (mark 95).
  const mid = (i: number) => (i < 20 ? 100 : i < 40 ? 100 + (i - 20) * 0.25 : i < 80 ? 105 - (i - 40) * 0.25 : 95);
  const heat = buildLiquidationHeat(base(path(96, mid, (i) => (i === 10 ? 5 : 0)), 95));
  const swept = heat?.clusters.filter((c) => c.side === "long" && !c.standing) ?? [];
  const lastCol = heat ? heat.times.length - 1 : -1;
  check(
    "long levels price fell through come back as swept groups that end before the last column",
    swept.length > 0 && swept.every((c) => c.endCol < lastCol && c.price > 95),
    swept.map((c) => `${c.price.toFixed(2)} cols ${c.startCol}–${c.endCol}`).join(", ") || "none"
  );
  const lv = (price: number, usd: number, standing: boolean, endCol = 47): HeatLevel => ({ side: "long", price, usd, startCol: 3, endCol, standing, row: 1 });
  // One band (95.0–95.5 at mark 100) holding 70 standing and 30 reached.
  const part = clusterHeatLevels([lv(95.2, 70, true), lv(95.3, 30, false, 20)], 100);
  check(
    "a partly-reached group is one standing cluster whose usd is the notional still standing",
    part.length === 1 && part[0].standing && part[0].usd === 70 && part[0].endCol === 47,
    part.map((c) => `${c.id} usd ${c.usd} standing ${c.standing}`).join(", ")
  );
  // Seven separated standing groups: only the cap's largest are kept.
  const many = clusterHeatLevels(
    Array.from({ length: 7 }, (_, i) => lv(98 - i * 2, 10 + i, true)),
    100
  );
  check(
    "more groups than the cap keeps the largest by usd",
    many.length === HEAT_MAX_CLUSTERS_PER_SIDE && Math.min(...many.map((c) => c.usd)) === 12,
    `${many.length} kept, smallest ${Math.min(...many.map((c) => c.usd))}`
  );
  // A noise band between two groups does not glue them (2 < 6% of 100).
  const glue = clusterHeatLevels([lv(98.2, 100, true), lv(97.7, 2, true), lv(97.2, 80, true)], 100);
  const glued = clusterHeatLevels([lv(98.2, 100, true), lv(97.7, 20, true), lv(97.2, 80, true)], 100);
  check(
    "a below-floor band separates two groups; an above-floor one joins them",
    glue.length === 2 && glued.length === 1 && glued[0].usd === 200,
    `below floor: ${glue.length} groups, above floor: ${glued.length} group`
  );
  const offGrid = clusterHeatLevels([{ ...lv(98.2, 100, true), row: null }], 100);
  check("levels outside the picture are not grouped; bad mark gives no groups", offGrid.length === 0 && clusterHeatLevels([lv(98, 1, true)], NaN).length === 0, `${offGrid.length}`);
  // Both sides of a standing cluster are counted from the levels: the own
  // side is its usd, the other side is what stands inside [low, high] (a
  // short level placed in a long cluster's band here, which the model itself
  // never does), and a swept cluster carries neither figure.
  const sided = clusterHeatLevels(
    [lv(95.2, 70, true), { ...lv(95.3, 9, true), side: "short" }, lv(90.2, 40, false, 20)],
    100
  );
  const sLong = sided.find((c) => c.side === "long" && c.standing);
  const sSwept = sided.find((c) => !c.standing);
  check(
    "a standing cluster reports both sides' standing notional in its range; a swept one reports neither",
    sLong?.longUsd === 70 && sLong.shortUsd === 9 && sSwept !== undefined && sSwept.longUsd === undefined && sSwept.shortUsd === undefined,
    `long ${sLong?.longUsd} short ${sLong?.shortUsd} swept ${sSwept?.longUsd}/${sSwept?.shortUsd}`
  );
  const realBars = randomWalk(96, 900, 11);
  const real = buildLiquidationHeat(base(realBars, realBars[95].close));
  check(
    "every standing cluster of a built heat has its own side equal to usd and a counted other side",
    real !== null &&
      real.clusters.filter((c) => c.standing).length > 0 &&
      real.clusters
        .filter((c) => c.standing)
        .every((c) => {
          const s = c as { longUsd?: number; shortUsd?: number };
          return (c.side === "long" ? s.longUsd : s.shortUsd) === c.usd && Number.isFinite(c.side === "long" ? s.shortUsd : s.longUsd);
        }),
    `${real?.clusters.filter((c) => c.standing).length ?? 0} standing`
  );
}

// 12. liquidationRatio.
{
  const r = (longUsd: number, shortUsd: number) => liquidationRatio({ longUsd, shortUsd });
  const show = (x: ReturnType<typeof liquidationRatio>) => (x ? `${x.text} (${x.long}:${x.short}, ${x.larger})` : "null");
  const cases: [string, ReturnType<typeof liquidationRatio>, (x: ReturnType<typeof liquidationRatio>) => boolean][] = [
    ["700M vs 100M", r(700e6, 100e6), (x) => !!x && x.text === "7 : 1" && x.long === 7 && x.short === 1 && x.larger === "long"],
    ["100 vs 140", r(100, 140), (x) => !!x && x.text === "1 : 1.4" && x.long === 1 && x.short === 1.4 && x.larger === "short"],
    ["100 vs 103 (within 5%)", r(100, 103), (x) => !!x && x.text === "1 : 1" && x.larger === "even"],
    ["equal", r(5, 5), (x) => !!x && x.text === "1 : 1" && x.larger === "even"],
    ["105 vs 100 (at the band edge)", r(105, 100), (x) => !!x && x.text === "1.1 : 1" && x.larger === "long"],
    ["9.96 : 1 rounds to a whole 10", r(996, 100), (x) => !!x && x.text === "10 : 1" && x.long === 10],
    ["12.4 : 1 is a whole number", r(1240, 100), (x) => !!x && x.text === "12 : 1"],
    ["1 : 320 is capped", r(1, 320), (x) => !!x && x.text === "1 : 50+" && x.short === 50 && x.larger === "short"],
    ["9000 : 1 is capped", r(9000, 1), (x) => !!x && x.text === "50+ : 1" && x.long === 50],
    ["short side zero", r(10, 0), (x) => !!x && x.text === "all long" && x.short === 0 && x.larger === "long"],
    ["long side zero", r(0, 10), (x) => !!x && x.text === "all short" && x.long === 0 && x.larger === "short"],
    ["both zero", r(0, 0), (x) => x === null],
    ["NaN", r(NaN, 10), (x) => x === null],
    ["Infinity", r(10, Infinity), (x) => x === null],
    ["negative", r(-1, 10), (x) => x === null],
  ];
  for (const [name, got, ok] of cases) check(`liquidationRatio: ${name}`, ok(got), show(got));
}

// 12a. liquidationBiasSentence: the headline's one-sentence wording of the
//      same ratio — the larger side named, the number larger-to-smaller,
//      and the contrarian lean (heavier longs lean short, and the reverse).
{
  const w = (longUsd: number, shortUsd: number) => liquidationBiasSentence({ longUsd, shortUsd });
  const cases: [string, string | null, string | null][] = [
    ["700 vs 100", w(700e6, 100e6), "Long liquidations are 7 to 1, leaning short"],
    ["780 vs 220", w(780e6, 220e6), "Long liquidations are 3.5 to 1, leaning short"],
    ["100 vs 140", w(100, 140), "Short liquidations are 1.4 to 1, leaning long"],
    ["100 vs 103 (within 5%)", w(100, 103), "Long and short liquidations are even"],
    ["equal", w(5, 5), "Long and short liquidations are even"],
    ["short side zero", w(10, 0), "Liquidations are entirely long, leaning short"],
    ["long side zero", w(0, 10), "Liquidations are entirely short, leaning long"],
    ["both zero", w(0, 0), null],
    ["NaN", w(NaN, 10), null],
    ["9000 vs 1 is capped", w(9000, 1), "Long liquidations are 50+ to 1, leaning short"],
    ["1 vs 320 is capped", w(1, 320), "Short liquidations are 50+ to 1, leaning long"],
    ["exactly 50 is not '50+'", w(5000, 100), "Long liquidations are 50 to 1, leaning short"],
    ["10.4 is a whole number", w(1040, 100), "Long liquidations are 10 to 1, leaning short"],
    ["7.04 is within 0.05 of a whole number", w(704, 100), "Long liquidations are 7 to 1, leaning short"],
    ["6.96 is within 0.05 of a whole number", w(696, 100), "Long liquidations are 7 to 1, leaning short"],
    ["105 vs 100 (at the band edge)", w(105, 100), "Long liquidations are 1.1 to 1, leaning short"],
  ];
  for (const [name, got, want] of cases) check(`liquidationBiasSentence: ${name}`, got === want, String(got));
  // Given the card's formatter, the sentence never names a larger side under
  // two figures that print the same, and never speaks under two printed zeros.
  const p = (longUsd: number, shortUsd: number) => liquidationBiasSentence({ longUsd, shortUsd }, formatLiquidationUsd);
  const intensity = (n: number) => formatLiquidationUsd(n).replace("$", "");
  const printedCases: [string, string | null, string | null][] = [
    ["$1.2B vs $1.2B prints even", p(1.24e9, 1.16e9), "Long and short liquidations are even"],
    ["$1.2M vs $1.2M prints even", p(1.16e6, 1.24e6), "Long and short liquidations are even"],
    ["$1.2K vs $1.2K prints even", p(1240, 1160), "Long and short liquidations are even"],
    ["same without a currency sign", liquidationBiasSentence({ longUsd: 1.24e9, shortUsd: 1.16e9 }, intensity), "Long and short liquidations are even"],
    ["$0 vs $0 from sub-dollar totals says nothing", p(0.4, 0.3), null],
    ["$0 vs $0 with one side empty says nothing", p(0.004, 0), null],
    ["$1.3B vs $1.2B still names the side", p(1.26e9, 1.16e9), "Long liquidations are 1.1 to 1, leaning short"],
    ["different figures are untouched", p(18.6e6, 13.7e6), "Long liquidations are 1.4 to 1, leaning short"],
    ["one side empty is untouched", p(1200, 0), "Liquidations are entirely long, leaning short"],
    ["both zero is still null", p(0, 0), null],
    ["NaN is still null", p(NaN, 10), null],
  ];
  for (const [name, got, want] of printedCases) check(`liquidationBiasSentence with the printed figures: ${name}`, got === want, String(got));
  // The sentence is the figure's own numbers: never a second rounding, the
  // named side is liquidationRatio's larger side, and the number is never
  // below 1 (larger-to-smaller).
  const drift: string[] = [];
  for (let i = 1; i <= 400; i += 1) {
    const longUsd = 100 + i * 37.3;
    const shortUsd = 100 + ((i * 7919) % 6000);
    const r = liquidationRatio({ longUsd, shortUsd });
    const words = liquidationBiasSentence({ longUsd, shortUsd });
    const want = !r
      ? null
      : r.larger === "even"
        ? "Long and short liquidations are even"
        : `${r.larger === "long" ? "Long" : "Short"} liquidations are ${Math.max(r.long, r.short)}${r.text.includes("+") ? "+" : ""} to 1, leaning ${r.larger === "long" ? "short" : "long"}`;
    const n = Number(/are ([\d.]+)\+? to 1/.exec(words ?? "")?.[1] ?? "1");
    if (words !== want || n < 1 || /estimat|est\.|in favor|will|should/i.test(words ?? "")) drift.push(`${longUsd}/${shortUsd}: ${words}`);
  }
  check("liquidationBiasSentence: agrees with liquidationRatio over 400 pairs", drift.length === 0, drift.slice(0, 3).join("; ") || "400 pairs");
}

// 12b. The sentence under the ratio never contradicts it: between the "even"
//      band (5%) and the "larger" threshold (1.25) the figure shows a lean,
//      so the sentence names that side instead of "roughly balanced".
{
  const flat = buildLiquidationHeat(base(path(96, () => 60_000, () => 1), 60_000));
  const say = (longUsd: number, shortUsd: number) => {
    if (!flat) return "";
    const ratio = longUsd / shortUsd;
    const big = Math.max(ratio, 1 / ratio);
    return describeLiquidationHeat({
      ...flat,
      longUsd,
      shortUsd,
      ratio: big,
      heavier: big < 1.25 ? "balanced" : longUsd > shortUsd ? "long" : "short",
    });
  };
  const rows: [number, number, string][] = [
    [1150, 1000, "Pool below price is slightly larger, inside the model's margin"],
    [1000, 1150, "Pool above price is slightly larger, inside the model's margin"],
    [1030, 1000, "Liquidation pools are roughly balanced"],
    [1300, 1000, "Larger liquidation pool is below price"],
    [1000, 1300, "Larger liquidation pool is above price"],
  ];
  const wrong = rows.filter(([l, s, want]) => say(l, s) !== want);
  const clash = rows.filter(([l, s]) => {
    const r = liquidationRatio({ longUsd: l, shortUsd: s });
    const balanced = say(l, s).includes("roughly balanced");
    return (r?.larger === "even") !== balanced;
  });
  check(
    "the sentence says 'roughly balanced' exactly when the ratio reads 1 : 1",
    !!flat && wrong.length === 0 && clash.length === 0,
    wrong.length ? `wrong for ${wrong.map(([l, s]) => `${l}/${s}: ${say(l, s)}`).join("; ")}` : `1150 vs 1000 reads "${liquidationRatio({ longUsd: 1150, shortUsd: 1000 })?.text}" · ${say(1150, 1000)}`
  );
}

// 13. The three ranges on one 30-day series give different cluster sets, and
//     the ratio is derived from each range's own totals.
{
  const bars = randomWalk(30 * 96, 900, 99);
  const mark = bars[bars.length - 1].close;
  const sig: string[] = [];
  const texts: string[] = [];
  for (const range of ["24h", "1w", "1m"] as const) {
    const heat = buildLiquidationHeat(base(bars, mark, range));
    sig.push(heat ? heat.clusters.map((c) => `${c.id}@${c.price.toFixed(2)}/${c.usd.toFixed(0)}/${c.standing}`).join("|") : "");
    const ratio = heat ? liquidationRatio(heat) : null;
    const again = heat ? liquidationRatio({ longUsd: heat.longUsd, shortUsd: heat.shortUsd }) : null;
    texts.push(`${range} ${ratio?.text ?? "null"}${ratio?.text === again?.text ? "" : " (not derived from the totals)"}`);
  }
  check(
    "24H, 1W and 1M give three different cluster sets",
    sig.every((x) => x.length > 0) && new Set(sig).size === 3 && !texts.some((t) => t.includes("not derived")),
    texts.join(", ")
  );
  const flat = buildLiquidationHeat(base(path(96, () => 60_000, () => 1), 60_000));
  const banned = /\b(buy|sell|enter|exit|should|consider|will|wait|expect|target|magnet|real liquidations|actual)\b/i;
  const line = flat?.assumptions.find((x) => x.includes("grouped into clusters"));
  check(
    "the assumptions explain the grouping, worded as detection",
    !!line && !!flat && !banned.test(flat.assumptions.join(" ")),
    line ? `${line.slice(0, 72)}…` : "no grouping line"
  );
}

if (failed > 0) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
