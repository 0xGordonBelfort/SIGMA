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
// market.
//
// It is separate from the seven-check confidence figure, which grades the
// user's own risk plan. Nothing here changes PASS / NO TRADE.
import type { Bar, Detection } from "../types";
import type { FearGreed, LiquidationMap, PredictionFeed, PredictionMarket } from "./analysisTypes";
import { ema, last, macd, rsi } from "./indicators";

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
/** Fear and Greed (0–100) above this leans up, as greed. */
export const FEAR_GREED_UP = 55;
/** Fear and Greed below this leans down, as fear. */
export const FEAR_GREED_DOWN = 45;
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
  "Seven market signals combined with fixed weights: liquidation estimate 30, Fear and Greed 20, trend 15, MACD 10, chart pattern 10, prediction markets 10, RSI 5. The weights are a design choice, not a measured edge. A description of current conditions, not a forecast and not a trade call.";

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

/** The Fear and Greed signal. The index is read as a sentiment gauge: above
 *  FEAR_GREED_UP (55) leans up (greed), below FEAR_GREED_DOWN (45) leans
 *  down (fear), 45–55 is neutral. At 75 or above and at 25 or below the
 *  detail adds that the reading is historically stretched; that does NOT
 *  flip the lean, the same treatment the RSI signal gets. `lean` is null
 *  when the index is absent or not a number from 0 to 100 — no data, which
 *  is not the same as neutral. */
export function readFearGreedSignal(fearGreed: FearGreed | null | undefined): { lean: Lean | null; detail: string } {
  if (fearGreed == null || !Number.isFinite(fearGreed.value) || fearGreed.value < 0 || fearGreed.value > 100) {
    return { lean: null, detail: "Fear and Greed is not connected on this surface." };
  }
  // Rounded once, so the lean and the number in the sentence can never
  // disagree (44.6 would otherwise lean down while the text says 45).
  const v = Math.round(fearGreed.value);
  const stretched = v >= FEAR_GREED_STRETCHED_HIGH || v <= FEAR_GREED_STRETCHED_LOW;
  return {
    lean: v > FEAR_GREED_UP ? "up" : v < FEAR_GREED_DOWN ? "down" : "neutral",
    detail: `Fear and Greed is ${fix(v, 0)} (${fearGreed.label})${stretched ? ", historically stretched" : ""}.`,
  };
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
      lean: liq == null ? null : liq.heavier === "long" ? "down" : liq.heavier === "short" ? "up" : "neutral",
      detail:
        liq == null
          ? "No estimate for this market."
          : liq.heavier === "balanced"
            ? "Estimated liquidation pools above and below price are similar in size."
            : `The larger estimated liquidation pool sits ${liq.heavier === "long" ? "below" : "above"} price${
                liq.ratio != null ? `, about ${fix(liq.ratio)}× the other side` : ""
              }.`,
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
