// The market read: seven independent signals about the MARKET (not the
// ticket), each leaning up, down or neither, combined by weight into one
// description of current conditions. Liquidation levels carry the most
// weight and the Fear and Greed index the second most. It describes; it
// never proposes a trade, and it is not a forecast.
//
// Two of the signals are outside readings rather than chart maths:
// prediction-market sentiment (odds on macro questions, counted only where a
// stated rule says which way a move in them leans) and the crypto Fear and
// Greed index. They live here and NOT in the confidence figure on purpose.
//
// The user's stop loss is NOT a signal here and must not become one: it is
// risk management, one of the seven checks, and says nothing about the
// market. Nothing in this file takes a stop as an input.
//
// Fear and Greed is read AGAINST the crowd (founder, 2026-11-21): fear leans
// up and greed leans down, and every sentence it prints says so.
//
// confluenceFor() measures the same seven signals against the SIDE on a
// ticket: the figure the ticket's wheel shows. With a target on the ticket's
// side of the entry, the liquidation signal is measured along the path from
// the entry to that target. That path-aware read is for the wheel only: the
// market's own lean (the badge, the Confluences summary) is the read WITHOUT
// a path, so a user's take-profit can never move "what the market leans".
//
// It is separate from the seven-check confidence figure, which grades the
// user's own risk plan. Nothing here changes PASS / NO TRADE.
import type { Bar, Detection } from "../types";
import type { FearGreed, LiquidationMap, PredictionFeed, PredictionMarket } from "./analysisTypes";
import { ema, last, macd, rsi } from "./indicators";
import { HEAVIER_RATIO, formatLiquidationUsd } from "./liquidation";
import { LIQUIDATION_EVEN_SENTENCE, liquidationBiasSentence } from "./liquidationHeat";

export type Lean = "up" | "down" | "neutral";

export interface ReadFactor {
  key: "liquidation" | "feargreed" | "trend" | "macd" | "pattern" | "sentiment" | "rsi";
  label: string;
  /** Share of the read this signal carries. The seven sum to 100. */
  weight: number;
  /** null = no data for this signal on this surface; it carries nothing. */
  lean: Lean | null;
  detail: string;
  /** True for anything modelled rather than measured. */
  estimated?: boolean;
  /** Where an outside reading comes from, shown as a tag ("via Polymarket",
   *  "via Alternative.me"). */
  source?: string;
}

export interface MarketRead {
  factors: ReadFactor[];
  /** −100 (every weighted signal leans down) … +100 (every one leans up). */
  score: number;
  lean: Lean;
  /** Weight of the signals that had data, 0–100. */
  coverage: number;
  headline: string;
}

/** Liquidation levels are the heaviest single signal by design, and Fear
 *  and Greed is heavy but strictly below them. Listed in the order the
 *  signals are returned and drawn: by weight, descending. */
export const READ_WEIGHTS = { liquidation: 30, feargreed: 20, trend: 15, macd: 10, pattern: 10, sentiment: 10, rsi: 5 } as const;
/** Fear and Greed (0–100) above this is greed. Read against the crowd, so it
 *  leans DOWN. */
export const FEAR_GREED_GREED = 55;
/** Fear and Greed below this is fear. Read against the crowd, so it leans UP. */
export const FEAR_GREED_FEAR = 45;
/** At or above this, and at or below FEAR_GREED_STRETCHED_LOW, the reading
 *  is named as historically stretched. */
export const FEAR_GREED_STRETCHED_HIGH = 75;
export const FEAR_GREED_STRETCHED_LOW = 25;
/** A 24-hour move in a prediction market's odds smaller than this many
 *  percentage points is treated as no move. */
export const SENTIMENT_MIN_MOVE_PTS = 1;
/** Below this absolute score the read is called mixed. */
export const READ_MIXED_BAND = 20;
export const RSI_HIGH = 70;
export const RSI_LOW = 30;

export const READ_DEFINITION =
  "Seven market signals combined with fixed weights: liquidation estimate 30, Fear and Greed 20, trend 15, MACD 10, chart pattern 10, prediction markets 10, RSI 5. Fear and Greed is read as a contrarian signal: fear leans up and greed leans down. The weights are a design choice, not a measured edge. A description of current conditions, not a forecast and not a trade call.";

const fix = (n: number, d = 1) => n.toFixed(d);

const ptsWord = (pts: number) => {
  const n = Math.abs(pts);
  const shown = n >= 10 ? fix(n, 0) : fix(n, 1).replace(/\.0$/, "");
  return `${shown} ${shown === "1" ? "point" : "points"}`;
};

/** The prediction-market signal. Only markets with a stated direction rule
 *  count. Each one's lean is multiplied by the SIGN of its 24-hour change
 *  (odds rising toward a lean-up outcome lean up; falling, down), moves under
 *  SENTIMENT_MIN_MOVE_PTS are ignored, and each is weighted by its 24-hour
 *  volume. `lean` is null when predictions are absent, no market has a
 *  rule, or no ruled market has a known 24-hour change — no data, which is
 *  not the same as neutral. */
export function readSentiment(predictions: PredictionFeed | null | undefined): { lean: Lean | null; detail: string } {
  if (predictions == null) return { lean: null, detail: "Prediction-market odds are not connected on this surface." };
  const ruled = predictions.markets.filter((m) => m.lean != null);
  if (ruled.length === 0) return { lean: null, detail: "No active market has a stated direction rule." };

  // A change the venue did not send and the history could not supply is
  // UNKNOWN, which is not "did not move": those markets say nothing. With no
  // known change at all the signal has no data.
  const known = ruled.filter(
    (m): m is PredictionMarket & { changePts24h: number } => typeof m.changePts24h === "number" && Number.isFinite(m.changePts24h)
  );
  if (known.length === 0) {
    return { lean: null, detail: "The 24-hour change is not available for the markets that have a direction rule." };
  }
  const moved = known
    .filter((m) => Math.abs(m.changePts24h) >= SENTIMENT_MIN_MOVE_PTS)
    .map((m) => ({
      m,
      // A market with no reported volume still counts, at the smallest weight.
      weight: m.volume24hUsd != null && m.volume24hUsd > 0 ? m.volume24hUsd : 1,
      dir: (m.lean === "up" ? 1 : -1) * Math.sign(m.changePts24h),
    }));
  if (moved.length === 0) {
    return {
      lean: "neutral",
      detail: `No market with a direction rule moved ${SENTIMENT_MIN_MOVE_PTS} point or more in 24 hours.`,
    };
  }
  const net = moved.reduce((s, x) => s + x.dir * x.weight, 0);
  const lean: Lean = net > 0 ? "up" : net < 0 ? "down" : "neutral";
  // The sentence names the heaviest market on the winning side (or the
  // heaviest of all when the two sides cancel).
  const side = moved.filter((x) => net === 0 || Math.sign(x.dir) === Math.sign(net));
  const { m } = side.sort((a, b) => b.weight - a.weight)[0];
  const what = m.outcome.toLowerCase() === "yes" ? `Odds of Yes on “${m.question}”` : `Odds of “${m.outcome}” (${m.question})`;
  const move = `${what} ${m.changePts24h > 0 ? "rose" : "fell"} ${ptsWord(m.changePts24h)} in 24 hours.`;
  return { lean, detail: `${move}${m.leanRule ? ` ${m.leanRule}` : ""}${net === 0 ? " Markets with a rule moved both ways and cancel out." : ""}` };
}

/** The Fear and Greed signal, read AGAINST the crowd: below FEAR_GREED_FEAR
 *  (45, fear) leans UP, above FEAR_GREED_GREED (55, greed) leans DOWN, 45–55
 *  is neutral. At 25 or below and at 75 or above the detail names the
 *  reading as historically stretched. Whenever it leans, the sentence states
 *  the contrarian rule, so a reader who sees "Extreme Fear" beside "leans up"
 *  is told why. `lean` is null when the index is absent or not a number from
 *  0 to 100 — no data, which is not the same as neutral. */
export function readFearGreedSignal(fearGreed: FearGreed | null | undefined): { lean: Lean | null; detail: string } {
  if (fearGreed == null || !Number.isFinite(fearGreed.value) || fearGreed.value < 0 || fearGreed.value > 100) {
    return { lean: null, detail: "Fear and Greed is not connected on this surface." };
  }
  // Rounded once, so the lean and the number in the sentence can never
  // disagree (44.6 would otherwise lean down while the text says 45).
  const v = Math.round(fearGreed.value);
  const stretched = v >= FEAR_GREED_STRETCHED_HIGH || v <= FEAR_GREED_STRETCHED_LOW;
  const lean: Lean = v < FEAR_GREED_FEAR ? "up" : v > FEAR_GREED_GREED ? "down" : "neutral";
  return {
    lean,
    detail: `Fear and Greed is ${fix(v, 0)} (${fearGreed.label})${stretched ? ", historically stretched" : ""}.${
      lean === "neutral" ? "" : ` Read against the crowd: leans ${lean}.`
    }`,
  };
}

/** The liquidation signal measured ALONG THE PATH from an entry to a target:
 *  the estimated notional of clusters priced between the two (inclusive),
 *  against the notional the same distance on the other side of the entry.
 *  More on the path than behind leans toward the target, less leans away,
 *  and inside the model's own noise band (HEAVIER_RATIO, the band the
 *  whole-window reading uses) it is neutral.
 *
 *  Returns null — the caller then keeps the whole-window reading — when:
 *   • the path has no length or is not a pair of positive prices;
 *   • the entry, the target or the mirror of the target behind the entry lies
 *     OUTSIDE the band the estimate covers (markPx ± windowPct). The map has
 *     no clusters out there, so a span reaching past the band would be
 *     compared against a side the model never looked at. This is also what
 *     keeps a half-typed target ("5" on the way to "58000") from being read
 *     as a path;
 *   • the map has no cluster in either span.
 *  It does not know the ticket's side: whether a target is on the right side
 *  of the entry for a buy or a sell is the caller's question (pathForTicket). */
export function readLiquidationPath(
  map: LiquidationMap,
  path: { entry: number; target: number }
): { lean: Lean; detail: string; onPathUsd: number; behindUsd: number } | null {
  const { entry, target } = path;
  if (!Number.isFinite(entry) || !Number.isFinite(target) || entry <= 0 || target <= 0 || entry === target) return null;
  const distance = Math.abs(target - entry);
  const up = target > entry;
  const mirror = up ? entry - distance : entry + distance;
  // A hair of slack so a target typed exactly on the band's edge is inside.
  const slack = map.markPx * 1e-9;
  const low = map.markPx * (1 - map.windowPct / 100) - slack;
  const high = map.markPx * (1 + map.windowPct / 100) + slack;
  if (!(low < high) || [entry, target, mirror].some((p) => p < low || p > high)) return null;
  let onPathUsd = 0;
  let behindUsd = 0;
  for (const c of map.clusters) {
    if (!Number.isFinite(c.usd) || c.usd <= 0) continue;
    const offset = up ? c.price - entry : entry - c.price;
    if (offset >= 0 && offset <= distance) onPathUsd += c.usd;
    // A cluster exactly at the entry is on the path, not also behind it.
    else if (offset < 0 && -offset <= distance) behindUsd += c.usd;
  }
  if (onPathUsd === 0 && behindUsd === 0) return null;
  const toward: Lean = up ? "up" : "down";
  const away: Lean = up ? "down" : "up";
  const lean: Lean =
    onPathUsd > behindUsd * HEAVIER_RATIO ? toward : behindUsd > onPathUsd * HEAVIER_RATIO ? away : "neutral";
  // An empty span is "none estimated", never "$0": this is a model's
  // estimate, and a printed zero would read as a measured one.
  const detail =
    onPathUsd === 0
      ? `No estimated liquidation levels sit between the entry and the target, against an estimated ${formatLiquidationUsd(behindUsd)} the same distance the other way.`
      : `An estimated ${formatLiquidationUsd(onPathUsd)} of liquidation levels sits between the entry and the target, against ${
          behindUsd === 0 ? "none estimated" : formatLiquidationUsd(behindUsd)
        } the same distance the other way.`;
  return { lean, onPathUsd, behindUsd, detail };
}

/** The path a TICKET hands to readMarket, or undefined when there is none to
 *  read. A target only makes a path when it is on the ticket's own side of
 *  the entry: above it for a buy, below it for a sell. A target on the wrong
 *  side (a dropped digit, or one still being typed) is not a path, and the
 *  whole-window reading stands. The stop loss is not a parameter on purpose. */
export function pathForTicket(
  side: "buy" | "sell",
  entry: number | null | undefined,
  target: number | null | undefined
): { entry: number; target: number } | undefined {
  if (entry == null || target == null || !Number.isFinite(entry) || !Number.isFinite(target) || entry <= 0 || target <= 0) return undefined;
  if (side === "buy" ? target <= entry : target >= entry) return undefined;
  return { entry, target };
}

export function readMarket(input: {
  bars: Bar[];
  liquidation: LiquidationMap | null;
  detections: Detection[] | null;
  /** Prediction-market odds. Omitted or null: that signal has no data and
   *  carries nothing; every other signal is unaffected. */
  predictions?: PredictionFeed | null;
  /** The crypto Fear and Greed index. Omitted or null: that signal has no
   *  data and carries nothing; every other signal is unaffected. */
  fearGreed?: FearGreed | null;
  /** The ticket's entry and, when the user has typed one, its target. With a
   *  target the liquidation signal is measured along that path; without one
   *  (or when omitted) it is the whole-window reading. A stop is deliberately
   *  not part of this: it is risk management, not a market signal. */
  path?: { entry: number; target: number | null };
}): MarketRead {
  const closes = input.bars.map((b) => b.close);
  const e21 = last(ema(closes, 21));
  const e50 = last(ema(closes, 50));
  const m = macd(closes);
  const hist = last(m.map((p) => p.hist));
  const r = last(rsi(closes, 14));
  const liq = input.liquidation;
  const levelTrend = e21 != null && e50 != null && Math.abs(e21 - e50) <= Math.abs(e50) * 1e-6;
  // The strongest pattern on the chart speaks for the pattern signal. One
  // that is still forming has not met its confirming close, so it is named
  // and carries no lean.
  const isForming = (d: Detection) => (d as { state?: string }).state === "forming";
  const sentiment = readSentiment(input.predictions);
  const mood = readFearGreedSignal(input.fearGreed);
  const onPath =
    liq != null && input.path != null && input.path.target != null
      ? readLiquidationPath(liq, { entry: input.path.entry, target: input.path.target })
      : null;
  const pattern = (input.detections ?? [])
    .filter((d) => d.outline.length > 0)
    .sort((a, b) => b.confidence - a.confidence)[0];

  const factors: ReadFactor[] = [
    {
      key: "liquidation",
      label: "Liquidation levels",
      weight: READ_WEIGHTS.liquidation,
      estimated: true,
      // The larger pool is where forced orders would be largest. A heavier
      // LONG pool sits below price, so the lean is down, and the reverse.
      // With an entry and a target the same estimate is read along that path
      // instead (readLiquidationPath).
      lean: liq == null ? null : onPath ? onPath.lean : liq.heavier === "long" ? "down" : liq.heavier === "short" ? "up" : "neutral",
      detail:
        liq == null
          ? "No estimate for this market."
          : onPath
            ? onPath.detail
          : // The same plain sentence the liquidation card prints, so the
            // two never word one estimate two ways. The read's own noise band
            // (HEAVIER_RATIO) is wider than the sentence's, and the lean above
            // is decided by it: inside it the words say even, or a figure
            // would name a lean the signal does not take.
            // The full stop matches every other signal's detail line.
            `${liq.heavier === "balanced" ? LIQUIDATION_EVEN_SENTENCE : (liquidationBiasSentence(liq) ?? LIQUIDATION_EVEN_SENTENCE)}.`,
    },
    {
      key: "feargreed",
      label: "Fear and Greed",
      weight: READ_WEIGHTS.feargreed,
      // A published index, measured by its publisher, not a Sigma estimate:
      // tagged with its source instead of "est.". The publisher's terms ask
      // for the credit right beside the number.
      source: "via Alternative.me",
      lean: mood.lean,
      detail: mood.detail,
    },
    {
      key: "trend",
      label: "Trend (21 / 50 EMA)",
      weight: READ_WEIGHTS.trend,
      lean: e21 == null || e50 == null ? null : levelTrend ? "neutral" : e21 > e50 ? "up" : "down",
      detail:
        e21 == null || e50 == null
          ? "Needs 50 candles."
          : levelTrend
            ? "The 21 and 50 EMA are level."
            : `The 21 EMA is ${e21 > e50 ? "above" : "below"} the 50 EMA.`,
    },
    {
      key: "macd",
      label: "MACD",
      weight: READ_WEIGHTS.macd,
      lean: hist == null ? null : hist > 0 ? "up" : hist < 0 ? "down" : "neutral",
      detail:
        hist == null
          ? "Needs 35 candles."
          : hist === 0
            ? "The MACD line is on its signal line."
            : `The MACD line is ${hist > 0 ? "above" : "below"} its signal line.`,
    },
    {
      key: "pattern",
      label: "Chart pattern",
      weight: READ_WEIGHTS.pattern,
      lean:
        input.detections == null
          ? null
          : pattern && !isForming(pattern)
            ? pattern.bias === "bullish"
              ? "up"
              : "down"
            : "neutral",
      detail:
        input.detections == null
          ? "Not checked — needs 60 closed candles."
          : pattern
            ? `${isForming(pattern) ? "Still forming, not confirmed. " : ""}${pattern.why[0] ?? "A pattern was detected."}`
            : "No pattern meets the rules on this chart.",
    },
    {
      key: "sentiment",
      label: "Prediction markets",
      weight: READ_WEIGHTS.sentiment,
      // Traded odds, not a model: tagged with its source instead of "est.".
      source: "via Polymarket",
      lean: sentiment.lean,
      detail: sentiment.detail,
    },
    {
      key: "rsi",
      label: "RSI (14)",
      weight: READ_WEIGHTS.rsi,
      // Momentum reading: above 50 leans up, below leans down. The stretched
      // zones are named in the detail and do not flip the lean.
      lean: r == null ? null : r > 55 ? "up" : r < 45 ? "down" : "neutral",
      detail:
        r == null
          ? "Needs 15 candles."
          : `RSI is ${fix(r, 0)}${r >= RSI_HIGH ? `, above ${RSI_HIGH} (historically stretched)` : r <= RSI_LOW ? `, below ${RSI_LOW} (historically stretched)` : ""}.`,
    },
  ];

  const known = factors.filter((f) => f.lean != null);
  const coverage = known.reduce((s, f) => s + f.weight, 0);
  const signed = known.reduce((s, f) => s + (f.lean === "up" ? f.weight : f.lean === "down" ? -f.weight : 0), 0);
  // Scored against the signals that had data, so a missing source does not
  // drag the read toward mixed.
  const score = coverage > 0 ? Math.round((signed / coverage) * 100) : 0;
  const lean: Lean = score >= READ_MIXED_BAND ? "up" : score <= -READ_MIXED_BAND ? "down" : "neutral";
  return {
    factors,
    score,
    lean,
    coverage,
    headline:
      coverage === 0
        ? "No market signals yet"
        : lean === "up"
          ? "Signals lean up"
          : lean === "down"
            ? "Signals lean down"
            : "Signals are mixed",
  };
}

export const CONFLUENCE_DEFINITION =
  "How much of the weighted signal set agrees with the side on your ticket. Not a win probability and not a forecast.";

/** At or above this the confluence score is drawn green; at or below
 *  CONFLUENCE_LOW, rose; between them, neutral grey. */
export const CONFLUENCE_HIGH = 60;
export const CONFLUENCE_LOW = 40;

export interface Confluence {
  /** 0–100, or null when no signal has data. */
  score: number | null;
  /** Weight of the signals leaning the ticket's way. */
  withSide: number;
  /** Weight of the signals leaning the other way. */
  against: number;
  /** Weight of the signals that have data and lean neither way. */
  neutral: number;
  /** withSide + against + neutral: the weight that had data. */
  coverage: number;
}

/** THE CONFLUENCE SCORE: the market read measured against a ticket's side.
 *  Over the signals that have data (lean !== null):
 *    withSide = weight leaning the ticket's way (up for a buy, down for a sell)
 *    against  = weight leaning the other way
 *    neutral  = weight leaning neither way
 *    score    = round(100 × (withSide + 0.5 × neutral) / (withSide + against + neutral))
 *  So every signal agreeing reads 100, every one opposing reads 0, and an
 *  even split or an all-neutral read is 50. A signal with no data is left out
 *  of both halves, so a missing source cannot pull the figure either way.
 *  ROUNDING: an exact half rounds TOWARD 50 (2.5 → 3, 97.5 → 97), so a buy
 *  and a sell on the same read always sum to exactly 100; rounding both
 *  halves up would print 3 and 98. Done on whole numbers (the weights are
 *  integers) so no float can land a hair either side of the half.
 *  It takes the read and the side and NOTHING else from the ticket: the size
 *  and the stop loss cannot move it (they belong to the risk checks). */
export function confluenceFor(read: MarketRead, side: "buy" | "sell"): Confluence {
  const want: Lean = side === "buy" ? "up" : "down";
  let withSide = 0;
  let against = 0;
  let neutral = 0;
  for (const f of read.factors) {
    if (f.lean == null) continue;
    if (f.lean === "neutral") neutral += f.weight;
    else if (f.lean === want) withSide += f.weight;
    else against += f.weight;
  }
  const coverage = withSide + against + neutral;
  // score = num / den, with num and den whole numbers.
  const num = 100 * (2 * withSide + neutral);
  const den = 2 * coverage;
  const score =
    coverage > 0 ? (withSide > against ? Math.ceil((2 * num - den) / (2 * den)) : Math.floor((2 * num + den) / (2 * den))) : null;
  return { score, withSide, against, neutral, coverage };
}
