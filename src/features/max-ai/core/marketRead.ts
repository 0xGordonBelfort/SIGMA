// THE MARKET READ AND THE CONFIDENCE SCORE (founder's master pass,
// 2026-11-28; supersedes the seven-signal Confluence read).
//
// One timeframe — the one the trader picks beside the wheel — is the master
// switch (confidence/timeframes.ts). On it:
//   • TREND carries half the read on every timeframe: swing structure plus the
//     21 and 50 EMAs (confidence/trend.ts). Trend is your friend until it ends.
//   • The other half splits across five signals, weighted per timeframe:
//     liquidation levels (cascade logic, confidence/liquidation.ts), Fear and
//     Greed (a V-shaped contrarian pull read against trend and higher-timeframe
//     support and resistance, confidence/fearGreed.ts), chart patterns (the
//     pattern detector plus liquidity sweep order blocks and the Fibonacci
//     entry zone), prediction markets (Polymarket and Kalshi, filtered by the
//     coin's correlation and the timeframe's horizon, macro/predictionBoard.ts)
//     and volume (spikes, traps, confirmation, confidence/volume.ts).
//   • RSI DIVERGENCE is an event, not a weight: present and on the trade's
//     side it adds a flat bonus to the score; absent or against, nothing.
//   • MACD and raw RSI are no longer read.
// Every signal is a strength from −1 (bearish) to +1 (bullish), or null for
// no data. No data is left out (its weight goes to the signals that have
// data, inside its own half); a reading that leans neither way is 0.
//
// TWO READS. The market's own read (the BULLISH / BEARISH badge, Signal
// metrics) is taken at the last closed price with no ticket in it. The wheel's
// read is taken at the ticket's ENTRY and side: whether the entry sits in a
// sweep block, in the Fibonacci zone or at (or beyond) the liquidity hunt
// depends on where the order is, so those three comparisons are made at the
// entry. Everything that describes the MARKET stays at the market's price in
// both reads: the higher-timeframe levels, so the hunt target and Fear and
// Greed's location are the same whatever the ticket holds (a limit order
// placed into a pool must not move the pool's level).
// Nothing from the ticket's size or stop loss is an input: they are risk
// management (the seven checks), never a market signal.
//
// It describes; it never proposes a trade, and it is not a forecast.
import type { Bar, Detection } from "../types";
import type { FearGreed, LiquidationMap } from "./analysisTypes";
import { findDivergence, divergenceBonus } from "../confidence/divergence";
import { readFearGreed } from "../confidence/fearGreed";
import { readFib } from "../confidence/fib";
import { readLevels } from "../confidence/levels";
import { readLiquidations, type HuntTarget } from "../confidence/liquidation";
import { findLsobs, lsobAt } from "../confidence/lsob";
import { buildOverlays } from "../confidence/overlays";
import { readTrend } from "../confidence/trend";
import { readVolume } from "../confidence/volume";
import {
  DEFAULT_CONFIDENCE_TF,
  DIVERGENCE_BONUS,
  FLEX_WEIGHT,
  HIGHER_TF,
  TF_LABEL,
  TF_WEIGHTS,
  TREND_WEIGHT,
  type ConfidenceTf,
} from "../confidence/timeframes";
import type {
  ConfidenceOverlay,
  Divergence,
  FibRead,
  Lean,
  LevelsRead,
  LsobZone,
  PredictionBoard,
  Side,
  TrendRead,
  VolumeRead,
} from "../confidence/types";

export type { Lean };

export interface ReadFactor {
  key: "trend" | "liquidation" | "feargreed" | "pattern" | "predictions" | "volume";
  label: string;
  /** This timeframe's weight. Trend is 50; the other five sum to 50. */
  weight: number;
  /** −1 (bearish) … +1 (bullish); null = no data, carries nothing. */
  strength: number | null;
  /** The strength in words (±LEAN_DEAD_BAND is neutral). */
  lean: Lean | null;
  detail: string;
  /** True for anything modelled rather than measured. */
  estimated?: boolean;
  /** Where an outside reading comes from ("via Alternative.me"). */
  source?: string;
  /** A warning the signal raised (a volume spike or trap), else absent. */
  warning?: string;
}

export interface MarketRead {
  timeframe: ConfidenceTf;
  /** Trend first, then the five weighted by this timeframe, heaviest first. */
  factors: ReadFactor[];
  /** The RSI divergence event, when one is present. */
  divergence: Divergence | null;
  /** −100 (every weighted signal fully bearish) … +100. The divergence bonus
   *  is not in it: that belongs to a side (confidenceFor). */
  score: number;
  lean: Lean;
  /** Weight of the signals that had data, 0–100. */
  coverage: number;
  headline: string;
  /** Warnings worth saying first (volume spikes and traps). */
  warnings: string[];
  /** What the read stood on, for the hover read and the chart. */
  trend: TrendRead;
  /** The pattern detector's result (null = not checked). */
  detections: Detection[] | null;
  levels: LevelsRead | null;
  lsobs: LsobZone[];
  fib: FibRead | null;
  volume: VolumeRead;
  hunt: HuntTarget | null;
  /** The price the read was taken at (the entry, or the last close). */
  at: number | null;
  /** The market's price: the last close. */
  lastClose: number | null;
  /** True when `at` is a ticket's entry rather than the market's price. */
  atEntry: boolean;
  /** What the chart draws once the score has run. */
  overlays: ConfidenceOverlay[];
}

/** Below this absolute score the market read is called mixed. */
export const READ_MIXED_BAND = 20;
/** A strength inside ±this is "neutral" in the lists. */
export const LEAN_DEAD_BAND = 0.15;

export const READ_DEFINITION =
  "Trend and the 21 / 50 EMAs carry half the read on every timeframe. Liquidation levels, Fear and Greed, chart patterns, prediction markets and volume share the other half, weighted by the selected timeframe. An RSI divergence on the trade's side adds a flat bonus. The weights are a design choice, not a measured edge. A description of current conditions, not a forecast and not a trade call.";

export const leanOf = (s: number | null): Lean | null =>
  s == null ? null : s > LEAN_DEAD_BAND ? "up" : s < -LEAN_DEAD_BAND ? "down" : "neutral";

const clamp1 = (n: number) => Math.max(-1, Math.min(1, n));
const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));

export interface ReadInput {
  /** CLOSED candles of the Confidence timeframe, oldest first. */
  bars: Bar[];
  /** The Confidence timeframe. Omitted: 1h (the previews). */
  timeframe?: ConfidenceTf;
  /** CLOSED candles of the higher timeframe (HIGHER_TF), for support and
   *  resistance. Omitted or null: Fear and Greed reads price as between
   *  levels, and the hunt looks anywhere within reach. */
  htfBars?: Bar[] | null;
  liquidation: LiquidationMap | null;
  /** The pattern detector's result on the same candles; null = not checked
   *  (too few candles). */
  detections: Detection[] | null;
  predictions?: PredictionBoard | null;
  /** The board's read state on a surface that polls it: with no board,
   *  "loading" is said as such, never as "not connected". */
  predictionsState?: "loading" | "ready" | "error";
  fearGreed?: FearGreed | null;
  /** The ticket's side and entry: the wheel's read. Omitted: the market's
   *  own read at the last close. */
  entry?: { side: Side; price: number };
}

/** The chart-pattern signal at a price: the strongest confirmed pattern, a
 *  sweep block the price is back in, and the Fibonacci entry zone, summed and
 *  held to ±1. Forming patterns are named and carry nothing. */
function readPatternSignal(
  detections: Detection[] | null,
  lsobs: LsobZone[],
  fib: FibRead | null,
  price: number | null,
  atEntry: boolean
): { strength: number | null; detail: string } {
  // The pattern detector needs 60 closed candles; sweep blocks and the
  // Fibonacci zone need fewer, so a young market can still have this signal.
  if (detections == null && lsobs.length === 0 && fib == null) return { strength: null, detail: "Not checked — needs 60 closed candles." };
  const parts: string[] = [];
  let s = 0;
  const isForming = (d: Detection) => (d as { state?: string }).state === "forming";
  const shaped = (detections ?? []).filter((d) => d.outline.length > 0).sort((a, b) => b.confidence - a.confidence);
  const confirmed = shaped.find((d) => !isForming(d));
  if (confirmed) {
    s += (confirmed.bias === "bullish" ? 1 : -1) * confirmed.confidence;
    parts.push(confirmed.why[0] ?? "A pattern was confirmed.");
  } else if (shaped[0]) parts.push(`Still forming, not confirmed: ${shaped[0].why[0] ?? "a pattern"}`);
  if (price != null) {
    const zone = lsobAt(lsobs, price);
    if (zone) {
      s += zone.bias === "bullish" ? 0.8 : -0.8;
      parts.push(
        atEntry
          ? `This entry sits in a ${zone.bias} liquidity sweep order block (${fmt(zone.low)}–${fmt(zone.high)}), where a return of price is the entry trigger; its stop sits beyond the wick at ${fmt(zone.stop)}.`
          : `Price is back in a ${zone.bias} liquidity sweep order block (${fmt(zone.low)}–${fmt(zone.high)}), the entry trigger; its stop sits beyond the wick at ${fmt(zone.stop)}.`
      );
    }
    if (fib && price >= fib.zone.low && price <= fib.zone.high) {
      s += fib.direction === "up" ? 0.6 : -0.6;
      parts.push(`${atEntry ? "This entry is" : "Price is"} in the Fibonacci entry zone of the ${fib.direction === "up" ? "uptrend" : "downtrend"}. ${fib.zone.why}`);
    }
  }
  if (parts.length === 0) return { strength: 0, detail: "No confirmed pattern, sweep block or Fibonacci entry zone at this price." };
  return { strength: clamp1(s), detail: parts.join(" ") };
}

function readPredictionSignal(
  board: PredictionBoard | null | undefined,
  state: ReadInput["predictionsState"]
): { strength: number | null; detail: string } {
  // The same words as the strip (PredictionBoardStrip) for the same case.
  if (board == null)
    return {
      strength: null,
      detail:
        state === "loading"
          ? "Prediction markets are still being read."
          : state === "error"
            ? "Prediction markets are not connected right now."
            : "Prediction markets are not connected on this surface.",
    };
  // The server was still reading the venues (after the hook's re-asks).
  if (board.markets.length === 0 && board.pending === true) return { strength: null, detail: "Prediction markets are still being read." };
  // An empty board whose venue or odds did not answer is not an empty
  // horizon (with nothing scanned, the venue itself is not connected).
  if (board.markets.length === 0 && board.unread === true)
    return {
      strength: null,
      detail:
        board.scanned.polymarket + board.scanned.kalshi === 0
          ? "Prediction markets are not connected right now."
          : "Prediction-market odds could not be read right now.",
    };
  const top = board.markets[0];
  if (!top || board.strength == null)
    return { strength: null, detail: "No crypto or tech prediction market resolves inside this timeframe's horizon." };
  const pct = Math.round(top.upProbability * 100);
  const venue = top.venue === "kalshi" ? "Kalshi" : "Polymarket";
  const n = `${board.markets.length} market${board.markets.length === 1 ? "" : "s"}`;
  // Held through a re-read (every market of the board having just left): the
  // last board's reading, named as such, never as markets in range now.
  const which = state === "loading" && board.stale ? `The last board's ${n}, while it is re-read.` : `${n} in range.`;
  return {
    strength: board.strength,
    detail: `${which} The heaviest: “${top.question}” on ${venue} at ${pct}% for up (${top.asset}, correlation ${top.correlation.toFixed(2)}).`,
  };
}

export function readMarket(input: ReadInput): MarketRead {
  const tf = input.timeframe ?? DEFAULT_CONFIDENCE_TF;
  const w = TF_WEIGHTS[tf];
  const bars = input.bars;
  const lastClose = bars.length > 0 ? bars[bars.length - 1].close : null;
  const atEntry = input.entry?.price != null && input.entry.price > 0;
  const at = atEntry ? input.entry!.price : lastClose;

  const trend = readTrend(bars, tf);
  const volume = readVolume(bars);
  // At the MARKET's price in both reads (see the header).
  const levels = lastClose != null ? readLevels(input.htfBars, HIGHER_TF[tf], lastClose) : null;
  const lsobs = findLsobs(bars);
  const fib = readFib(bars, trend, tf);
  const divergence = findDivergence(bars);
  const liq = readLiquidations(input.liquidation, tf, levels, input.entry);
  const fg = readFearGreed(input.fearGreed, trend, levels);
  const pattern = readPatternSignal(input.detections, lsobs, fib, at, atEntry);
  const preds = readPredictionSignal(input.predictions, input.predictionsState);

  const trendDetail =
    trend.strength == null
      ? `${trend.structure.detail} ${trend.ema.detail}`
      : [trend.structure.strength != null ? trend.structure.detail : null, trend.ema.strength != null ? trend.ema.detail : null]
          .filter(Boolean)
          .join(" ");
  const flex: ReadFactor[] = [
    {
      key: "liquidation",
      label: "Liquidation levels",
      weight: w.liquidation,
      strength: liq.strength,
      lean: leanOf(liq.strength),
      estimated: true,
      detail: liq.detail,
    },
    {
      key: "feargreed",
      label: "Fear and Greed",
      weight: w.feargreed,
      strength: fg.strength,
      lean: leanOf(fg.strength),
      // The publisher's terms ask for the credit beside the number.
      source: "via Alternative.me",
      detail: fg.detail,
    },
    { key: "pattern", label: "Chart patterns", weight: w.pattern, strength: pattern.strength, lean: leanOf(pattern.strength), detail: pattern.detail },
    {
      key: "predictions",
      label: "Prediction markets",
      weight: w.predictions,
      strength: preds.strength,
      lean: leanOf(preds.strength),
      // Kalshi is named only once the board has actually read it (it is off
      // until the founder switches it on: macro/predictionBoard.ts).
      source: (input.predictions?.scanned.kalshi ?? 0) > 0 ? "via Polymarket and Kalshi" : "via Polymarket",
      detail: preds.detail,
    },
    {
      key: "volume",
      label: "Volume",
      weight: w.volume,
      strength: volume.strength,
      lean: leanOf(volume.strength),
      detail: volume.detail,
      ...(volume.warning ? { warning: volume.warning } : {}),
    },
  ];
  // Heaviest first for this timeframe; ties keep the order above.
  flex.sort((a, b) => b.weight - a.weight);
  const factors: ReadFactor[] = [
    {
      key: "trend",
      label: "Trend + 21 / 50 EMA",
      weight: TREND_WEIGHT,
      strength: trend.strength,
      lean: leanOf(trend.strength),
      detail: trendDetail,
    },
    ...flex,
  ];

  const parts = halves(factors, 1);
  const coverage = (trend.strength != null ? TREND_WEIGHT : 0) + flex.filter((f) => f.strength != null).reduce((s, f) => s + f.weight, 0);
  const score = parts.trend == null ? 0 : Math.round(parts.trend + parts.flex);
  const lean: Lean = parts.trend == null ? "neutral" : score >= READ_MIXED_BAND ? "up" : score <= -READ_MIXED_BAND ? "down" : "neutral";
  const warnings = [volume.warning].filter((x): x is string => !!x);
  return {
    timeframe: tf,
    factors,
    divergence,
    score,
    lean,
    coverage,
    headline:
      parts.trend == null
        ? "No trend read yet"
        : lean === "up"
          ? `Signals lean up on the ${TF_LABEL[tf]}`
          : lean === "down"
            ? `Signals lean down on the ${TF_LABEL[tf]}`
            : `Signals are mixed on the ${TF_LABEL[tf]}`,
    warnings,
    trend,
    detections: input.detections,
    levels,
    lsobs,
    fib,
    volume,
    hunt: liq.hunt,
    at,
    lastClose,
    atEntry,
    overlays: buildOverlays({ detections: input.detections, lsobs, fib, levels }),
  };
}

/** The two halves for a direction (+1 = bullish, −1 = bearish), each in
 *  −50 … +50: trend × 50, and the flexible signals that have data re-weighted
 *  inside their own 50. `trend` is null when the trend has no data (then
 *  there is no score at all). */
function halves(factors: ReadFactor[], sign: 1 | -1): { trend: number | null; flex: number; flexWeight: number } {
  const t = factors.find((f) => f.key === "trend");
  const trend = t?.strength == null ? null : TREND_WEIGHT * sign * t.strength;
  let num = 0;
  let den = 0;
  for (const f of factors) {
    if (f.key === "trend" || f.strength == null) continue;
    num += f.weight * sign * f.strength;
    den += f.weight;
  }
  return { trend, flex: den > 0 ? (FLEX_WEIGHT * num) / den : 0, flexWeight: den };
}

export const CONFIDENCE_DEFINITION =
  "How much of the weighted signal set agrees with the side on your ticket, on the selected timeframe. Not a win probability and not a forecast.";

/** At or above this the Confidence score is drawn green; at or below
 *  CONFIDENCE_LOW, rose; between them, neutral grey. */
export const CONFIDENCE_HIGH = 60;
export const CONFIDENCE_LOW = 40;

export interface Confidence {
  /** 0–100, or null when the trend has no data (the trend is half the score
   *  and is never left out). */
  score: number | null;
  /** Points the RSI divergence added: DIVERGENCE_BONUS, less what the 100
   *  cap absorbed; 0 without one on this side. */
  bonus: number;
  /** The trend half for this side, −50 … +50. */
  trendPart: number | null;
  /** The flexible half for this side, −50 … +50. */
  flexPart: number;
  /** Weight of the signals that had data, 0–100. */
  coverage: number;
}

/** THE CONFIDENCE SCORE: the read measured against a ticket's side.
 *    score = round(50 + (trend half + flexible half) / 2) + divergence bonus,
 *  held to 0 … 100. Every signal fully with the side reads 100, every one
 *  fully against reads 0, and an all-neutral read is 50. It takes the read
 *  and the side and NOTHING else from the ticket: the size and the stop loss
 *  cannot move it (they belong to the risk checks). */
export function confidenceFor(read: MarketRead, side: Side): Confidence {
  const sign = side === "buy" ? 1 : -1;
  const parts = halves(read.factors, sign);
  if (parts.trend == null) return { score: null, bonus: 0, trendPart: null, flexPart: parts.flex, coverage: read.coverage };
  const raw = Math.max(0, Math.min(100, Math.round(50 + (parts.trend + parts.flex) / 2)));
  const score = Math.max(0, Math.min(100, raw + divergenceBonus(read.divergence, side, DIVERGENCE_BONUS)));
  return {
    score,
    // The points the divergence actually added: the 100 cap can absorb some.
    bonus: score - raw,
    trendPart: parts.trend,
    flexPart: parts.flex,
    coverage: read.coverage,
  };
}
