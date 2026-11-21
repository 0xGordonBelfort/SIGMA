// Self-check for the analysis levels. Run:
//   npx tsx src/features/max-ai/core/analysisLevels.check.ts
// Prints one line per case and exits non-zero on any failure. Seeded synthetic
// candles only — it must never fetch, and its numbers must never reach the UI.
import type { Bar } from "../types";
import { roundPrice } from "../../perps/hl/rounding";
import {
  computeAnalysisLevels,
  snapAnalysisLevels,
  ANALYSIS_LEVELS_DEFINITION,
  ANALYSIS_LEVELS_SWING_RULE,
  LEVELS_MAX_PRICE_GAP_ATR,
  LEVELS_SNAP_TOLERANCE,
  LEVELS_SWING_LOOKBACK_BARS,
  STOP_BASIS_SNAPPED_SUFFIX,
  TARGET_BASIS,
  TARGET_BASIS_SNAPPED,
  LEVELS_FALLBACK_STOP_ATR,
  LEVELS_MAX_STOP_PCT,
  LEVELS_MIN_BARS,
  LEVELS_MIN_STOP_ATR,
  LEVELS_STOP_BUFFER_ATR,
} from "./analysisLevels";
import { atr, zigzagPivots } from "./patterns";
import { runPreTradeCheck } from "./riskCheck";

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}

const T0 = 1_795_000_000; // unix seconds

/** Deterministic PRNG so every run sees the same candles. */
function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Candles through the given closes, each with a small seeded wick. */
function fromCloses(closes: number[], seed = 1, wick = 0.0012): Bar[] {
  const rnd = mulberry32(seed);
  return closes.map((close, i) => {
    const open = i ? closes[i - 1] : close;
    return {
      time: T0 + i * 900,
      open,
      high: Math.max(open, close) * (1 + wick * (0.5 + rnd())),
      low: Math.min(open, close) * (1 - wick * (0.5 + rnd())),
      close,
      volume: 1 + (i % 7),
    };
  });
}

/** Straight legs between waypoints: [[price, bars], …]. */
function legs(start: number, path: [number, number][]): number[] {
  const out = [start];
  let at = start;
  for (const [to, n] of path) {
    for (let i = 1; i <= n; i++) out.push(at + ((to - at) * i) / n);
    at = to;
  }
  return out;
}

/** A seeded random walk with a mild drift, in percent steps. */
function randomWalk(seed: number, n = 300, drift = 0): Bar[] {
  const rnd = mulberry32(seed);
  const closes = [100];
  for (let i = 1; i < n; i++) closes.push(closes[i - 1] * (1 + drift + (rnd() - 0.5) * 0.008));
  return fromCloses(closes, seed + 1000);
}

const lastAtr = (bars: Bar[]) => atr(bars, 14)[bars.length - 1];
const f = (n: number | undefined | null) => (n == null ? "null" : n.toFixed(4));

// 1. Buy on a clear structure: up, a pullback that leaves a swing low, up again.
const upBars = fromCloses(legs(100, [[110, 30], [106, 15], [111, 30]]));
{
  const last = upBars[upBars.length - 1].close;
  const l = computeAnalysisLevels({ side: "buy", bars: upBars, lastPrice: last });
  const swingLow = Math.min(...upBars.slice(35, 60).map((b) => b.low));
  const want = swingLow - LEVELS_STOP_BUFFER_ATR * lastAtr(upBars);
  check("buy: levels exist on a clear swing structure", l != null, l ? "levels" : "null");
  check("buy: entry is the last price", l?.entry === last, f(l?.entry));
  check(
    "buy: stop is 0.25 ATR below the pullback's swing low",
    l != null && Math.abs(l.stop - want) < 1e-9 && l.stop < swingLow,
    `stop ${f(l?.stop)} vs swing low ${f(swingLow)} − buffer = ${f(want)}`
  );
  check(
    "buy: target is entry + 2 × stop distance",
    l != null && Math.abs(l.target - (l.entry + 2 * (l.entry - l.stop))) < 1e-9,
    f(l?.target)
  );
  check("buy: ratio is 2 within float tolerance", l != null && Math.abs(l.ratio - 2) < 1e-9, String(l?.ratio));
  check("buy: stop below entry, target above", l != null && l.stop < l.entry && l.target > l.entry, `${f(l?.stop)} < ${f(l?.entry)} < ${f(l?.target)}`);
  check("buy: stop basis names the swing, its age and the buffer", !!l && /swing low still standing at 10\d/.test(l.basis.stop) && /candles ago/.test(l.basis.stop) && l.basis.stop.includes("0.25 × ATR(14)"), l?.basis.stop ?? "null");
  check("buy: entry and target basis are the stated sentences", l?.basis.entry === "The last traded price." && l?.basis.target === "Twice the distance to the stop, the minimum the 2:1 check asks for.", `${l?.basis.entry} | ${l?.basis.target}`);
}

// 2. Sell on the mirror: down, a bounce that leaves a swing high, down again.
const downBars = fromCloses(legs(110, [[100, 30], [104, 15], [99, 30]]));
{
  const last = downBars[downBars.length - 1].close;
  const l = computeAnalysisLevels({ side: "sell", bars: downBars, lastPrice: last });
  const swingHigh = Math.max(...downBars.slice(35, 60).map((b) => b.high));
  const want = swingHigh + LEVELS_STOP_BUFFER_ATR * lastAtr(downBars);
  check(
    "sell: stop is 0.25 ATR above the bounce's swing high",
    l != null && Math.abs(l.stop - want) < 1e-9 && l.stop > swingHigh,
    `stop ${f(l?.stop)} vs swing high ${f(swingHigh)} + buffer = ${f(want)}`
  );
  check(
    "sell: target is entry − 2 × stop distance",
    l != null && Math.abs(l.target - (l.entry - 2 * (l.stop - l.entry))) < 1e-9,
    f(l?.target)
  );
  check("sell: ratio is 2 within float tolerance", l != null && Math.abs(l.ratio - 2) < 1e-9, String(l?.ratio));
  check("sell: stop above entry, target below", l != null && l.stop > l.entry && l.target < l.entry, `${f(l?.target)} < ${f(l?.entry)} < ${f(l?.stop)}`);
  check("sell: stop basis names the swing high", !!l && /swing high still standing at 10\d/.test(l.basis.stop), l?.basis.stop ?? "null");
}

// 3. The side is an input only: the same candles give a buy and a sell answer
// that each keep the side they were asked for.
{
  const last = upBars[upBars.length - 1].close;
  const b = computeAnalysisLevels({ side: "buy", bars: upBars, lastPrice: last });
  const s = computeAnalysisLevels({ side: "sell", bars: upBars, lastPrice: last });
  check("side is echoed, never chosen", b?.side === "buy" && (s == null || s.side === "sell"), `buy→${b?.side} sell→${s?.side ?? "null"}`);
}

// 4. ATR fallback: a steady ramp has no pullback, so no swing low to use.
{
  const ramp = fromCloses(legs(100, [[104, 90]]));
  const last = ramp[ramp.length - 1].close;
  const l = computeAnalysisLevels({ side: "buy", bars: ramp, lastPrice: last });
  const want = last - LEVELS_FALLBACK_STOP_ATR * lastAtr(ramp);
  check("fallback: stop is 1.5 ATR below entry when there is no swing", l != null && Math.abs(l.stop - want) < 1e-9, `stop ${f(l?.stop)} vs ${f(want)}`);
  check("fallback: the basis says so", !!l && l.basis.stop.startsWith("No confirmed swing low still standing below the entry") && l.basis.stop.includes("1.5 × ATR(14)"), l?.basis.stop ?? "null");
  check("fallback: still 2:1", l != null && Math.abs(l.ratio - 2) < 1e-9, String(l?.ratio));
  const s = computeAnalysisLevels({ side: "sell", bars: ramp, lastPrice: last });
  check("fallback (sell): stop is 1.5 ATR above entry", s != null && Math.abs(s.stop - (last + LEVELS_FALLBACK_STOP_ATR * lastAtr(ramp))) < 1e-9, f(s?.stop));
}

// 5. Null cases.
{
  const last = upBars[upBars.length - 1].close;
  check("null under 60 candles", computeAnalysisLevels({ side: "buy", bars: upBars.slice(-(LEVELS_MIN_BARS - 1)), lastPrice: last }) === null, `${LEVELS_MIN_BARS - 1} bars`);
  for (const p of [null, NaN, Infinity, 0, -5]) {
    check(`null for lastPrice ${p}`, computeAnalysisLevels({ side: "buy", bars: upBars, lastPrice: p }) === null, "null expected");
  }
  const flat: Bar[] = Array.from({ length: 80 }, (_, i) => ({ time: T0 + i * 900, open: 100, high: 100, low: 100, close: 100, volume: 1 }));
  check("null on a flat series (ATR 0)", computeAnalysisLevels({ side: "buy", bars: flat, lastPrice: 100 }) === null && lastAtr(flat) === 0, `ATR ${lastAtr(flat)}`);
  // Swing low ~12% under the entry: beyond the 8% clamp.
  const wide = fromCloses(legs(100, [[130, 30], [115, 15], [131, 30]]));
  const wl = wide[wide.length - 1].close;
  const swingLow = Math.min(...wide.slice(35, 60).map((b) => b.low));
  check(
    `null when the stop distance is above ${LEVELS_MAX_STOP_PCT}%`,
    computeAnalysisLevels({ side: "buy", bars: wide, lastPrice: wl }) === null && (wl - swingLow) / wl > LEVELS_MAX_STOP_PCT / 100,
    `swing is ${(((wl - swingLow) / wl) * 100).toFixed(1)}% away`
  );
  // Entry sitting a hair above a standing swing low: closer than 0.5 ATR even
  // with the buffer. The candles end near that low, so the price belongs to
  // them and the null can only come from the minimum-distance clamp — shown by
  // the same candles giving levels off the same swing one ATR higher.
  const near = fromCloses(legs(100, [[110, 30], [106, 15], [109, 15], [106.5, 10]]));
  const sl = Math.min(...near.slice(35, 60).map((b) => b.low));
  const nearAtr = lastAtr(near);
  const roomy = computeAnalysisLevels({ side: "buy", bars: near, lastPrice: sl + nearAtr });
  check(
    `null when the stop is closer than ${LEVELS_MIN_STOP_ATR} ATR`,
    computeAnalysisLevels({ side: "buy", bars: near, lastPrice: sl + 0.1 * nearAtr }) === null &&
      roomy != null && Math.abs(roomy.stop - (sl - LEVELS_STOP_BUFFER_ATR * nearAtr)) < 1e-9,
    `distance ${(0.1 + LEVELS_STOP_BUFFER_ATR).toFixed(2)} ATR → null; one ATR above the same swing → stop ${f(roomy?.stop)}`
  );
  const broken = upBars.map((b, i) => (i === 40 ? { ...b, close: NaN } : b));
  check("null on an unusable series (a non-finite price)", computeAnalysisLevels({ side: "buy", bars: broken, lastPrice: last }) === null, "null expected");
}

// 6. A swing that price has since traded through is not used.
{
  // Swing low near 106, then a dip to 105 that undercuts it but is too small
  // to confirm a new pivot of its own… the old low is no longer standing.
  const bars = fromCloses(legs(100, [[110, 30], [106, 15], [109, 12], [105.4, 10], [106.2, 4]]));
  const last = bars[bars.length - 1].close;
  const l = computeAnalysisLevels({ side: "buy", bars, lastPrice: last });
  const oldLow = Math.min(...bars.slice(35, 55).map((b) => b.low));
  check(
    "a traded-through swing low is skipped",
    l == null || !/swing low at 105\.8/.test(l.basis.stop),
    l ? `stop ${f(l.stop)} (old low ${f(oldLow)}) — ${l.basis.stop}` : "null"
  );
}

// 7. Deterministic, and the input is not mutated.
{
  const last = upBars[upBars.length - 1].close;
  const before = JSON.stringify(upBars);
  const a = JSON.stringify(computeAnalysisLevels({ side: "buy", bars: upBars, lastPrice: last }));
  const b = JSON.stringify(computeAnalysisLevels({ side: "buy", bars: upBars, lastPrice: last }));
  check("identical output on repeated calls", a === b && a !== "null", a === b ? "equal" : "differs");
  check("input candles are not mutated", JSON.stringify(upBars) === before, "unchanged");
}

// 8. No repainting from the newest candles: a swing used for the stop is
// already confirmed, so appending candles that do not trade through it leaves
// the swing (and so the swing part of the basis) where it was.
{
  const last = upBars[upBars.length - 1].close;
  const a = computeAnalysisLevels({ side: "buy", bars: upBars, lastPrice: last });
  const more = fromCloses(legs(100, [[110, 30], [106, 15], [111, 30], [111.6, 5]]));
  const b = computeAnalysisLevels({ side: "buy", bars: more, lastPrice: more[more.length - 1].close });
  const swingOf = (s: string | undefined) => s?.match(/at ([\d.,]+),/)?.[1];
  check("the swing does not move as candles are added", !!a && !!b && swingOf(a.basis.stop) === swingOf(b.basis.stop), `${swingOf(a?.basis.stop)} → ${swingOf(b?.basis.stop)}`);
}

// 9. Fed back into the pre-trade check as a limit ticket, the levels pass the
// stop, wrong-side and ratio checks — unrounded and after venue rounding.
{
  let produced = 0;
  let passedRaw = 0;
  let passedSnapped = 0;
  let snapped = 0;
  let wrongSide = 0;
  let ratioOff = 0;
  const keys = ["stop", "wrong", "ratio"];
  const passes = (l: { side: "buy" | "sell"; entry: number; stop: number; target: number }, bars: Bar[]) => {
    const r = runPreTradeCheck(
      { side: l.side, type: "limit", price: l.entry, size: 100, stop: l.stop, target: l.target },
      { bars, events: null, equity: null, book: null }
    );
    return keys.every((k) => r.items.find((i) => i.key === k)?.pass === true);
  };
  for (let seed = 1; seed <= 40; seed++) {
    const bars = randomWalk(seed, 300, ((seed % 5) - 2) * 0.0004);
    const last = bars[bars.length - 1].close;
    for (const side of ["buy", "sell"] as const) {
      const l = computeAnalysisLevels({ side, bars, lastPrice: last });
      if (!l) continue;
      produced += 1;
      const long = side === "buy";
      if (!(long ? l.stop < l.entry && l.target > l.entry : l.stop > l.entry && l.target < l.entry)) wrongSide += 1;
      if (Math.abs(l.ratio - 2) > 1e-9 || l.ratio < 2) ratioOff += 1;
      if (passes(l, bars)) passedRaw += 1;
      for (const szDecimals of [0, 2, 5]) {
        const s = snapAnalysisLevels(l, (p) => roundPrice(p, szDecimals));
        if (!s) continue;
        snapped += 1;
        if (passes(s, bars) && s.ratio >= 2 && s.ratio <= 2 * (1 + LEVELS_SNAP_TOLERANCE)) passedSnapped += 1;
      }
    }
  }
  check("seeded walks: levels were produced for both sides", produced >= 20, `${produced} of 80`);
  check("seeded walks: stop always on the losing side, target on the winning side", wrongSide === 0, `${wrongSide} wrong`);
  check("seeded walks: ratio is 2 (never under) every time", ratioOff === 0, `${ratioOff} off`);
  check("seeded walks: every result passes the stop, wrong and ratio checks", passedRaw === produced, `${passedRaw} of ${produced}`);
  check("seeded walks: venue-rounded levels pass them too, within the snap tolerance", snapped > 0 && passedSnapped === snapped, `${passedSnapped} of ${snapped}`);
}

// 10. Rounding that collapses the stop onto the entry gives null, not a ticket.
{
  const l = { side: "buy" as const, entry: 100.4, stop: 100.1, target: 101, ratio: 2, basis: { entry: "", stop: "", target: "" } };
  check("snap: null when rounding puts the stop on the entry", snapAnalysisLevels(l, Math.round) === null, "null expected");
}

// 12. The last price must belong to the candles: a price from another market
// (or stale candles) gives null, not levels sized by the wrong ATR.
{
  const ramp = fromCloses(legs(100, [[104, 90]]));
  const last = ramp[ramp.length - 1];
  const a = lastAtr(ramp);
  for (const [name, p] of [["3 × the last close", last.close * 3], ["a third of the last close", last.close / 3]] as const) {
    for (const side of ["buy", "sell"] as const) {
      check(`price gap: null for ${side} at ${name}`, computeAnalysisLevels({ side, bars: ramp, lastPrice: p }) === null, `lastPrice ${f(p)} vs close ${f(last.close)}`);
    }
  }
  const inside = last.high + (LEVELS_MAX_PRICE_GAP_ATR - 0.01) * a;
  const outside = last.high + (LEVELS_MAX_PRICE_GAP_ATR + 0.01) * a;
  check(
    `price gap: the line is ${LEVELS_MAX_PRICE_GAP_ATR} ATR beyond the last closed candle`,
    computeAnalysisLevels({ side: "sell", bars: ramp, lastPrice: inside }) !== null && computeAnalysisLevels({ side: "sell", bars: ramp, lastPrice: outside }) === null,
    `${f(inside)} → levels, ${f(outside)} → null`
  );
  const below = last.low - (LEVELS_MAX_PRICE_GAP_ATR + 0.01) * a;
  check("price gap: the same line below the candle", computeAnalysisLevels({ side: "sell", bars: ramp, lastPrice: below }) === null, `${f(below)} → null`);
}

/** A seeded walk at any price scale and volatility. */
function scaledWalk(seed: number, p0: number, vol: number, n = 300): Bar[] {
  const rnd = mulberry32(seed);
  const closes = [p0];
  for (let i = 1; i < n; i++) closes.push(closes[i - 1] * (1 + (rnd() - 0.5) * 2 * vol));
  return fromCloses(closes, seed + 5000, vol * 0.3);
}

// 13. The stop's sentence is the rule that was applied. The stated rule is
// worked out here a second, independent way (a plain scan, no shared code):
// the most recent confirmed swing of the right kind that is on the losing
// side of the entry, inside the lookback, not the window's first swing, and
// not traded through since. The fallback sentence may appear only when no
// such swing exists, and a swing sentence must name exactly that swing.
{
  let fallbacks = 0;
  let fallbackWithSwing = 0;
  let swings = 0;
  let wrongSwing = 0;
  let unstatedFilter = 0; // fallback while a swing passes every filter EXCEPT the two extra ones
  for (const p0 of [0.00012, 0.0137, 1.7, 100, 3200, 97_000]) {
    for (const vol of [0.002, 0.01, 0.03]) {
      for (let seed = 1; seed <= 40; seed++) {
        const bars = scaledWalk(seed, p0, vol);
        const n = bars.length;
        const last = bars[n - 1].close;
        const pivots = zigzagPivots(bars, atr(bars, 14));
        for (const side of ["buy", "sell"] as const) {
          const l = computeAnalysisLevels({ side, bars, lastPrice: last });
          if (!l) continue;
          const long = side === "buy";
          const plain = pivots.filter((p) => p.type === (long ? "L" : "H") && n - 1 - p.i <= LEVELS_SWING_LOOKBACK_BARS && (long ? p.price < last : p.price > last));
          const stated = plain.filter((p) => {
            if (p === pivots[0]) return false;
            const after = bars.slice(p.i + 1);
            return long ? after.every((b) => b.low >= p.price) : after.every((b) => b.high <= p.price);
          });
          const want = stated.length ? stated[stated.length - 1] : null;
          if (l.basis.stop.startsWith("No confirmed swing")) {
            fallbacks += 1;
            if (want) fallbackWithSwing += 1;
            if (plain.length && !l.basis.stop.includes("still standing")) unstatedFilter += 1;
          } else {
            swings += 1;
            const buffer = LEVELS_STOP_BUFFER_ATR * lastAtr(bars);
            const ok = want != null && Math.abs(l.stop - (want.price + (long ? -buffer : buffer))) <= 1e-9 * want.price && l.basis.stop.includes(`${n - 1 - want.i} candle`) && l.basis.stop.includes("still standing");
            if (!ok) wrongSwing += 1;
          }
        }
      }
    }
  }
  check("stated rule: both paths were exercised across six price scales", fallbacks > 50 && swings > 50, `${swings} swing-based, ${fallbacks} fallback`);
  check("stated rule: the fallback sentence never appears while a swing meeting the stated rule exists", fallbackWithSwing === 0, `${fallbackWithSwing} of ${fallbacks}`);
  check("stated rule: a swing sentence always names the most recent swing meeting the stated rule", wrongSwing === 0, `${wrongSwing} of ${swings}`);
  check("stated rule: where a confirmed swing was skipped, the sentence says 'still standing'", unstatedFilter === 0, `${unstatedFilter} unstated`);
}

// 14. Venue rounding on coarse-tick markets (low prices, where one tick is a
// large share of the stop distance). Whatever snap returns must still be the
// levels the sentences describe; the rest must be null.
{
  let produced = 0;
  let kept = 0;
  let nulls = 0;
  let bad = 0;
  let staleBasis = 0;
  let maxRatio = 0;
  const cases: [number, number][] = [[0.00012, 0], [0.0137, 2], [1.7, 1], [100, 2], [97_000, 5]];
  for (const [p0, szDecimals] of cases) {
    const round = (p: number) => roundPrice(p, szDecimals);
    for (const vol of [0.002, 0.01]) {
      for (let seed = 1; seed <= 40; seed++) {
        const bars = scaledWalk(seed, p0, vol);
        const last = round(bars[bars.length - 1].close);
        for (const side of ["buy", "sell"] as const) {
          const l = computeAnalysisLevels({ side, bars, lastPrice: last });
          if (!l) continue;
          produced += 1;
          const s = snapAnalysisLevels(l, round);
          if (!s) { nulls += 1; continue; }
          kept += 1;
          maxRatio = Math.max(maxRatio, s.ratio);
          const sign = side === "buy" ? 1 : -1;
          const rawRisk = (l.entry - l.stop) * sign;
          const risk = (s.entry - s.stop) * sign;
          const r = runPreTradeCheck(
            { side, type: "limit", price: s.entry, size: 100, stop: s.stop, target: s.target },
            { bars, events: null, equity: null, book: null }
          );
          const ok =
            [s.entry, s.stop, s.target].every((p) => round(p) === p) &&
            (l.stop - s.stop) * sign >= 0 && // never pulled back toward the swing
            Math.abs(risk - rawRisk) <= LEVELS_SNAP_TOLERANCE * rawRisk &&
            s.ratio >= 2 && s.ratio <= 2 * (1 + LEVELS_SNAP_TOLERANCE) &&
            ["stop", "wrong", "ratio"].every((k) => r.items.find((i) => i.key === k)?.pass === true);
          if (!ok) bad += 1;
          const targetSays = s.target === l.target ? TARGET_BASIS : TARGET_BASIS_SNAPPED;
          const stopSays = s.stop === l.stop ? l.basis.stop : l.basis.stop + STOP_BASIS_SNAPPED_SUFFIX;
          if (s.basis.target !== targetSays || s.basis.stop !== stopSays) staleBasis += 1;
        }
      }
    }
  }
  check("snap: exercised on low-priced and ordinary markets, with both outcomes", kept > 50 && nulls > 0, `${produced} levels → ${kept} kept, ${nulls} null`);
  check(`snap: kept levels are venue prices, stop never moved toward the entry, 2:1 to ${2 * (1 + LEVELS_SNAP_TOLERANCE)}:1, and pass the check`, bad === 0, `${bad} bad, highest ratio ${maxRatio.toFixed(4)}`);
  check("snap: a moved stop or target carries the rounded-price sentence", staleBasis === 0, `${staleBasis} stale`);
  // The reviewer's case: entry 0.00012 with a one-tick stop used to come back
  // at 2.5:1 under the "twice the distance" sentence.
  const coarse = { side: "buy" as const, entry: 0.00012, stop: 0.0001184, target: 0.0001232, ratio: 2, basis: { entry: "", stop: "", target: TARGET_BASIS } };
  check("snap: null when one tick is a large share of the stop distance", snapAnalysisLevels(coarse, (p) => roundPrice(p, 0)) === null, "null expected");
}

// 15. The definition is two plain sentences and says both things.
{
  const sentences = ANALYSIS_LEVELS_DEFINITION.split(/(?<=\.)\s+/).length;
  check("definition is two sentences naming analysis, not advice", sentences === 2 && ANALYSIS_LEVELS_DEFINITION.includes("analysis, not advice"), `${sentences} sentences`);
  check("the swing rule states both filters (traded through, first swing)", /still standing/.test(ANALYSIS_LEVELS_SWING_RULE) && /traded through/.test(ANALYSIS_LEVELS_SWING_RULE) && /first swing/.test(ANALYSIS_LEVELS_SWING_RULE), ANALYSIS_LEVELS_SWING_RULE);
}

console.log(failed === 0 ? "\nAll analysis-levels checks passed." : `\n${failed} analysis-levels check(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
