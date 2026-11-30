// Self-check for the Confidence score (founder's master pass, 2026-11-28):
// the timeframe weights, the score's formula, the RSI divergence bonus, the
// V-shaped Fear and Greed pull and the trend / support-and-resistance rules
// it is read through, the liquidation cascade and its hunt, volume spikes and
// traps, liquidity sweep order blocks, the Fibonacci entry zones, swing
// structure and the higher-timeframe levels. Run:
//   npx tsx src/features/max-ai/confidence/confidence.check.ts
// Prints one line per case and exits non-zero on any failure. Everything here
// is SYNTHETIC (constructed candles, maps and reads) and must never reach the
// UI. It runs offline and imports only pure modules.
import type { Bar } from "../types";
import type { FearGreed, LiquidationMap } from "../core/analysisTypes";
import { CONFIDENCE_DEFINITION, READ_DEFINITION, confidenceFor, readMarket, type MarketRead, type ReadFactor } from "../core/marketRead";
import { findDivergence, divergenceBonus } from "./divergence";
import { fearGreedPull, readFearGreed } from "./fearGreed";
import { readFib } from "./fib";
import { readLevels } from "./levels";
import { readLiquidations } from "./liquidation";
import { findLsobs, lsobAt } from "./lsob";
import { buildOverlays } from "./overlays";
import { KIND_TYPE, OVERLAY_TYPES, isOverlayOn, visibleOverlays } from "./overlayTypes";
import {
  BOARD_AFTER_CLOSE_MS,
  BOARD_KEEP_MS,
  BOARD_PENDING_RETRY_MS,
  BOARD_POLL_MS,
  BOARD_REREAD_HOLD_MS,
  BOARD_RETRY_MS,
  BOARD_SCORE_KEEP_MS,
  NEW_BOARD_LOOP,
  boardStep,
  boardStrength,
  boardView,
  estimateSkew,
  nextBoardChange,
  openPart,
  type BoardLoop,
  type HeldBoard,
} from "./board";
import { microscopeRead } from "./read";
import {
  CONFIDENCE_TFS,
  DIVERGENCE_BONUS,
  FLEX_KEYS,
  HIGHER_TF,
  TF_HORIZON,
  TF_LABEL,
  TF_LIQUIDITY,
  TF_MS,
  TF_WEIGHTS,
  type ConfidenceTf,
} from "./timeframes";
import { readEmas, readStructure, readTrend } from "./trend";
import type { ConfidenceOverlay, LevelsRead, PredictionBoard } from "./types";
import { readVolume } from "./volume";

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}

const T0 = 1_790_000_000;
/** Candles from closes: each opens at the previous close; `wick` beyond the
 *  body each side; `vol` per candle (a number for all). */
function barsFrom(closes: number[], opts: { wick?: number; vol?: number | number[]; step?: number } = {}): Bar[] {
  const wick = opts.wick ?? 0.2;
  const step = opts.step ?? 3600;
  return closes.map((close, i) => {
    const open = i === 0 ? close : closes[i - 1];
    const volume = Array.isArray(opts.vol) ? opts.vol[i] : (opts.vol ?? 100);
    return { time: T0 + i * step, open, close, high: Math.max(open, close) + wick, low: Math.min(open, close) - wick, volume };
  });
}
/** A sawtooth: `cycles` × (up `upLen` bars of +upStep, down `downLen` bars of −downStep). */
function saw(start: number, cycles: number, upLen: number, upStep: number, downLen: number, downStep: number, tail = 0): number[] {
  const out: number[] = [];
  let p = start;
  for (let c = 0; c < cycles; c++) {
    for (let i = 0; i < upLen; i++) out.push((p += upStep));
    for (let i = 0; i < downLen; i++) out.push((p -= downStep));
  }
  for (let i = 0; i < tail; i++) out.push((p += upStep));
  return out;
}
const fg = (value: number, label = "x"): FearGreed => ({ value, label, previous: null, asOf: 0, source: "Alternative.me" });
const BANNED = /\b(buy|sell|should|will|wait|expect)\b/i;

// ── 1. The timeframes and their weights ─────────────────────────────────────
{
  const all = CONFIDENCE_TFS.map((tf) => {
    const w = TF_WEIGHTS[tf];
    const flex = FLEX_KEYS.reduce((s, k) => s + w[k], 0);
    return { tf, trend: w.structure + w.ema, flex, w };
  });
  check(
    "weights: trend + the 21/50 EMAs are exactly 50 on every timeframe",
    all.every((x) => x.trend === 50),
    all.map((x) => `${x.tf} ${x.trend}`).join(", ")
  );
  check("weights: the five flexible signals sum to 50 on every timeframe", all.every((x) => x.flex === 50), all.map((x) => `${x.tf} ${x.flex}`).join(", "));
  check("weights: every weight is positive", all.every((x) => Object.values(x.w).every((v) => v > 0)), "");
  const flexTop = (tf: ConfidenceTf) => [...FLEX_KEYS].sort((a, b) => TF_WEIGHTS[tf][b] - TF_WEIGHTS[tf][a]);
  check("weights: 5M leans on liquidation clusters and volume (momentum)", flexTop("5m").slice(0, 2).sort().join() === "liquidation,volume", flexTop("5m").join(","));
  check(
    "weights: 1D and 1W lean on trend and prediction markets",
    (["1d", "1w"] as const).every((tf) => TF_WEIGHTS[tf].structure > TF_WEIGHTS[tf].ema && flexTop(tf)[0] === "predictions"),
    `1d top ${flexTop("1d")[0]}, 1w top ${flexTop("1w")[0]}`
  );
  check("labels: the five timeframes, in order, as the founder wrote them (15M and 4H dropped)", CONFIDENCE_TFS.map((t) => TF_LABEL[t]).join(" ") === "5M 1H 1D 1W 1M", CONFIDENCE_TFS.map((t) => TF_LABEL[t]).join(" "));
  const HTF_MS: Record<string, number> = { "1h": 3_600_000, "4h": 4 * 3_600_000, "1d": 86_400_000, "1w": 7 * 86_400_000, "1M": 30 * 86_400_000 };
  check("higher timeframe: never shorter than the timeframe", CONFIDENCE_TFS.every((t) => HTF_MS[HIGHER_TF[t]] >= TF_MS[t]), CONFIDENCE_TFS.map((t) => `${t}→${HIGHER_TF[t]}`).join(" "));
  check(
    "horizon: ideal under max, and both grow with the timeframe",
    CONFIDENCE_TFS.every((t, i) => TF_HORIZON[t].idealMs < TF_HORIZON[t].maxMs && (i === 0 || TF_HORIZON[t].maxMs > TF_HORIZON[CONFIDENCE_TFS[i - 1]].maxMs)),
    CONFIDENCE_TFS.map((t) => `${t} ${TF_HORIZON[t].maxMs / 60_000}m`).join(", ")
  );
  check("horizon: a 5-minute trade only reaches markets resolving within the hour", TF_HORIZON["5m"].maxMs === 3_600_000, `${TF_HORIZON["5m"].maxMs}`);
  check("liquidity: $20M meaningful on the daily, $100M on the weekly", TF_LIQUIDITY["1d"].minUsd === 20_000_000 && TF_LIQUIDITY["1w"].minUsd === 100_000_000, `${TF_LIQUIDITY["1d"].minUsd} / ${TF_LIQUIDITY["1w"].minUsd}`);
  check(
    "liquidity: thresholds grow with the timeframe",
    CONFIDENCE_TFS.every((t, i) => i === 0 || TF_LIQUIDITY[t].minUsd > TF_LIQUIDITY[CONFIDENCE_TFS[i - 1]].minUsd),
    CONFIDENCE_TFS.map((t) => `${t} ${TF_LIQUIDITY[t].minUsd / 1e6}M`).join(", ")
  );
}

// ── 2. The score's formula ──────────────────────────────────────────────────
{
  const keys: ReadFactor["key"][] = ["trend", "liquidation", "feargreed", "pattern", "predictions", "volume"];
  const readOf = (s: Partial<Record<ReadFactor["key"], number | null>>, tf: ConfidenceTf = "1h", divergence: MarketRead["divergence"] = null): MarketRead => {
    const w = TF_WEIGHTS[tf];
    const weight = (k: ReadFactor["key"]) => (k === "trend" ? 50 : w[k as Exclude<ReadFactor["key"], "trend">]);
    return {
      timeframe: tf,
      factors: keys.map((key) => ({ key, label: key, weight: weight(key), strength: s[key] ?? null, lean: null, detail: "synthetic" })),
      divergence,
    } as unknown as MarketRead;
  };
  const all = (v: number | null) => Object.fromEntries(keys.map((k) => [k, v]));
  const up = readOf(all(1));
  check("score: every signal fully with the side is 100", confidenceFor(up, "buy").score === 100, `${confidenceFor(up, "buy").score}`);
  check("score: every signal fully against the side is 0", confidenceFor(up, "sell").score === 0, `${confidenceFor(up, "sell").score}`);
  check("score: an all-neutral read is 50", confidenceFor(readOf(all(0)), "buy").score === 50, `${confidenceFor(readOf(all(0)), "buy").score}`);
  check("score: no trend data is no score (trend is half of it and is never left out)", confidenceFor(readOf({ ...all(1), trend: null }), "buy").score === null, `${confidenceFor(readOf({ ...all(1), trend: null }), "buy").score}`);
  const trendOnly = confidenceFor(readOf({ trend: 1 }), "buy");
  check("score: trend alone fully with the side, nothing else read, is 75 (the other half neutral, not re-weighted onto trend)", trendOnly.score === 75, `${trendOnly.score}`);
  const oneFlex = confidenceFor(readOf({ trend: 1, liquidation: -1 }), "buy");
  check("score: a missing flexible signal's weight goes to the ones that have data, inside their half (trend +1, the one read flexible signal −1 → 50)", oneFlex.score === 50, `${oneFlex.score}`);
  const half = confidenceFor(readOf({ trend: 0.5, liquidation: 0.5, feargreed: 0.5, pattern: 0.5, predictions: 0.5, volume: 0.5 }), "buy");
  check("score: every signal at half strength is 75", half.score === 75, `${half.score}`);
  const div = { kind: "bullish" as const, from: { time: 0, price: 1, rsi: 30 }, to: { time: 1, price: 0.9, rsi: 35 }, detail: "x" };
  const withDiv = readOf(all(0), "1h", div);
  check("divergence: bullish adds the flat bonus to a long", confidenceFor(withDiv, "buy").score === 50 + DIVERGENCE_BONUS && confidenceFor(withDiv, "buy").bonus === DIVERGENCE_BONUS, `${confidenceFor(withDiv, "buy").score}`);
  check("divergence: against the trade it adds nothing (never a deduction)", confidenceFor(withDiv, "sell").score === 50 && confidenceFor(withDiv, "sell").bonus === 0, `${confidenceFor(withDiv, "sell").score}`);
  check("divergence: the score never passes 100", confidenceFor(readOf(all(1), "1h", div), "buy").score === 100, `${confidenceFor(readOf(all(1), "1h", div), "buy").score}`);
  check("divergence: bonus helper", divergenceBonus(div, "buy", 6) === 6 && divergenceBonus(div, "sell", 6) === 0 && divergenceBonus(null, "buy", 6) === 0, "");
  // At a raw 98 the cap absorbs 4 of the 6: the reported bonus is what was added.
  const nearTop = confidenceFor(readOf({ trend: 1, liquidation: 0.92, feargreed: 0.92, pattern: 0.92, predictions: 0.92, volume: 0.92 }, "1h", div), "buy");
  check("divergence: the bonus reported is the points actually added under the 100 cap", nearTop.score === 100 && nearTop.bonus === 2, `${nearTop.score} +${nearTop.bonus}`);
  // The timeframe moves the score by moving the weights.
  const mixed = { trend: 0, liquidation: 1, feargreed: 0, pattern: -1, predictions: -1, volume: 1 };
  const s5 = confidenceFor(readOf(mixed, "5m"), "buy").score!;
  const s1d = confidenceFor(readOf(mixed, "1d"), "buy").score!;
  check("timeframe: the same signals score higher on 5M (liquidation + volume heavy) than on 1D (patterns and prediction markets heavy)", s5 > s1d, `5m ${s5} vs 1d ${s1d}`);
  check(
    "definition: names the Confidence score for what it is and is not",
    CONFIDENCE_DEFINITION.includes("selected timeframe") && CONFIDENCE_DEFINITION.includes("Not a win probability") && READ_DEFINITION.includes("half the read"),
    CONFIDENCE_DEFINITION
  );
}

// ── 3. Fear and Greed: the V, and never alone ───────────────────────────────
{
  const p = (v: number) => fearGreedPull(v)!;
  check("V: 50 contributes nothing", p(50) === 0, `${p(50)}`);
  check("V: fear pulls bullish, greed bearish", p(40) > 0 && p(55) < 0, `${p(40).toFixed(3)} / ${p(55).toFixed(3)}`);
  check("V: full pull at the ends", Math.abs(p(0) - 1) < 1e-9 && Math.abs(p(100) + 1) < 1e-9, `${p(0)} / ${p(100)}`);
  const slope = (a: number, b: number) => Math.abs(p(b) - p(a)) / Math.abs(b - a);
  check("V: below 25 the bullish pull ramps steeply (steeper than 25–50)", slope(0, 25) > 2 * slope(25, 50), `${slope(0, 25).toFixed(4)} vs ${slope(25, 50).toFixed(4)}`);
  check("V: above 60 the bearish pull ramps steeply (steeper than 50–60)", slope(60, 100) > 1.5 * slope(50, 60), `${slope(60, 100).toFixed(4)} vs ${slope(50, 60).toFixed(4)}`);
  let mono = true;
  for (let v = 1; v <= 100; v++) if (p(v) > p(v - 1)) mono = false;
  check("V: the pull falls monotonically from fear to greed", mono, "");
  check("V: out of range is null", fearGreedPull(-1) === null && fearGreedPull(101) === null && fearGreedPull(Number.NaN) === null, "");
  const lv = (location: LevelsRead["location"]): LevelsRead => ({
    tf: "4h",
    support: { price: 90, kind: "support", touches: 3, lastTime: 0 },
    resistance: { price: 110, kind: "resistance", touches: 2, lastTime: 0 },
    location,
    band: 1,
  });
  const s = (v: number, dir: "up" | "down" | "flat", loc: LevelsRead["location"] | null) => readFearGreed(fg(v), { direction: dir }, loc ? lv(loc) : null).strength!;
  check("context: extreme fear at major support in a downtrend is a bounce candidate (bullish)", s(10, "down", "support") > 0.5, `${s(10, "down", "support").toFixed(3)}`);
  check("context: extreme greed at major resistance in an uptrend is a pullback candidate (bearish)", s(90, "up", "resistance") < -0.5, `${s(90, "up", "resistance").toFixed(3)}`);
  check("context: the same fear at resistance in a downtrend reads the other way (bearish)", s(10, "down", "resistance") < 0, `${s(10, "down", "resistance").toFixed(3)}`);
  check("context: the same greed at support in an uptrend reads the other way (bullish)", s(90, "up", "support") > 0, `${s(90, "up", "support").toFixed(3)}`);
  check("context: fear between the levels in an uptrend leans up at half weight", Math.abs(s(10, "up", "mid") - p(10) / 2) < 1e-9, `${s(10, "up", "mid").toFixed(3)}`);
  check("context: fear between the levels in a downtrend is not scored alone (0)", s(10, "down", "mid") === 0, `${s(10, "down", "mid")}`);
  check("context: greed between the levels in a downtrend leans down at half weight", Math.abs(s(90, "down", "mid") - p(90) / 2) < 1e-9, `${s(90, "down", "mid").toFixed(3)}`);
  check("context: greed between the levels in an uptrend is not scored alone (0)", s(90, "up", "mid") === 0, `${s(90, "up", "mid")}`);
  check("context: no levels read counts as between them", s(10, "down", null) === 0, `${s(10, "down", null)}`);
  check("context: neutral 50 is 0 everywhere", s(50, "down", "support") === 0 && s(50, "up", "resistance") === 0, "");
  check("context: no reading is no data", readFearGreed(null, { direction: "up" }, null).strength === null, "");
}

// ── 4. Liquidations: the crowded side gets hunted ───────────────────────────
{
  const map = (clusters: [number, "long" | "short", number][]): LiquidationMap => ({
    estimated: true,
    markPx: 100,
    openInterestUsd: 1e9,
    windowPct: 10,
    clusters: clusters.map(([price, side, usd]) => ({ price, side, usd })).sort((a, b) => a.price - b.price),
    longUsd: 0,
    shortUsd: 0,
    heavier: "balanced",
    ratio: null,
    largest: { long: null, short: null },
    assumptions: [],
  });
  const crowdedLongs = map([
    [95, "long", 10e6],
    [92, "long", 20e6],
    [105, "short", 5e6],
    [108, "short", 5e6],
  ]);
  const levels: LevelsRead = {
    tf: "1w",
    support: { price: 94, kind: "support", touches: 2, lastTime: 0 },
    resistance: { price: 104, kind: "resistance", touches: 2, lastTime: 0 },
    location: "mid",
    band: 1,
  };
  const m = readLiquidations(crowdedLongs, "1d", levels);
  check("cascade: longs 3 to 1 over $20M on the daily lean short, at full strength", m.crowded === "long" && m.strength === -1, `${m.crowded} ${m.strength} — ${m.detail}`);
  check("path: the hunt target is the largest long pool past support", m.hunt?.price === 92 && m.hunt.beyond?.kind === "support", `${m.hunt?.price} beyond ${m.hunt?.beyond?.kind}`);
  const early = readLiquidations(crowdedLongs, "1d", levels, { side: "buy", price: 100 });
  check("entry: a long above the hunt is early and takes the hunt's side (bearish)", early.strength === -1 && !early.entryInHunt && /early/.test(early.detail), `${early.strength} — ${early.detail}`);
  const hunt = readLiquidations(crowdedLongs, "1d", levels, { side: "buy", price: 92.1 });
  check("entry: entry is the hunt into it — a long placed at the pool takes the reversal (bullish)", hunt.strength === 1 && hunt.entryInHunt, `${hunt.strength}`);
  const short = readLiquidations(crowdedLongs, "1d", levels, { side: "sell", price: 100 });
  check("entry: a short short of the hunt is with the hunt (bearish strength)", short.strength === -1, `${short.strength}`);
  const weekly = readLiquidations(crowdedLongs, "1w", levels);
  check("thresholds: the same $30M is not meaningful on the weekly ($100M)", weekly.strength === 0 && /not meaningful/.test(weekly.detail), `${weekly.strength} — ${weekly.detail}`);
  const even = readLiquidations(map([[94, "long", 25e6], [106, "short", 21e6]]), "1d", levels);
  check("cascade: close to even is no crowded side (0)", even.strength === 0 && even.crowded === null, `${even.strength}`);
  const shortsCrowded = readLiquidations(map([[94, "long", 10e6], [106, "short", 15e6], [109, "short", 15e6]]), "1d", levels);
  check("cascade: shorts crowded lean long", shortsCrowded.crowded === "short" && shortsCrowded.strength! > 0, `${shortsCrowded.strength}`);
  const reach = readLiquidations(map([[99, "long", 30e6], [97, "long", 30e6], [101, "short", 1e6]]), "5m", null);
  check("reach: on 5M only pools within 1.5% count (the 97 pool is out of reach)", reach.longUsd === 30e6, `${reach.longUsd}`);
  check("no map: no data", readLiquidations(null, "1h", null).strength === null, "");
  check("wording: never an instruction", !BANNED.test(m.detail + early.detail + hunt.detail), "");
  const shortAtPool = readLiquidations(crowdedLongs, "1d", levels, { side: "sell", price: 92.1 });
  check(
    "entry: a short at the long pool enters at the end of the hunt, against the reversal (scored against it, and worded so)",
    shortAtPool.strength === 1 && shortAtPool.entryInHunt && /against the side the cascade logic reads for the reversal/.test(shortAtPool.detail) && !/takes the reversal/.test(shortAtPool.detail),
    shortAtPool.detail
  );
  check("entry: a long at the long pool is on the reversal's side in the cascade logic", /This long's entry is at the hunt, on the side the cascade logic reads for the reversal/.test(hunt.detail), hunt.detail);
  check("wording: the hunt target is named as a pool, never forecast", /Hunt target: the largest long pool/.test(m.detail) && !/likely|before a reversal|will/i.test(m.detail), m.detail);
  // Past a level the hunt target is the largest pool PAST it; a bigger pool
  // can sit short of the level, so the words say "past the level".
  const shortOfLevel = readLiquidations(
    map([
      [99, "long", 30e6],
      [97, "long", 10e6],
      [102, "short", 5e6],
      [104, "short", 5e6],
    ]),
    "1h",
    { ...levels, tf: "4h", support: { price: 98.1, kind: "support", touches: 2, lastTime: 0 } }
  );
  check(
    "wording: with a bigger pool short of the level, the target is called the largest pool PAST the level",
    shortOfLevel.hunt?.price === 97 && /the largest long pool past the 4H support at 98\.10, \$10\.0M near 97\.00/.test(shortOfLevel.detail),
    shortOfLevel.detail
  );
}

// ── 5. Swing structure and the EMAs ────────────────────────────────────────
{
  const upBars = barsFrom(saw(100, 8, 10, 1, 5, 1, 3));
  const st = readStructure(upBars);
  check("structure: higher highs and higher lows is an uptrend", st.state === "up" && st.strength! > 0, `${st.state} ${st.strength} — ${st.detail}`);
  const downBars = barsFrom(saw(200, 8, 5, 1, 10, 1));
  const sd = readStructure(downBars);
  check("structure: lower highs and lower lows is a downtrend", sd.state === "down" && sd.strength! < 0, `${sd.state} ${sd.strength}`);
  const broke = barsFrom([...saw(100, 8, 10, 1, 5, 1, 3), ...Array.from({ length: 12 }, (_, i) => 138 - i * 1.6)]);
  const sb = readStructure(broke);
  check("structure: a close below the last higher low ends the uptrend (turning)", sb.state === "turning-down" && sb.strength! < 0, `${sb.state} — ${sb.detail}`);
  const em = readEmas(barsFrom(Array.from({ length: 80 }, (_, i) => 100 + i)));
  check("EMAs: stacked up with price above both is +1", em.strength === 1, `${em.strength} — ${em.detail}`);
  const short = readEmas(barsFrom(Array.from({ length: 30 }, (_, i) => 100 + i)));
  check("EMAs: under 50 candles the 21 is read alone at half strength", short.strength === 0.5 && short.e50 === null, `${short.strength}`);
  const tr = readTrend(upBars, "1h");
  check("trend: combined by the timeframe's split", tr.direction === "up" && tr.strength! > 0.25, `${tr.direction} ${tr.strength?.toFixed(2)}`);
}

// ── 6. RSI divergence ───────────────────────────────────────────────────────
{
  const closes: number[] = [];
  for (let i = 0; i < 30; i++) closes.push(100 + Math.sin(i) * 0.3);
  let p = 100;
  for (let i = 0; i < 10; i++) closes.push((p -= 1.5)); // sharp drop to the first low
  for (let i = 0; i < 8; i++) closes.push((p += 1)); // bounce
  for (let i = 0; i < 13; i++) closes.push((p -= 0.66)); // slow grind to a lower low
  for (let i = 0; i < 4; i++) closes.push((p += 0.5)); // turn up (confirms the pivot)
  const bull = findDivergence(barsFrom(closes, { wick: 0.1 }));
  check("divergence: price lower low + RSI higher low is bullish", bull?.kind === "bullish" && bull.to.price < bull.from.price && bull.to.rsi > bull.from.rsi, bull ? bull.detail : "none");
  const bear = findDivergence(barsFrom(closes.map((c) => 200 - c), { wick: 0.1 }));
  check("divergence: price higher high + RSI lower high is bearish", bear?.kind === "bearish", bear ? bear.detail : "none");
  check("divergence: a straight trend has none", findDivergence(barsFrom(Array.from({ length: 90 }, (_, i) => 100 + i * 0.5))) === null, "");
  const failedLow = [...closes, 80, 79, 78];
  check("divergence: a close under the second low cancels it", findDivergence(barsFrom(failedLow, { wick: 0.1 }))?.kind !== "bullish", "");
}

// ── 7. Volume ───────────────────────────────────────────────────────────────
{
  const rising = Array.from({ length: 60 }, (_, i) => 100 + i * 0.3);
  const spike = readVolume(barsFrom(rising, { vol: rising.map((_, i) => (i === 59 ? 400 : 100)) }));
  check("volume: a spike after a rise warns of a shift down", spike.event === "spike" && spike.strength === -0.7 && !!spike.warning, `${spike.event} ${spike.strength} — ${spike.warning}`);
  const fallThenSpike = Array.from({ length: 60 }, (_, i) => 120 - i * 0.3);
  const capit = readVolume(barsFrom(fallThenSpike, { vol: fallThenSpike.map((_, i) => (i === 59 ? 400 : 100)) }));
  check("volume: a spike after a fall warns of a shift up", capit.event === "spike" && capit.strength === 0.7, `${capit.strength}`);
  const bounce = [...Array.from({ length: 40 }, () => 100), ...Array.from({ length: 18 }, (_, i) => 99 - i * 0.5), ...Array.from({ length: 6 }, (_, i) => 90.5 + (i + 1) * 0.5)];
  const bVol = bounce.map((_, i) => (i >= bounce.length - 6 ? 60 : 100));
  const bt = readVolume(barsFrom(bounce, { vol: bVol }));
  check("volume: a bounce on fading volume is a possible trap", bt.event === "bounce-trap" && bt.strength === -0.6 && /trap/.test(bt.warning ?? ""), `${bt.event} ${bt.strength} — ${bt.warning}`);
  const breakdown = [...Array.from({ length: 40 }, () => 100), ...Array.from({ length: 18 }, (_, i) => 100 + i * 0.5), ...Array.from({ length: 6 }, (_, i) => 108.5 - (i + 1) * 0.5)];
  const bd = readVolume(barsFrom(breakdown, { vol: bVol }));
  check("volume: a breakdown on shrinking volume is a possible breakdown trap", bd.event === "breakdown-trap" && bd.strength === 0.6, `${bd.event} ${bd.strength}`);
  const confirm = readVolume(barsFrom(bounce, { vol: bounce.map((_, i) => (i >= bounce.length - 6 ? 140 : 100)) }));
  check("volume: price and volume rising together confirm the move", confirm.event === "confirm-up" && confirm.strength === 0.4, `${confirm.event} ${confirm.strength}`);
  check("volume: regime high when the last candles run well above the average", readVolume(barsFrom(rising, { vol: rising.map((_, i) => (i >= 55 ? 150 : 100)) })).regime === "high", "");
  check("volume: too few candles is no data", readVolume(barsFrom([1, 2, 3])).strength === null, "");
}

// ── 8. Liquidity sweep order blocks ─────────────────────────────────────────
{
  const mk = (time: number, open: number, high: number, low: number, close: number): Bar => ({ time: T0 + time * 3600, open, high, low, close, volume: 100 });
  const bars: Bar[] = [];
  for (let i = 0; i < 10; i++) bars.push(mk(i, 100.5, 101, 100, 100.5));
  bars.push(mk(10, 100.2, 100.6, 98, 100.1)); // the swing low: liquidity rests under 98
  for (let i = 11; i < 25; i++) bars.push(mk(i, 100.5, 101, 99.5, 100.6));
  bars.push(mk(25, 99.5, 100, 97, 99.8)); // the sweep: wick to 97, closes back above 98
  bars.push(mk(26, 99.8, 100.1, 97.6, 99.9)); // a second sweep, shorter wick
  for (let i = 27; i < 33; i++) bars.push(mk(i, 100 + (i - 27) * 0.5, 100.6 + (i - 27) * 0.5, 99.9 + (i - 27) * 0.5, 100.5 + (i - 27) * 0.5)); // leaves the zone
  bars.push(mk(33, 102, 102.2, 99.8, 100.4)); // returns into it: the trigger
  bars.push(mk(34, 100.4, 101, 100, 100.8));
  bars.push(mk(35, 100.8, 101.2, 100.3, 101));
  const zones = findLsobs(bars);
  const z = zones.find((x) => x.bias === "bullish" && x.time === T0 + 25 * 3600);
  check("LSOB: the wick that took the swing low's liquidity defines the zone", !!z && z.low === 97 && z.high === 100 && z.swept === 98, z ? `${z.low}–${z.high} swept ${z.swept}` : zones.map((x) => x.id).join(","));
  check("LSOB: of two sweeps of the same level, the longer wick is the signal candle", !zones.some((x) => x.bias === "bullish" && x.time === T0 + 26 * 3600), "");
  check("LSOB: price leaving then returning into the zone is the trigger", z?.state === "triggered" && z.triggeredAt === T0 + 33 * 3600, `${z?.state} at ${z?.triggeredAt}`);
  check("LSOB: the stop sits beyond the wick's extreme", z != null && z.stop < z.low, `${z?.stop}`);
  check("LSOB: an entry inside the zone is found by lsobAt", lsobAt(zones, 98.5)?.id === z?.id, "");
  const dead = [...bars.slice(0, 33), mk(33, 100, 100.2, 96, 96.5)];
  check("LSOB: a close through the wick side cancels the zone", !findLsobs(dead).some((x) => x.bias === "bullish" && x.time === T0 + 25 * 3600), "");
  const notLeft = [...bars.slice(0, 27), mk(27, 99.9, 100, 99.2, 99.6), mk(28, 99.6, 99.9, 99.1, 99.5), mk(29, 99.5, 99.8, 99.2, 99.7)];
  check("LSOB: a sweep price has not left behind yet is not a block", !findLsobs(notLeft).some((x) => x.bias === "bullish" && x.time === T0 + 25 * 3600), "");
  const ov = buildOverlays({ detections: [], lsobs: zones, fib: null });
  check("overlays: each zone becomes a rectangle", ov.some((o) => o.kind === "lsob" && o.id === z?.id && o.fromTime === z.time), `${ov.length} overlays`);
  // The market closed at 101, above the zone; a long limit at 98.5 sits in it.
  const entryRead = readMarket({ bars, timeframe: "1h", liquidation: null, detections: [], entry: { side: "buy", price: 98.5 } });
  const micro = microscopeRead(entryRead, confidenceFor(entryRead, "buy"), "buy");
  const line = micro.lines.find((l) => /sweep block at 97/.test(l)) ?? "";
  check("microscope: an entry in the zone is named as the entry, never as price", /This entry sits in it/.test(line) && !/Price is back in it/.test(line), line);
  const pat = entryRead.factors.find((f) => f.key === "pattern");
  check("pattern detail: the same, in the signal list", /This entry sits in a bullish liquidity sweep order block/.test(pat?.detail ?? "") && (pat?.strength ?? 0) > 0, pat?.detail ?? "");
}

// ── 9. Fibonacci entry zones ────────────────────────────────────────────────
// The zone is picked by the IMPULSE's own volume (against the candles before
// it) and by how strong and fast the trend was then, never by the pullback.
{
  const decline = Array.from({ length: 30 }, (_, i) => 120 - (i * 20) / 29);
  const impulse = Array.from({ length: 20 }, (_, i) => 100 + (i + 1) * 2); // 100 → 140: fast
  const vols = (impulseVol: number, tail: number[] = []) => [...decline.map(() => 100), ...impulse.map(() => impulseVol), ...tail];
  const strongUp = { direction: "up" as const, strength: 0.9 };
  const fastBars = barsFrom([...decline, ...impulse], { wick: 0.3, vol: vols(160) });
  const fast = readFib(fastBars, strongUp, "1h");
  check("Fib: a strong, fast trend on high impulse volume — the 0.382", fast?.zone.ratios.join() === "0.382" && fast.regime === "high" && fast.direction === "up", `${fast?.zone.ratios.join()} (${fast?.regime}) — ${fast?.zone.why}`);
  // The pullback trades light, as healthy pullbacks do: the zone must not move
  // deeper while price retraces into it.
  const pull = Array.from({ length: 5 }, (_, i) => 140 - (i + 1) * 3);
  const pulled = readFib(barsFrom([...decline, ...impulse, ...pull], { wick: 0.3, vol: vols(160, pull.map(() => 30)) }), strongUp, "1h");
  check("Fib: a light-volume pullback keeps the strong trend's 0.382 zone (measured on the impulse)", pulled?.zone.ratios.join() === "0.382" && pulled.regime === "high", `${pulled?.zone.ratios.join()} (${pulled?.regime})`);
  const med = readFib(barsFrom([...decline, ...impulse], { wick: 0.3, vol: vols(100) }), strongUp, "1h");
  check("Fib: medium impulse volume — 0.5 to 0.618 to 0.786", med?.zone.ratios.join() === "0.5,0.618,0.786" && med.regime === "medium", `${med?.zone.ratios.join()} (${med?.regime})`);
  const low = readFib(barsFrom([...decline, ...impulse], { wick: 0.3, vol: vols(60) }), strongUp, "1h");
  check("Fib: low impulse volume — pullbacks reach 0.882 or 0.941", low?.zone.ratios.join() === "0.882,0.941" && low.regime === "low", `${low?.zone.ratios.join()} (${low?.regime})`);
  const slowCloses = [...decline, ...Array.from({ length: 60 }, (_, i) => 100 + (i + 1) * 0.7)];
  const slow = readFib(barsFrom(slowCloses, { wick: 0.3, vol: [...decline.map(() => 100), ...Array.from({ length: 60 }, () => 160)] }), strongUp, "1h");
  check("Fib: a strong trend on heavy volume that is not fast takes the 0.5", slow?.zone.ratios.join() === "0.5", `${slow?.zone.ratios.join()} (${slow?.regime})`);
  const longDecline = Array.from({ length: 60 }, (_, i) => 160 - i);
  const relief = Array.from({ length: 15 }, (_, i) => 101 + (i + 1) * 2);
  const weak = readFib(
    barsFrom([...longDecline, ...relief], { wick: 0.3, vol: [...longDecline.map(() => 100), ...relief.map(() => 160)] }),
    { direction: "up", strength: 0.5 },
    "1h"
  );
  check("Fib: high volume without a strong trend takes the medium zone", weak?.zone.ratios.join() === "0.5,0.618,0.786", `${weak?.zone.ratios.join()} (${weak?.regime})`);
  if (fast) {
    const h = fast.to.price - fast.from.price;
    const at382 = fast.levels.find((l) => l.ratio === 0.382)!.price;
    check("Fib: levels are measured down from the impulse's high in an uptrend", Math.abs(at382 - (fast.to.price - 0.382 * h)) < 1e-9 && fast.zone.low <= at382 && fast.zone.high >= at382, `${at382.toFixed(2)} in ${fast.zone.low.toFixed(2)}–${fast.zone.high.toFixed(2)}`);
  }
  check("Fib: no trend, no levels", readFib(fastBars, { direction: "flat", strength: 0 }, "1h") === null, "");
  // A pullback that ranges WIDER than the impulse (long lower wicks) lifts
  // the current ATR; the zone is sized in the ATR as the impulse ended, so it
  // must not move from 0.382 to 0.5 as price reaches it.
  {
    const flush: Bar[] = barsFrom([...decline, ...impulse], { wick: 0.3, vol: vols(160) });
    let px = 140;
    const zones: string[] = [];
    for (let k = 0; k < 4; k++) {
      const open = px;
      px -= 3.8;
      flush.push({ time: flush[flush.length - 1].time + 3600, open, close: px, high: open + 0.3, low: px - 2.5, volume: 60 });
      const f = readFib(flush, strongUp, "1h");
      zones.push(f ? f.zone.ratios.join("/") : "none");
    }
    check("Fib: a wide-ranging pullback does not move the 0.382 (sized in the ATR as the impulse ended)", zones.every((z) => z === "0.382"), zones.join(" "));
  }
  // The impulse's top is confirmed as a swing only a few candles into the
  // pullback, so "strong" can arrive after the impulse ended; once it has, a
  // deepening pullback must not take it away (the zone never goes deeper).
  for (const tf of ["1h", "1d"] as const) {
    const c: number[] = [];
    let p = 150;
    const leg = (to: number, n: number) => {
      const s0 = p;
      for (let i = 1; i <= n; i++) c.push(s0 + ((to - s0) * i) / n);
      p = to;
    };
    leg(160, 10); leg(130, 15); leg(145, 8); leg(120, 12); leg(132, 8); leg(124, 6);
    const s0 = c.length;
    leg(156, 14);
    const e0 = c.length;
    leg(141, 14);
    const all = barsFrom(c, { wick: 0.3, vol: c.map((_, i) => (i >= s0 && i < e0 ? 170 : 100)) });
    const seq: string[] = [];
    for (let n = e0; n <= all.length; n++) {
      const b = all.slice(0, n);
      const f = readFib(b, readTrend(b, tf), tf);
      const z = f ? f.zone.ratios.join("/") : "none";
      if (seq[seq.length - 1] !== z) seq.push(z);
    }
    check(`Fib (${tf}): through the whole pullback the zone changes at most once, and only shallower (0.5–0.786 → 0.382 when the top is confirmed)`, seq.join(" → ") === "0.5/0.618/0.786 → 0.382", seq.join(" → "));
  }
  const ov = buildOverlays({ detections: [], lsobs: [], fib: med });
  const fibOv = ov.find((o) => o.kind === "fib");
  check("overlays: the Fibonacci levels become one overlay with the zone emphasised", fibOv?.kind === "fib" && fibOv.levels.filter((l) => l.inZone).length === 3, `${fibOv?.kind}`);
  // The overlays menu (overlayTypes.ts): Levels first, every drawing kind
  // under exactly one entry, and switching an entry off hides only its kinds.
  const lvRead: LevelsRead = {
    tf: "4h",
    support: { price: 94, kind: "support", touches: 2, lastTime: 0 },
    resistance: { price: 104, kind: "resistance", touches: 3, lastTime: 0 },
    location: "mid",
    band: 1,
  };
  const withLevels = buildOverlays({ detections: [], lsobs: [], fib: med, levels: lvRead });
  const lvOv = withLevels.find((o) => o.kind === "levels");
  check(
    "overlays: the score's support and resistance become the Levels overlay, named for the higher timeframe",
    lvOv?.kind === "levels" && lvOv.tf === "4H" && lvOv.support === 94 && lvOv.resistance === 104,
    JSON.stringify(lvOv)
  );
  check("overlays: no levels read, no Levels overlay", !buildOverlays({ detections: [], lsobs: [], fib: null, levels: null }).some((o) => o.kind === "levels"), "");
  check(
    "overlay menu: Levels is the first entry, and every drawing kind belongs to exactly one entry",
    OVERLAY_TYPES[0].key === "levels" &&
      OVERLAY_TYPES[0].label === "Levels" &&
      (["levels", "fib", "lsob", "lines", "markers"] as const).every((k) => OVERLAY_TYPES.some((t) => t.key === KIND_TYPE[k])),
    OVERLAY_TYPES.map((t) => t.label).join(", ")
  );
  const mixed = [...withLevels, { kind: "lines", id: "hs", bias: "bearish", label: "Head and shoulders", lines: [] } as ConfidenceOverlay];
  check("overlay menu: with nothing switched off, the same array is kept (the chart's layer keys on it)", visibleOverlays(mixed, {}) === mixed, "");
  const noPatterns = visibleOverlays(mixed, { patterns: false });
  check(
    "overlay menu: switching Patterns off hides only the pattern drawings",
    noPatterns.length === mixed.length - 1 && noPatterns.every((o) => o.kind !== "lines"),
    noPatterns.map((o) => o.kind).join(",")
  );
  check(
    "overlay menu: Thesis bubbles is an entry, ON by default like the score's drawings (founder, 2026-11-30); a reader's choice wins either way",
    OVERLAY_TYPES.some((t) => t.key === "theses" && t.label === "Thesis bubbles") &&
      isOverlayOn({}, "theses") &&
      isOverlayOn({}, "levels") &&
      !isOverlayOn({ theses: false }, "theses") &&
      isOverlayOn({ theses: true }, "theses") &&
      !isOverlayOn({ levels: false }, "levels"),
    OVERLAY_TYPES.map((t) => `${t.label}${t.defaultOn ? "" : " (off)"}`).join(", ")
  );
  check("overlay menu: switching Levels off hides only support and resistance", visibleOverlays(mixed, { levels: false }).every((o) => o.kind !== "levels"), "");
}

// ── 10. Higher-timeframe levels ─────────────────────────────────────────────
{
  const range: number[] = [];
  let p = 100;
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < 10; i++) range.push((p += 1)); // to ~110
    for (let i = 0; i < 20; i++) range.push((p -= 1)); // to ~90
    for (let i = 0; i < 10; i++) range.push((p += 1)); // back to ~100
  }
  const htf = barsFrom(range, { wick: 0.3, step: 4 * 3600 });
  const atSupport = readLevels(htf, "4h", 90.4);
  check("levels: price just over a twice-tested low is at support", atSupport?.location === "support" && atSupport.support != null && Math.abs(atSupport.support.price - 89.7) < 1 && atSupport.support.touches >= 2, `${atSupport?.location} ${atSupport?.support?.price.toFixed(2)} ×${atSupport?.support?.touches}`);
  const atRes = readLevels(htf, "4h", 109.6);
  check("levels: price just under a twice-tested high is at resistance", atRes?.location === "resistance", `${atRes?.location} ${atRes?.resistance?.price.toFixed(2)}`);
  const mid = readLevels(htf, "4h", 100);
  check("levels: between them is mid", mid?.location === "mid" && mid.support != null && mid.resistance != null, `${mid?.location}`);
  check("levels: no candles, no levels", readLevels(null, "4h", 100) === null, "");
  // A level keeps its role inside its band: a dip a hair under a support is
  // price AT that support (the sweep), never at resistance.
  const sup = atSupport!.support!.price;
  const under = readLevels(htf, "4h", sup - 0.3);
  check("levels: a hair under support is still at support (the role does not flip at the mean)", under?.location === "support" && Math.abs((under.support?.price ?? 0) - sup) < 1e-9, `${under?.location} ${under?.support?.price.toFixed(2)}`);
  const res = atRes!.resistance!.price;
  const onRes = readLevels(htf, "4h", res);
  const overRes = readLevels(htf, "4h", res + 0.3);
  check("levels: exactly at resistance, and a hair over it, is at resistance", onRes?.location === "resistance" && overRes?.location === "resistance", `${onRes?.location} / ${overRes?.location}`);
  // A level price CLOSED through has swapped roles when price comes back to
  // it: the breakdown retest meets the old support as resistance, the
  // breakout retest meets the old resistance as support.
  const walk = (from: number, to: number, n: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);
  const down = readLevels(barsFrom([...range, ...walk(100, 78, 22), ...walk(78, 89.4, 12)], { wick: 0.3, step: 4 * 3600 }), "4h", 89.4);
  check("levels: a breakdown retest of the old support from below is at resistance", down?.location === "resistance" && Math.abs((down.resistance?.price ?? 0) - sup) < 1, `${down?.location} R=${down?.resistance?.price.toFixed(2)}`);
  const upRetest = readLevels(barsFrom([...range, ...walk(100, 122, 22), ...walk(122, 110.5, 12)], { wick: 0.3, step: 4 * 3600 }), "4h", 110.5);
  check("levels: a breakout retest of the old resistance from above is at support", upRetest?.location === "support" && Math.abs((upRetest.support?.price ?? 0) - res) < 1, `${upRetest?.location} S=${upRetest?.support?.price.toFixed(2)}`);
  // A level made of one swing high and one swing low (the textbook flip
  // level, here ~105) reads the same role a hair either side of its mean.
  const flip = barsFrom([...walk(100, 100.5, 6), ...walk(100.5, 105, 8), ...walk(105, 92, 14), ...walk(92, 116, 22), ...walk(116, 105, 11), ...walk(105, 112, 9), ...walk(112, 106.2, 8)], { wick: 0.3, step: 4 * 3600 });
  const flipAbove = readLevels(flip, "4h", 105.05);
  const flipBelow = readLevels(flip, "4h", 104.95);
  check(
    "levels: a level of as many highs as lows keeps one role either side of its mean (price came down to it: support)",
    flipAbove?.location === "support" && flipBelow?.location === "support" && flipAbove.support?.price === flipBelow.support?.price,
    `${flipAbove?.location} ${flipAbove?.support?.price.toFixed(2)} / ${flipBelow?.location} ${flipBelow?.support?.price.toFixed(2)}`
  );
}

// ── 10b. The hunt and Fear and Greed are read at the MARKET in both reads ───
{
  const range: number[] = [];
  let p = 100;
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < 10; i++) range.push((p += 1));
    for (let i = 0; i < 20; i++) range.push((p -= 1));
    for (let i = 0; i < 10; i++) range.push((p += 1));
  }
  const htf = barsFrom(range, { wick: 0.3, step: 4 * 3600 });
  const tfBars = barsFrom(Array.from({ length: 80 }, (_, i) => 92 + Math.sin(i / 2) * 0.4), { wick: 0.2 });
  const markPx = tfBars[tfBars.length - 1].close;
  const map: LiquidationMap = {
    estimated: true,
    markPx,
    openInterestUsd: 1e9,
    windowPct: 10,
    clusters: [
      { price: 85, side: "long", usd: 10e6 },
      { price: 89, side: "long", usd: 30e6 },
      { price: 96, side: "short", usd: 5e6 },
    ],
    longUsd: 0,
    shortUsd: 0,
    heavier: "balanced",
    ratio: null,
    largest: { long: null, short: null },
    assumptions: [],
  };
  const base = { bars: tfBars, timeframe: "1h" as const, htfBars: htf, liquidation: map, detections: [] };
  const market = readMarket(base);
  const atPool = readMarket({ ...base, entry: { side: "buy", price: 89 } });
  check("hunt: the market read names the largest long pool past support", market.hunt?.price === 89, `${market.hunt?.price}`);
  check(
    "hunt: a long limit placed into that pool (just through support) keeps the SAME hunt target and takes the reversal (bullish)",
    atPool.hunt?.price === 89 && (atPool.factors.find((f) => f.key === "liquidation")?.strength ?? 0) > 0,
    `${atPool.hunt?.price} ${atPool.factors.find((f) => f.key === "liquidation")?.strength}`
  );
  check("levels: both reads are taken at the market's price", JSON.stringify(market.levels) === JSON.stringify(atPool.levels), `${market.levels?.location} / ${atPool.levels?.location}`);
  const fearful = { ...base, fearGreed: fg(10, "Extreme Fear") };
  const fgMarket = readMarket(fearful).factors.find((f) => f.key === "feargreed")?.strength;
  const fgEntry = readMarket({ ...fearful, entry: { side: "buy", price: 89 } }).factors.find((f) => f.key === "feargreed")?.strength;
  check("Fear and Greed: the entry does not move where price is", fgMarket === fgEntry, `${fgMarket} / ${fgEntry}`);
}

// ── 11. The read end to end ─────────────────────────────────────────────────
{
  const bars = barsFrom(saw(100, 10, 10, 1, 5, 1, 4));
  const r1 = readMarket({ bars, timeframe: "1h", liquidation: null, detections: [] });
  check("read: trend first, then the five by this timeframe's weight", r1.factors[0].key === "trend" && r1.factors[0].weight === 50 && r1.factors.slice(1).every((f, i, a) => i === 0 || a[i - 1].weight >= f.weight), r1.factors.map((f) => `${f.key} ${f.weight}`).join(", "));
  check("read: six factors, the weights summing to 100", r1.factors.length === 6 && r1.factors.reduce((s, f) => s + f.weight, 0) === 100, "");
  const rd = readMarket({ bars, timeframe: "1d", liquidation: null, detections: [] });
  check("read: the timeframe re-weights the list (1D puts prediction markets first)", rd.factors[1].key === "predictions" && rd.timeframe === "1d", rd.factors.map((f) => f.key).join(","));
  check("read: no data is left out of the coverage", r1.coverage === 50 + TF_WEIGHTS["1h"].pattern + TF_WEIGHTS["1h"].volume, `${r1.coverage}`);
  check("read: the headline names the timeframe", r1.headline.endsWith("1H"), r1.headline);
  check("read: no MACD and no raw RSI any more", !r1.factors.some((f) => /macd|rsi/i.test(f.key + f.label)), r1.factors.map((f) => f.label).join(", "));
  const same = confidenceFor(r1, "buy");
  check("score: the read and the side are the only inputs", JSON.stringify(same) === JSON.stringify(confidenceFor(r1, "buy")) && same.score != null, `${same.score}`);
  const entryRead = readMarket({ bars, timeframe: "1h", liquidation: null, detections: [], entry: { side: "buy", price: bars[bars.length - 1].close } });
  check("read: an entry at the last close reads the same trend as the market's own read", entryRead.factors[0].strength === r1.factors[0].strength, "");
  const micro = microscopeRead(r1, same, "buy");
  check("microscope: names the score, the side and the timeframe", /Confidence \d+% for a long on the 1-hour chart/.test(micro.headline), micro.headline);
  check("microscope: three to seven short lines, trend among them", micro.lines.length >= 1 && micro.lines.length <= 7 && micro.lines.some((l) => /trend|range|swing/i.test(l)), micro.lines.join(" | "));
  check("microscope: the trend line names the timeframe too", micro.lines.some((l) => /^(1-hour|The 1-hour|A 1-hour|Swing structure on the 1-hour)/.test(l)), micro.lines.join(" | "));
  check("microscope: never words an instruction", !BANNED.test([micro.headline, ...micro.lines].join(" ")), [micro.headline, ...micro.lines].join(" | "));
  {
    // A long LIMIT in a bullish sweep block while the last close sits in a
    // bearish one: the microscope describes the block the score counted.
    const mk = (t: number, open: number, high: number, low: number, close: number): Bar => ({ time: T0 + t * 3600, open, high, low, close, volume: 100 });
    const zb: Bar[] = [];
    for (let i = 0; i < 10; i++) zb.push(mk(i, 100.5, 101, 100, 100.5));
    zb.push(mk(10, 100.2, 100.6, 98, 100.1));
    for (let i = 11; i < 25; i++) zb.push(mk(i, 100.5, 101, 99.5, 100.6));
    zb.push(mk(25, 99.5, 100, 97, 99.8));
    for (let i = 26; i < 32; i++) zb.push(mk(i, 100 + (i - 26) * 0.8, 100.6 + (i - 26) * 0.8, 100.2 + (i - 26) * 0.8, 100.8 + (i - 26) * 0.8));
    for (let i = 32; i < 36; i++) zb.push(mk(i, 104.8, 105.4, 104.5, 105));
    zb.push(mk(36, 105, 106, 104.9, 105.3));
    for (let i = 37; i < 47; i++) zb.push(mk(i, 105, 105.5, 104.3, 104.8));
    zb.push(mk(47, 105, 107, 104.6, 105.2));
    for (let i = 48; i < 54; i++) zb.push(mk(i, 104.4 - (i - 48) * 0.3, 104.5 - (i - 48) * 0.3, 103.6 - (i - 48) * 0.3, 104.1 - (i - 48) * 0.3));
    zb.push(mk(54, 102.6, 105, 102.5, 104.8));
    const limit = readMarket({ bars: zb, timeframe: "1h", liquidation: null, detections: [], entry: { side: "buy", price: 98.5 } });
    const counted = lsobAt(limit.lsobs, 98.5);
    const zoneLine = microscopeRead(limit, confidenceFor(limit, "buy"), "buy").lines.find((l) => /sweep block/.test(l)) ?? "";
    check(
      "microscope: with an entry, the sweep block described is the one the score counted",
      counted?.bias === "bullish" && /^Bullish sweep block/.test(zoneLine) && /This entry sits in it/.test(zoneLine),
      zoneLine
    );
    const marketLine = microscopeRead(readMarket({ bars: zb, timeframe: "1h", liquidation: null, detections: [] }), null, null).lines.find((l) => /sweep block/.test(l)) ?? "";
    check("microscope: without an entry, price is the last close and its block is described", /^Bearish sweep block/.test(marketLine) && /Price is back in it/.test(marketLine), marketLine);
    const elsewhere = readMarket({ bars: zb, timeframe: "1h", liquidation: null, detections: [], entry: { side: "buy", price: 102 } });
    const elsewhereLine = microscopeRead(elsewhere, confidenceFor(elsewhere, "buy"), "buy").lines.find((l) => /sweep block/.test(l)) ?? "";
    check("microscope: with an entry, the market's price is named as the last close", /The last close is back in it/.test(elsewhereLine) && !/Price is back/.test(elsewhereLine), elsewhereLine);
  }
  const none = readMarket({ bars: [], liquidation: null, detections: null });
  check("read: no candles is no score, never a made-up one", confidenceFor(none, "buy").score === null && none.headline === "No trend read yet", none.headline);
}

// ── 12. The prediction board on the client ─────────────────────────────────
// Through a failed refresh the score reads only the kept board's markets
// that are still open, its strength recomputed over them; and with no board,
// a loading read is said as loading, never as "not connected".
{
  const T = 1_800_000_000_000;
  const mkt = (id: string, closesAt: number, direction: number, weight: number, correlation = 1) =>
    ({ id, venue: "polymarket", question: id, asset: "BTC", group: "crypto", upProbability: 0.5, shape: "updown", changePts24h: null, direction, volume24hUsd: null, closesAt, url: "", correlation, horizonFit: 1, weight }) as PredictionBoard["markets"][number];
  const board: PredictionBoard = {
    coin: "BTC",
    tf: "5m",
    asset: "BTC",
    markets: [mkt("closing", T + 60_000, 1, 1), mkt("later", T + 600_000, -0.5, 1), mkt("against", T + 600_000, 0.5, 2, -0.7)],
    strength: null,
    scanned: { polymarket: 3, kalshi: 0 },
    errors: [],
    asOf: T,
  };
  check("board: the strength is the server's formula (Σ weight × direction × sign(corr) / Σ weight)", boardStrength(board.markets) === Math.round(((1 - 0.5 - 1) / 4) * 1e4) / 1e4, `${boardStrength(board.markets)}`);
  const later = openPart(board, T + 120_000);
  check(
    "board: after a window closes, only the open markets are read and the strength is recomputed over them",
    later?.markets.length === 2 && later.strength === boardStrength(later.markets) && later.strength === Math.round(((-0.5 - 1) / 3) * 1e4) / 1e4,
    `${later?.markets.map((m) => m.id).join(",")} ${later?.strength}`
  );
  check("board: with every market closed there is nothing to read", openPart(board, T + 3_600_000) === null, "");
  check("board: nothing closed yet is the same board", openPart(board, T) === board, "");

  // The poll, answer by answer (boardStep), and what each side sees (boardView).
  const pendingBoard: PredictionBoard = { ...board, markets: [], strength: null, errors: ["still being read"], pending: true };
  const failedBoard: PredictionBoard = { ...board, markets: [], strength: null, errors: ["odds did not answer"], unread: true };
  const run = (answers: ("good" | "pending" | "failed" | "unread")[]) => {
    let loop: BoardLoop = NEW_BOARD_LOOP;
    let held: HeldBoard | null = null;
    const states: string[] = [];
    const waits: number[] = [];
    answers.forEach((a, i) => {
      const step = boardStep(
        loop,
        a === "failed" ? { kind: "failed" } : { kind: "board", board: a === "good" ? board : a === "pending" ? pendingBoard : failedBoard },
        T + i * 1000
      );
      loop = step.loop;
      if (step.held) held = step.held;
      states.push((held as HeldBoard | null)?.state ?? "none");
      waits.push(step.nextMs);
    });
    return { states, waits, held: held as HeldBoard | null };
  };
  const slowFirst = run(["pending", "pending", "pending", "pending", "pending", "pending"]);
  check(
    "poll: a server that stays slow is 'loading' for three quick re-asks, then an error that stays an error (never back to 'loading')",
    slowFirst.states.join(",") === "loading,loading,loading,error,error,error" && slowFirst.waits.slice(0, 3).every((w) => w === BOARD_PENDING_RETRY_MS),
    slowFirst.states.join(",")
  );
  const failThenPending = run(["failed", "pending", "good"]);
  check("poll: a failure followed by a slow answer stays an error until a good board lands", failThenPending.states.join(",") === "error,error,ready", failThenPending.states.join(","));
  const goodThenPending = run(["good", "pending"]);
  check("poll: a slow refresh after a good board keeps the good board on screen", goodThenPending.states.join(",") === "ready,ready" && goodThenPending.held?.good === board, goodThenPending.states.join(","));
  const backoff = run(["failed", "failed", "failed", "unread"]);
  check(
    "poll: failed reads come back after 5 s, then 15 s, then the minute; an empty board whose odds did not answer is a failed read",
    backoff.waits.join(",") === [...BOARD_RETRY_MS, BOARD_POLL_MS, BOARD_POLL_MS].join(",") && backoff.held?.state === "error" && backoff.held.answered?.unread === true,
    backoff.waits.join(",")
  );
  const soon = boardStep(NEW_BOARD_LOOP, { kind: "board", board: { ...board, markets: [mkt("soon", T + 20_000, 1, 1), ...board.markets] } }, T);
  const minute = boardStep(NEW_BOARD_LOOP, { kind: "board", board }, T);
  check(
    "poll: after a good board the next ask comes just after its first market closes, else within the minute",
    soon.nextMs === 20_000 + 1_500 && minute.nextMs === BOARD_POLL_MS,
    `${soon.nextMs} / ${minute.nextMs}`
  );
  // What each side sees through a failed refresh.
  const keptH: HeldBoard = { good: board, goodAt: T, answered: failedBoard, state: "error", skewMs: 0 };
  const at4 = boardView(keptH, T + 240_000 - 1);
  check(
    "view: within 5 minutes of a failed refresh both the strip and the score read the kept board, marked stale, its closed window gone",
    at4.board?.stale === true && at4.scoreBoard?.stale === true && at4.scoreBoard.markets.every((m) => m.closesAt > T + 240_000 - 1),
    `${at4.board?.markets.length} / ${at4.scoreBoard?.markets.length}`
  );
  const late: HeldBoard = { ...keptH, good: { ...board, markets: board.markets.map((m) => ({ ...m, closesAt: T + 3_600_000 })) } };
  const at6 = boardView(late, T + BOARD_SCORE_KEEP_MS + 1);
  check("view: past 5 minutes the score stops reading it (the strip keeps it)", at6.board?.stale === true && at6.scoreBoard === failedBoard, `${at6.scoreBoard?.unread}`);
  const at16 = boardView(late, T + BOARD_KEEP_MS + 1);
  check("view: past 15 minutes the strip stops showing it too", at16.board === failedBoard, "");
  const serverStale = boardView({ ...late, good: { ...late.good!, stale: true } }, T + 1000);
  check("view: a board the server had already marked stale is not kept for the score", serverStale.scoreBoard === failedBoard && serverStale.board?.stale === true, "");
  check(
    "view: the next change comes at the first close, then at the keeps' ends",
    nextBoardChange(keptH, T) === T + 60_000 && nextBoardChange(late, T) === T + BOARD_SCORE_KEEP_MS && nextBoardChange(late, T + BOARD_SCORE_KEEP_MS) === T + BOARD_KEEP_MS,
    `${nextBoardChange(keptH, T)}`
  );
  const readyClosed = boardView({ good: board, goodAt: T, answered: null, state: "ready", skewMs: 0 }, T + 3_600_000);
  check(
    "view: a good board whose markets have all left reads as a re-read in progress (loading), never 'no market resolves' and never the closed odds",
    readyClosed.state === "loading" && readyClosed.board === null && readyClosed.scoreBoard === null,
    readyClosed.state
  );
  const readyEmpty = boardView({ good: { ...board, markets: [] }, goodAt: T, answered: null, state: "ready", skewMs: 0 }, T + 3_600_000);
  check("view: a board served with no market at all is an empty horizon, as served", readyEmpty.state === "ready" && readyEmpty.board?.markets.length === 0, readyEmpty.state);
  // On the SERVER's clock: a browser clock running an hour ahead trims
  // nothing the server still lists; one running behind keeps nothing dead.
  const ahead = boardStep(NEW_BOARD_LOOP, { kind: "board", board: { ...board, servedAt: T } }, T + 3_600_000);
  const aheadView = boardView(ahead.held!, T + 3_600_000 + 1_000);
  check("clock: with the browser an hour ahead, the board as served is shown in full", aheadView.state === "ready" && aheadView.board?.markets.length === 3, `${aheadView.state} ${aheadView.board?.markets.length}`);
  const behind = boardStep(NEW_BOARD_LOOP, { kind: "board", board: { ...board, servedAt: T + 120_000 } }, T);
  const behindView = boardView(behind.held!, T + 1_000);
  check("clock: with the browser two minutes behind, the window the server saw close is gone", behindView.board?.markets.every((m) => m.id !== "closing") === true, `${behindView.board?.markets.map((m) => m.id).join(",")}`);
  // The offset is read the way NTP reads it, from four stamps: the request
  // leaving and the answer arriving (client clock), the server receiving it
  // and sending the board (server clock). `answer(D, up, work, down)`: the
  // server's clock D ms ahead, the uplink, the server's work, the downlink.
  const answer = (D: number, up: number, work: number, down: number) => ({
    sentAt: T,
    receivedAt: T + up + D,
    servedAt: T + up + work + D,
    arrivedAt: T + up + work + down,
  });
  check(
    "clock: a correct clock reads 0 whatever the round trip or the server's work (a 15 s stalled body, 6.9 s of reading)",
    estimateSkew(answer(0, 50, 0, 250)) === 0 && estimateSkew(answer(0, 50, 0, 15_000)) === 0 && estimateSkew(answer(0, 50, 6_900, 50)) === 0,
    `${estimateSkew(answer(0, 50, 6_900, 50))}`
  );
  check(
    "clock: a clock 2 s or 2 min off reads its true offset, however long the server worked (never half the work time)",
    estimateSkew(answer(2_000, 50, 2_400, 50)) === 2_000 &&
      estimateSkew(answer(-2_000, 50, 6_900, 50)) === -2_000 &&
      estimateSkew(answer(-120_000, 50, 300, 50)) === -120_000,
    `${estimateSkew(answer(2_000, 50, 2_400, 50))} / ${estimateSkew(answer(-2_000, 50, 6_900, 50))}`
  );
  check(
    "clock: an offset already held is kept while a new answer's band still holds it (no flip from answer to answer)",
    estimateSkew({ ...answer(2_000, 700, 0, 700), receivedAt: T + 700 + 2_600 }, 2_000) === 2_000 &&
      estimateSkew(answer(0, 50, 0, 50), 2_000) === 0,
    `${estimateSkew({ ...answer(2_000, 700, 0, 700), receivedAt: T + 700 + 2_600 }, 2_000)}`
  );
  const slowArrival = boardStep(
    NEW_BOARD_LOOP,
    { kind: "board", board: { ...board, markets: [mkt("leaving", T + 30_000, 1, 1), ...board.markets.slice(1)], receivedAt: T + 29_920, servedAt: T + 29_950 }, sentAt: T + 29_900 },
    T + 33_000
  );
  const slowView = boardView(slowArrival.held!, T + 33_000);
  check(
    "clock: a market that left during a 3 s downlink is gone on arrival (never kept for the downlink) and the next ask comes at once",
    slowView.board?.markets.every((m) => m.id !== "leaving") === true && slowArrival.nextMs === 1_500,
    `${slowView.board?.markets.map((m) => m.id).join(",")} next ${slowArrival.nextMs}`
  );
  // A FIRST board whose markets all left on the way is still the first read:
  // the wheel keeps waiting, and the re-ask comes at once.
  const unusableFirst = boardStep(NEW_BOARD_LOOP, { kind: "board", board: { ...board, servedAt: T + 700_000, receivedAt: T + 699_900 }, sentAt: T + 699_850 }, T + 700_050);
  check(
    "poll: a first board with no market still open on arrival keeps 'loading' (the first read goes on) and re-asks at once",
    unusableFirst.held?.state === "loading" && unusableFirst.loop.good === null && unusableFirst.nextMs === 1_500,
    `${unusableFirst.held?.state} ${unusableFirst.nextMs}`
  );
  // Through the re-read after every market has left, the score keeps the
  // board as it stood just before the last one left, for at most 10 s.
  const allLeft: HeldBoard = { good: board, goodAt: T, answered: null, state: "ready", skewMs: 0 };
  const inHold = boardView(allLeft, T + 600_000 + 2_000);
  const pastHold = boardView(allLeft, T + 600_000 + BOARD_REREAD_HOLD_MS + 1);
  check(
    "view: in the re-read the strip says it is loading while the score keeps the last markets (stale) for 10 s, then nothing",
    inHold.state === "loading" && inHold.board === null && inHold.scoreBoard?.stale === true && inHold.scoreBoard.markets.map((m) => m.id).join(",") === "later,against" &&
      pastHold.scoreBoard === null &&
      nextBoardChange(allLeft, T + 600_000 + 2_000) === T + 600_000 + BOARD_REREAD_HOLD_MS,
    `${inHold.scoreBoard?.markets.map((m) => m.id).join(",")} / ${pastHold.scoreBoard}`
  );
  // The hold is for a board that was on screen when its last market left: a
  // board that ARRIVED with every market already gone was never read, and
  // brings no closed window back to the score.
  const arrivedGone: HeldBoard = { good: board, goodAt: T + 600_500, answered: null, state: "ready", skewMs: 0 };
  const goneView = boardView(arrivedGone, T + 601_000);
  check(
    "view: a board that arrived with every market already gone is a re-read with nothing held for the score",
    goneView.state === "loading" && goneView.scoreBoard === null,
    `${goneView.state} ${goneView.scoreBoard?.markets.length}`
  );
  // A refresh the server listed just before the last market left, landing
  // just after it (all gone on arrival), never replaces the board that was on
  // screen: that board's hold runs on, and the re-ask still comes at once.
  // After a failed refresh the same answer leaves the error as it is.
  {
    const lastTwo: PredictionBoard = { ...board, markets: board.markets.slice(1) }; // both leave at T + 600_000
    const onScreen = boardStep(NEW_BOARD_LOOP, { kind: "board", board: { ...lastTwo, receivedAt: T + 539_950, servedAt: T + 539_960 }, sentAt: T + 539_900 }, T + 540_050);
    const straddler = { kind: "board" as const, board: { ...lastTwo, receivedAt: T + 599_950, servedAt: T + 599_960 }, sentAt: T + 599_900 };
    const landed = boardStep(onScreen.loop, straddler, T + 600_200);
    const heldView = boardView(landed.held ?? onScreen.held!, T + 600_300);
    check(
      "poll: a refresh listed just before the last market left and landing after it keeps the board on screen, its hold running (no dip), and re-asks at once",
      onScreen.held?.state === "ready" &&
        landed.held?.good === onScreen.loop.good &&
        landed.held.goodAt === onScreen.loop.goodAt &&
        landed.held.goodArrived === onScreen.held.goodArrived &&
        landed.loop.good === onScreen.loop.good &&
        landed.nextMs === BOARD_AFTER_CLOSE_MS &&
        heldView.state === "loading" &&
        heldView.scoreBoard?.stale === true &&
        heldView.scoreBoard.markets.map((m) => m.id).join(",") === "later,against",
      `held ${landed.held?.good === onScreen.loop.good ? "the board on screen" : (landed.held?.state ?? "none")} next ${landed.nextMs} score ${heldView.scoreBoard?.markets.map((m) => m.id).join(",") ?? "none"}`
    );
    // Over a reported failure there is no good board on screen: the answer
    // takes the error's place (the server is answering), as a re-read with
    // nothing closed held for the score.
    const failedRefresh = boardStep(onScreen.loop, { kind: "failed" }, T + 590_000);
    const afterFail = boardStep(failedRefresh.loop, straddler, T + 600_200);
    const errView = boardView(afterFail.held ?? failedRefresh.held!, T + 600_300);
    check(
      "poll: after a failed refresh, an answer whose markets all left on the way reads as a re-read (never 'not connected' once the server answers) and brings no closed window back",
      afterFail.held?.state === "ready" && errView.state === "loading" && errView.scoreBoard === null && errView.board === null,
      `held ${afterFail.held?.state ?? "kept"} view ${errView.state} score ${errView.scoreBoard?.markets.length ?? "none"}`
    );
    // The browser's clock stepped back 5 s just before the straddler: the
    // board on screen is handed back with the new offset, so its closed
    // windows are not shown as live (the old offset would still read them
    // as open) and the score keeps the re-read hold.
    const stepped = { kind: "board" as const, board: { ...lastTwo, receivedAt: T + 599_950, servedAt: T + 599_960 }, sentAt: T + 594_900 };
    const afterStep = boardStep(onScreen.loop, stepped, T + 595_200);
    const stepView = boardView(afterStep.held ?? onScreen.held!, T + 595_300);
    check(
      "clock: a straddler that moves the clock offset hands the board on screen back with the new offset (its closed windows read as a re-read, held for the score)",
      afterStep.held?.good === onScreen.loop.good &&
        afterStep.held?.goodAt === onScreen.loop.goodAt &&
        afterStep.held?.skewMs === afterStep.loop.skewMs &&
        afterStep.loop.skewMs !== onScreen.loop.skewMs &&
        stepView.state === "loading" &&
        stepView.scoreBoard?.stale === true &&
        stepView.scoreBoard.markets.length === 2,
      `skew ${onScreen.loop.skewMs} → ${afterStep.loop.skewMs}, held ${afterStep.held ? "re-handed" : "kept"}, view ${stepView.state}, score ${stepView.scoreBoard?.markets.length ?? "none"}`
    );
    // A board's arrival is judged on the server's clock as recorded when it
    // was taken, never re-read through a later offset. (1) After a failure,
    // the straddler that took the error's place arrived with every market
    // gone; a second straddler for the same leaving that moves the offset
    // down must not make it look as if it was on screen: nothing closed
    // comes back to the score.
    const fellThrough = boardStep(failedRefresh.loop, { kind: "board", board: { ...lastTwo, receivedAt: T + 599_950, servedAt: T + 599_960 }, sentAt: T + 600_000 }, T + 600_100);
    const secondStraddler = { kind: "board" as const, board: { ...lastTwo, receivedAt: T + 599_980, servedAt: T + 599_990 }, sentAt: T + 601_600 };
    const lowered = boardStep(fellThrough.loop, secondStraddler, T + 601_800);
    const loweredView = boardView(lowered.held ?? fellThrough.held ?? failedRefresh.held!, T + 601_900);
    check(
      "clock: after a failure, a board that arrived with every market gone stays never-on-screen when a later straddler lowers the offset (no closed window comes back)",
      fellThrough.held?.state === "ready" && lowered.loop.skewMs < fellThrough.loop.skewMs && loweredView.state === "loading" && loweredView.scoreBoard === null,
      `skew ${fellThrough.loop.skewMs} → ${lowered.loop.skewMs}, view ${loweredView.state}, score ${loweredView.scoreBoard?.markets.map((m) => m.id).join(",") ?? "none"}`
    );
    // (2) A 65 s backward clock step before the straddler: the board was on
    // screen a minute before the leaving, and its hold still runs.
    const bigStep = boardStep(onScreen.loop, { kind: "board", board: { ...lastTwo, receivedAt: T + 599_950, servedAt: T + 599_960 }, sentAt: T + 534_900 }, T + 535_200);
    const bigStepView = boardView(bigStep.held ?? onScreen.held!, T + 535_300);
    check(
      "clock: a large backward clock step before the straddler does not cut the hold of the board that was on screen",
      bigStep.loop.skewMs > 60_000 && bigStepView.state === "loading" && bigStepView.scoreBoard?.stale === true && bigStepView.scoreBoard.markets.length === 2,
      `skew ${bigStep.loop.skewMs}, view ${bigStepView.state}, score ${bigStepView.scoreBoard?.markets.length ?? "none"}`
    );
    // (3) A "still being read" answer moved the offset first (it keeps what
    // is held); the straddler that follows reads the same offset. The board
    // on screen is still handed back with it, so its closed windows are not
    // shown as live on the old offset.
    const pendingMoved = boardStep(onScreen.loop, { kind: "board", board: { ...pendingBoard, receivedAt: T + 593_050, servedAt: T + 593_060 }, sentAt: T + 590_000 }, T + 590_100);
    const sameOffset = boardStep(pendingMoved.loop, { kind: "board", board: { ...lastTwo, receivedAt: T + 599_950, servedAt: T + 599_960 }, sentAt: T + 596_900 }, T + 597_100);
    const sameOffsetView = boardView(sameOffset.held ?? pendingMoved.held ?? onScreen.held!, T + 597_200);
    check(
      "clock: an offset already moved by a 'still being read' answer is handed to the board on screen at the straddler (its closed windows read as a re-read, held for the score)",
      pendingMoved.held === null &&
        pendingMoved.loop.skewMs !== onScreen.loop.skewMs &&
        sameOffset.loop.skewMs === pendingMoved.loop.skewMs &&
        sameOffsetView.state === "loading" &&
        sameOffsetView.scoreBoard?.stale === true,
      `skew ${onScreen.loop.skewMs} → ${pendingMoved.loop.skewMs} → ${sameOffset.loop.skewMs}, view ${sameOffsetView.state}, score ${sameOffsetView.scoreBoard?.markets.length ?? "none"}`
    );
  }
  // A first read whose answers keep arriving all gone re-asks at once for a
  // repeat too, up to three in a row, then on the usual schedule.
  const goneFirst = { kind: "board" as const, board: { ...board, servedAt: T + 700_000, receivedAt: T + 699_900 }, sentAt: T + 699_850 };
  let firstLoop = NEW_BOARD_LOOP;
  const waits: number[] = [];
  for (let k = 0; k < 5; k++) {
    const step = boardStep(firstLoop, goneFirst, T + 700_050 + k * 1_600);
    firstLoop = step.loop;
    waits.push(step.nextMs);
  }
  check(
    "poll: repeated all-gone first answers re-ask at 1.5 s three times in a row, then on the usual schedule",
    waits.slice(0, 3).every((w) => w === 1_500) && waits[3] !== 1_500 && firstLoop.good === null,
    waits.join(",")
  );
  // A 1H board does not read a window closing within its 15-minute floor:
  // the kept board loses it when it crosses the floor, as the server would.
  const hourBoard: PredictionBoard = { ...board, tf: "1h", markets: [mkt("w", T + 30 * 60_000, 1, 1), mkt("x", T + 3 * 3_600_000, -1, 1)] };
  const floor = boardView({ good: hourBoard, goodAt: T, answered: null, state: "ready", skewMs: 0 }, T + 16 * 60_000);
  check(
    "view: a market crossing the timeframe's horizon floor leaves the board at that moment (1H: 15 minutes before its close)",
    floor.board?.markets.map((m) => m.id).join(",") === "x" && nextBoardChange({ good: hourBoard, goodAt: T, answered: null, state: "ready", skewMs: 0 }, T) === T + 15 * 60_000,
    `${floor.board?.markets.map((m) => m.id).join(",")}`
  );
  // A market that left while the answer was on its way brings the next ask
  // forward, once per leaving, whatever the clocks say.
  const inFlight = boardStep(NEW_BOARD_LOOP, { kind: "board", board: { ...board, servedAt: T + 60_000 + 100 } }, T + 60_000 + 150);
  const again = boardStep(inFlight.loop, { kind: "board", board: { ...board, servedAt: T + 60_000 + 1_700 } }, T + 60_000 + 1_750);
  check(
    "poll: a market that closed in flight brings the next ask to 1.5 s, once (the same closing does not do it twice)",
    inFlight.nextMs === 1_500 && again.nextMs !== 1_500,
    `${inFlight.nextMs} then ${again.nextMs}`
  );
  const bars = barsFrom(saw(100, 10, 10, 1, 5, 1, 4));
  const pm = (input: Partial<Parameters<typeof readMarket>[0]>) =>
    readMarket({ bars, timeframe: "5m", liquidation: null, detections: [], ...input }).factors.find((f) => f.key === "predictions")!;
  check("predictions: still loading is said as such", pm({ predictions: null, predictionsState: "loading" }).detail === "Prediction markets are still being read.", pm({ predictions: null, predictionsState: "loading" }).detail);
  check("predictions: a failed read with no board is the strip's words", pm({ predictions: null, predictionsState: "error" }).detail === "Prediction markets are not connected right now.", "");
  check(
    "predictions: a board held through a re-read is named as the last board, never as markets in range now",
    /^The last board's \d+ markets?, while it is re-read\./.test(pm({ predictions: { ...board, strength: 0.2, stale: true }, predictionsState: "loading" }).detail) &&
      /^\d+ markets? in range\./.test(pm({ predictions: { ...board, strength: 0.2 }, predictionsState: "ready" }).detail),
    pm({ predictions: { ...board, strength: 0.2, stale: true }, predictionsState: "loading" }).detail
  );
  check(
    "predictions: a board the server was still reading says so (never 'not connected')",
    pm({ predictions: { ...board, markets: [], pending: true }, predictionsState: "error" }).detail === "Prediction markets are still being read.",
    ""
  );
  check(
    "predictions: an empty board whose odds did not answer is never an empty horizon",
    pm({ predictions: { ...board, markets: [], unread: true }, predictionsState: "error" }).detail === "Prediction-market odds could not be read right now.",
    ""
  );
  check(
    "predictions: an empty board with only a note about the reading (spot, candles) is an empty horizon",
    /No crypto or tech prediction market resolves/.test(pm({ predictions: { ...board, markets: [], errors: ["Part of Polymarket's listings did not answer."] }, predictionsState: "ready" }).detail),
    ""
  );
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) FAILED.`);
if (failed > 0) process.exit(1);
