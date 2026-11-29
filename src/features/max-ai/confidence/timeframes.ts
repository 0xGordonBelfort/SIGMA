// THE CONFIDENCE TIMEFRAME: the master switch of the Confidence score
// (founder, 2026-11-28). The trader steps through five timeframes beside the
// Confidence wheel (one shown at a time, left and right arrows; the founder
// dropped 15M and 4H the same day); it decides which candles every signal
// reads, how the
// signals are weighted, which higher timeframe gives support and resistance,
// how large a liquidation pool has to be to mean anything, and how soon a
// prediction market has to resolve to count.
//
// Every number here is a BASELINE, not a measured edge. Mitchell and Shock
// refine them in follow-up passes, so they live in this one file, named and
// commented, and nothing else in the score hardcodes a timeframe.
//
// Two rules hold on every timeframe and are pinned by confidence.check.ts:
//   • TREND IS HALF THE SCORE. Trend structure plus the 21 and 50 EMAs carry
//     exactly 50 of the 100 weight on every timeframe ("trend is your friend
//     until it ends"). What shifts per timeframe is the split INSIDE that 50:
//     the four-hour leans on the EMAs, the daily and above on structure.
//   • THE OTHER 50 SPLITS ACROSS FIVE SIGNALS: liquidation levels, Fear and
//     Greed, chart patterns, prediction markets and volume. Five-minute leans
//     on momentum (volume) and liquidation clusters, daily and weekly on
//     prediction markets.
// RSI divergence is not weighted at all: it is an event that adds a flat bonus
// when it is present and on the trade's side (DIVERGENCE_BONUS).

/** The five timeframes, in the order the arrows step through them. The ids
 *  are the venue's own candle intervals ("1M" is one month; there is no
 *  one-minute choice here, so the label cannot be misread). */
export const CONFIDENCE_TFS = ["5m", "1h", "1d", "1w", "1M"] as const;
export type ConfidenceTf = (typeof CONFIDENCE_TFS)[number];

/** A reload starts here, like the chart (which starts on 1h). */
export const DEFAULT_CONFIDENCE_TF: ConfidenceTf = "1h";

export const isConfidenceTf = (v: unknown): v is ConfidenceTf =>
  typeof v === "string" && (CONFIDENCE_TFS as readonly string[]).includes(v);

/** The toggle's label, as the founder wrote them. */
export const TF_LABEL: Record<ConfidenceTf, string> = {
  "5m": "5M",
  "1h": "1H",
  "1d": "1D",
  "1w": "1W",
  "1M": "1M",
};

/** The timeframe in words, for sentences and accessible names. */
export const TF_WORDS: Record<ConfidenceTf, string> = {
  "5m": "5-minute",
  "1h": "1-hour",
  "1d": "daily",
  "1w": "weekly",
  "1M": "monthly",
};

/** One candle's length, ms. A month is counted as 30 days: only used to size
 *  a request and to decide whether the newest candle is still forming. */
export const TF_MS: Record<ConfidenceTf, number> = {
  "5m": 5 * 60_000,
  "1h": 3_600_000,
  "1d": 86_400_000,
  "1w": 7 * 86_400_000,
  "1M": 30 * 86_400_000,
};

/** The candle intervals support and resistance are read on. The four-hour is
 *  one of them although it is no longer a Confidence timeframe. */
export type HigherTf = "1h" | "4h" | "1d" | "1w" | "1M";

/** Where "the nearest significant higher-timeframe support and resistance"
 *  is read: roughly four to twelve times the trading timeframe. The monthly
 *  has nothing above it on the venue, so it reads its own candles. */
export const HIGHER_TF: Record<ConfidenceTf, HigherTf> = {
  "5m": "1h",
  "1h": "4h",
  "1d": "1w",
  "1w": "1M",
  "1M": "1M",
};

/** A higher timeframe's label, for the sentences that name a level. */
export const HTF_LABEL: Record<HigherTf, string> = {
  "1h": "1H",
  "4h": "4H",
  "1d": "1D",
  "1w": "1W",
  "1M": "1M",
};

/** How many candles the score asks for on its own timeframe (the chart's own
 *  count, so the two read the same candles when they share a timeframe), and
 *  on the higher one. Enough for the 50 EMA with room for swing structure;
 *  the venue returns fewer where the market is younger (HYPE has about two
 *  dozen monthly candles, xyz:NVDA about a dozen). */
export const TF_BARS = 240;
export const HTF_BARS = 240;

/** The weights, per timeframe. `structure` + `ema` = 50 (the trend half);
 *  the other five sum to 50. */
export interface TfWeights {
  /** Swing structure: higher highs and higher lows, or the reverse. */
  structure: number;
  /** The 21 and 50 EMAs. */
  ema: number;
  liquidation: number;
  feargreed: number;
  pattern: number;
  predictions: number;
  volume: number;
}

export const TREND_WEIGHT = 50;
export const FLEX_WEIGHT = 50;

export const TF_WEIGHTS: Record<ConfidenceTf, TfWeights> = {
  // Momentum and liquidation clusters lead the short end.
  "5m": { structure: 25, ema: 25, liquidation: 18, feargreed: 5, pattern: 7, predictions: 5, volume: 15 },
  "1h": { structure: 25, ema: 25, liquidation: 13, feargreed: 8, pattern: 11, predictions: 8, volume: 10 },
  // Trend and prediction markets lead the daily and above.
  "1d": { structure: 30, ema: 20, liquidation: 9, feargreed: 10, pattern: 12, predictions: 13, volume: 6 },
  "1w": { structure: 32, ema: 18, liquidation: 8, feargreed: 10, pattern: 11, predictions: 15, volume: 6 },
  "1M": { structure: 35, ema: 15, liquidation: 6, feargreed: 11, pattern: 10, predictions: 17, volume: 6 },
};

/** The five weighted signals of the flexible half, in one list. */
export const FLEX_KEYS = ["liquidation", "feargreed", "pattern", "predictions", "volume"] as const;
export type FlexKey = (typeof FLEX_KEYS)[number];

/** RSI divergence: a flat bonus, in score points, when a divergence is present
 *  and on the trade's side. Absent, or against the trade: nothing (it is
 *  never a deduction). */
export const DIVERGENCE_BONUS = 6;

/** LIQUIDATION CASCADE, per timeframe.
 *  reachPct — how far from price a pool can sit and still be hunted inside
 *    this timeframe's horizon (the liquidation map itself covers ±10%, so
 *    anything wider is the whole map).
 *  minUsd — the pool on the crowded side has to be at least this large to
 *    mean anything: $20M on the daily and $100M on the weekly (founder,
 *    2026-11-28); the rest are scaled from those two. */
export const TF_LIQUIDITY: Record<ConfidenceTf, { reachPct: number; minUsd: number }> = {
  "5m": { reachPct: 1.5, minUsd: 2_000_000 },
  "1h": { reachPct: 4, minUsd: 7_000_000 },
  "1d": { reachPct: 10, minUsd: 20_000_000 },
  "1w": { reachPct: 10, minUsd: 100_000_000 },
  "1M": { reachPct: 10, minUsd: 250_000_000 },
};

/** PREDICTION-MARKET HORIZON, per timeframe: STRICT timeframe correlation.
 *  A market counts only when it resolves between `minMs` and `maxMs` from now
 *  — a five-minute trade surfaces markets resolving essentially now, not days
 *  out, and a daily trade is not led by five-minute windows. It counts in
 *  full from `minMs` to `idealMs` and less and less from there to `maxMs`
 *  (macro/predictionBoard.ts horizonFit). The five-minute has no lower bound:
 *  anything resolving now is its horizon. */
export const TF_HORIZON: Record<ConfidenceTf, { minMs: number; idealMs: number; maxMs: number }> = {
  "5m": { minMs: 0, idealMs: 15 * 60_000, maxMs: 60 * 60_000 },
  "1h": { minMs: 15 * 60_000, idealMs: 4 * 3_600_000, maxMs: 24 * 3_600_000 },
  "1d": { minMs: 4 * 3_600_000, idealMs: 3 * 86_400_000, maxMs: 14 * 86_400_000 },
  "1w": { minMs: 86_400_000, idealMs: 14 * 86_400_000, maxMs: 60 * 86_400_000 },
  "1M": { minMs: 7 * 86_400_000, idealMs: 45 * 86_400_000, maxMs: 180 * 86_400_000 },
};
