// The market read: five independent signals about the MARKET (not the
// ticket), each leaning up, down or neither, combined by weight into one
// description of current conditions. Liquidation levels carry the most
// weight. It describes; it never proposes a trade, and it is not a forecast.
//
// It is separate from the seven-check confidence figure, which grades the
// user's own risk plan. Nothing here changes PASS / NO TRADE.
import type { Bar, Detection } from "../types";
import type { LiquidationMap } from "./analysisTypes";
import { ema, last, macd, rsi } from "./indicators";

export type Lean = "up" | "down" | "neutral";

export interface ReadFactor {
  key: "liquidation" | "trend" | "macd" | "pattern" | "rsi";
  label: string;
  /** Share of the read this signal carries. The five sum to 100. */
  weight: number;
  /** null = no data for this signal on this surface; it carries nothing. */
  lean: Lean | null;
  detail: string;
  /** True for anything modelled rather than measured. */
  estimated?: boolean;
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

/** Liquidation levels are the heaviest single signal by design. */
export const READ_WEIGHTS = { liquidation: 40, trend: 20, macd: 15, pattern: 15, rsi: 10 } as const;
/** Below this absolute score the read is called mixed. */
export const READ_MIXED_BAND = 20;
export const RSI_HIGH = 70;
export const RSI_LOW = 30;

export const READ_DEFINITION =
  "Five market signals combined with fixed weights: liquidation estimate 40, trend 20, MACD 15, chart pattern 15, RSI 10. The weights are a design choice, not a measured edge. A description of current conditions, not a forecast and not a trade call.";

const fix = (n: number, d = 1) => n.toFixed(d);

export function readMarket(input: {
  bars: Bar[];
  liquidation: LiquidationMap | null;
  detections: Detection[] | null;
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
