// Max AI — shared types for the one core that renders at two sizes
// (standalone chart view, widget/embed).

export type MarketKind = "perps" | "memes" | "stocks" | "nfts";

/** One candle. `time` is unix seconds and must be a time the host chart holds
 *  data for — overlay anchors are bar times, never arbitrary instants. */
export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type DetectionKind =
  | "cup-and-handle"
  | "head-and-shoulders"
  | "double-top"
  | "double-bottom"
  | "bull-flag"
  | "bear-flag"
  | "bullish-sentiment"
  | "bearish-sentiment";

export type Bias = "bullish" | "bearish";

export interface PricePoint {
  time: number;
  price: number;
}

/** A shaded price band. Always worded "possible": a zone is where the detected
 *  pattern would typically resolve, not an instruction. */
export interface Zone {
  role: "entry" | "exit";
  low: number;
  high: number;
  fromTime: number;
  toTime: number;
}

export interface Detection {
  id: string;
  kind: DetectionKind;
  bias: Bias;
  /** 0..1 — how closely the bars match the pattern template. */
  confidence: number;
  /** Unix seconds the detector flagged it. */
  detectedAt: number;
  fromTime: number;
  toTime: number;
  /** Polylines tracing the pattern. Empty for sentiment (drawn as a time span). */
  outline: PricePoint[][];
  zones: Zone[];
  /** Plain-language reasons, shown by the "why" explainer. */
  why: string[];
}

/** Chart-agnostic bridge: price series in, overlay coordinates out. A host
 *  chart implements these three functions and Max AI can draw on it. */
export interface ChartAdapter {
  /** x pixel of a bar time inside the overlay box, or null when off-screen. */
  timeToX(time: number): number | null;
  /** y pixel of a price inside the overlay box, or null when unknown. */
  priceToY(price: number): number | null;
  /** The price at a y pixel inside the overlay box: priceToY the other way
   *  round. Null when unknown. Optional. */
  yToPrice?(y: number): number | null;
  /** Called whenever the mapping changes (pan, zoom, resize). */
  subscribe(onChange: () => void): () => void;
  /** Width of the plot area in px (excludes the price axis). Optional. */
  plotWidth?(): number | null;
  /** Height of the plot area in px (excludes the time axis). Optional. */
  plotHeight?(): number | null;
  /** For drawing across TIME at instants that are not bar times (an outside
   *  heatmap's columns, on candles of another length): a mapper built from
   *  the chart's own bars, good until the next change notification. `from` /
   *  `to` is the span the chart has time for — the first bar's open to the
   *  last bar's end or now, whichever is later (past the last bar, the
   *  chart's own whitespace at one bar spacing per interval) — and `toX`
   *  answers null outside it (never an invented time). Null with fewer than
   *  two bars. Optional. */
  timeSpan?(): TimeSpan | null;
}

/** See ChartAdapter.timeSpan. Times are unix seconds; x is overlay pixels. */
export interface TimeSpan {
  from: number;
  to: number;
  toX(time: number): number | null;
}

export type MaxAiStatus = "loading" | "ready" | "empty" | "error";

export interface Market {
  symbol: string;
  name: string;
  kind: MarketKind;
  price: number;
  change24h: number;
  volume24h: number;
  /** Perps only. */
  fundingPct?: number;
  openInterest?: number;
}
