// Shared shapes of the Confidence score (founder, 2026-11-28). Pure types:
// the detectors, the scorer, the chart overlay and the hover read all import
// from here, so producer and drawer agree on units.
//
// UNITS: prices are quote currency (USD). Candle and overlay times are unix
// SECONDS (the chart's bar times). Wall-clock times (a prediction market's
// close) are epoch MILLISECONDS and say so.
//
// SIGN: a Strength is −1 … +1 with + bullish and − bearish, 0 neither. A
// signal with no data is `null`, never 0: no data is left out of the score,
// while 0 is a reading that leans neither way.
import type { PricePoint } from "../types";
import type { ConfidenceTf, HigherTf } from "./timeframes";

export type Side = "buy" | "sell";
export type Strength = number;

/** A strength's direction in words, for the lists. ±0.15 is the dead band. */
export type Lean = "up" | "down" | "neutral";

// ── Trend ────────────────────────────────────────────────────────────────

/** Swing structure from the zigzag pivots of the score's own candles. */
export interface StructureRead {
  strength: Strength | null;
  /** "up" = higher highs and higher lows; "down" = lower highs and lower
   *  lows; "range" = neither; "turning-up" / "turning-down" = the last trend
   *  just broke (a close through its last swing): trend is your friend until
   *  it ends. */
  state: "up" | "down" | "range" | "turning-up" | "turning-down" | null;
  detail: string;
  /** The last two swing highs and lows the call was made on, oldest first. */
  highs: PricePoint[];
  lows: PricePoint[];
}

export interface EmaRead {
  strength: Strength | null;
  e21: number | null;
  e50: number | null;
  detail: string;
}

export interface TrendRead {
  structure: StructureRead;
  ema: EmaRead;
  /** Combined by the timeframe's split (TF_WEIGHTS structure : ema), or the
   *  one that has data. Null when neither has. */
  strength: Strength | null;
  /** strength above +0.25 = up, below −0.25 = down, else flat. */
  direction: "up" | "down" | "flat" | null;
}

// ── Higher-timeframe support and resistance ─────────────────────────────

export interface Level {
  price: number;
  kind: "support" | "resistance";
  /** How many higher-timeframe pivots sit in this level's band. */
  touches: number;
  /** Unix seconds of the newest pivot in it. */
  lastTime: number;
}

export interface LevelsRead {
  /** The higher timeframe the levels were read on. */
  tf: HigherTf;
  /** The nearest significant level below / above the reference price. */
  support: Level | null;
  resistance: Level | null;
  /** Where the reference price sits: within `band` of a level, or between. */
  location: "support" | "resistance" | "mid";
  /** The "at a level" distance, in price units (half a higher-timeframe ATR,
   *  never under 0.25% of price). */
  band: number;
}

// ── Events and detectors ─────────────────────────────────────────────────

/** RSI divergence. Bullish: price makes a lower low while RSI makes a higher
 *  low. Bearish: price makes a higher high while RSI makes a lower high. */
export interface Divergence {
  kind: "bullish" | "bearish";
  from: { time: number; price: number; rsi: number };
  to: { time: number; price: number; rsi: number };
  detail: string;
}

export interface VolumeRead {
  strength: Strength | null;
  /** The last closed candles' volume against the longer average: high
   *  ≥ 1.3×, low < 0.8×, medium between. Descriptive only: the Fibonacci
   *  entry zone is picked by the IMPULSE's own volume (fib.ts impulseRegime,
   *  FIB_RULES), never by this. */
  regime: "high" | "medium" | "low" | null;
  /** spike = a volume extreme (a trend-shift warning); bounce-trap = price up
   *  on fading volume; breakdown-trap = price down on fading volume;
   *  confirm-up / confirm-down = price and volume rising together. */
  event: "spike" | "bounce-trap" | "breakdown-trap" | "confirm-up" | "confirm-down" | null;
  /** The warning sentence for a spike or a trap, else null. */
  warning: string | null;
  /** Last closed candle's volume / the average before it. */
  ratio: number | null;
  detail: string;
}

/** LIQUIDITY SWEEP ORDER BLOCK. A candle whose wick takes a swing level's
 *  liquidity and closes back on its own side without going through. Among
 *  the candles sweeping the same level, the one with the longest wick into
 *  it is the signal candle; its whole range (body and wick) is the zone.
 *  Price coming back into the zone is the entry trigger; the stop sits just
 *  beyond the wick's extreme. */
export interface LsobZone {
  id: string;
  bias: "bullish" | "bearish";
  /** The signal candle's time (unix seconds): the rectangle's left edge. */
  time: number;
  low: number;
  high: number;
  /** The swing level whose liquidity the wick took. */
  swept: number;
  /** Just beyond the wick's extreme. */
  stop: number;
  /** waiting = price left the zone and has not come back; triggered = it
   *  came back into the zone (the entry trigger). A sweep that price has not
   *  left yet is not a block, and a close through the stop side cancels one:
   *  neither is returned. */
  state: "waiting" | "triggered";
  /** Unix seconds of the first candle back in the zone, when triggered. */
  triggeredAt: number | null;
}

export const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786, 0.882, 0.941] as const;

/** Fibonacci retracement of the active trend's last impulse. */
export interface FibRead {
  direction: "up" | "down";
  /** The impulse's start and end (a low then a high in an uptrend). */
  from: PricePoint;
  to: PricePoint;
  levels: { ratio: number; price: number }[];
  /** The impulse's own volume against the candles before it (fib.ts
   *  impulseRegime): what picks the zone. */
  regime: "high" | "medium" | "low";
  /** The entry zone the market's volume calls for: 0.382 in a fast,
   *  high-volume trend; 0.5 in a strong trend on heavy volume; 0.5–0.786 on
   *  medium volume; 0.882–0.941 on low volume. */
  zone: { ratios: number[]; low: number; high: number; why: string };
}

// ── Prediction markets ───────────────────────────────────────────────────

/** One prediction market, normalised across venues. */
export interface BoardMarket {
  id: string;
  venue: "polymarket" | "kalshi";
  question: string;
  /** The asset the market is about, as the board's correlation table names
   *  it: "BTC", "ETH", "SOL", "ALTS", "NDX", "SPX", "NVDA", … */
  asset: string;
  /** "crypto" or "tech" (equities, indices, tech names). */
  group: "crypto" | "tech";
  /** The market's own implied probability that the asset goes UP (or ends
   *  above its strike), 0..1. */
  upProbability: number;
  /** How the market reads as a direction: "updown" markets read the up
   *  probability itself (2p − 1); "strike" markets read their odds against a
   *  flat market's at today's spot, net of time (macro/predictionBoard.ts
   *  strikeDirection), never the day change of their odds. */
  shape: "updown" | "strike";
  /** Change of the up probability over the venue's last day, in points, when
   *  the venue gives one. */
  changePts24h: number | null;
  /** −1 … +1: what this market says about its asset's direction. */
  direction: Strength;
  volume24hUsd: number | null;
  /** Epoch MILLISECONDS. */
  closesAt: number;
  url: string;
  /** OPTIONAL (added by predictionBoard.ts): a strike market's own YES price,
   *  0..1, the odds its question is asked in. Equals upProbability for an
   *  "above" market and 1 − upProbability for a "below" one. Absent on
   *  up/down markets. */
  yesProbability?: number;
}

/** The board as the server sends it for one traded coin and timeframe. */
export interface PredictionBoard {
  coin: string;
  tf: ConfidenceTf;
  /** The traded coin's group, and the asset its correlation is read as. */
  asset: string;
  /** Ranked by weight (correlation × horizon fit × liquidity), then by the
   *  soonest close: resolution proximity and correlation strength together. */
  markets: (BoardMarket & {
    /** Correlation of the market's asset with the traded coin, SIGNED −1..1:
     *  an asset that moves against the coin counts the other way (direction
     *  × sign(correlation); the weight uses |correlation|). */
    correlation: number;
    /** How well the resolution time fits the timeframe, 0..1. */
    horizonFit: number;
    /** correlation × horizonFit × liquidity: its share of the signal. */
    weight: number;
  })[];
  /** Σ weight × direction / Σ weight, or null with no qualifying market. */
  strength: Strength | null;
  /** How many markets were scanned on each venue, and which venues failed. */
  scanned: { polymarket: number; kalshi: number };
  errors: string[];
  /** Epoch ms the venues were read. */
  asOf: number;
  /** True when this is the last good board kept through a failed read. */
  stale?: boolean;
  /** Some venue or its odds did not answer: with no market on the board,
   *  that is odds that could not be read, never an empty horizon. (A line
   *  in `errors` alone can be about the reading, e.g. spot or candles.) */
  unread?: boolean;
  /** The server was still reading the venues when its wait ran out. Nothing
   *  failed; the read goes on into its cache, so the client asks again
   *  within seconds and treats this as still loading. */
  pending?: boolean;
  /** Epoch ms on the SERVER's clock when the request was received. With
   *  `servedAt` and the browser's own two stamps, the client reads the offset
   *  between its clock and the server's (confidence/board.ts estimateSkew)
   *  and judges which markets are still open on the server's clock, never on
   *  a browser clock that may be set wrong. */
  receivedAt?: number;
  /** Epoch ms on the SERVER's clock when the board was sent (see
   *  `receivedAt`). */
  servedAt?: number;
}

// ── What the chart draws ─────────────────────────────────────────────────

export type ConfidenceOverlay =
  /** A liquidity sweep order block: a rectangle from the signal candle to the
   *  chart's right edge, with the stop drawn as a dashed line under (bullish)
   *  or over (bearish) it. */
  | {
      kind: "lsob";
      id: string;
      bias: "bullish" | "bearish";
      fromTime: number;
      low: number;
      high: number;
      stop: number;
      state: "waiting" | "triggered";
      label: string;
    }
  /** Connected lines (head and shoulders, cup and handle). */
  | { kind: "lines"; id: string; bias: "bullish" | "bearish"; label: string; lines: PricePoint[][] }
  /** Horizontal markers at a price between two times (double top / bottom:
   *  one at the peaks, one at the neckline). */
  | {
      kind: "markers";
      id: string;
      bias: "bullish" | "bearish";
      label: string;
      marks: { price: number; fromTime: number; toTime: number; label: string }[];
    }
  /** The higher-timeframe support and resistance the score reads (levels.ts),
   *  as horizontal lines across the chart, named for their timeframe. */
  | {
      kind: "levels";
      id: string;
      /** "4H", "1W": the timeframe the levels were found on. */
      tf: string;
      support: number | null;
      resistance: number | null;
    }
  /** Fibonacci levels: horizontal lines from the impulse's start to the
   *  chart's right edge, the entry zone's lines emphasised. */
  | {
      kind: "fib";
      id: string;
      direction: "up" | "down";
      fromTime: number;
      levels: { ratio: number; price: number; inZone: boolean }[];
      zoneLabel: string;
    };
