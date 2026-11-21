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
  /** Called whenever the mapping changes (pan, zoom, resize). */
  subscribe(onChange: () => void): () => void;
  /** Width of the plot area in px (excludes the price axis). Optional. */
  plotWidth?(): number | null;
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
