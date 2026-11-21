// Shared shapes for the market-analysis side of the pre-trade card: the
// liquidation estimate, the positioning read, the macro feed and the live
// price. Pure types — every module that produces or draws one imports from
// here, so producer and chart agree on units.
//
// UNITS: prices are quote currency (USD). `usd` is notional in USD. Times are
// epoch MILLISECONDS unless a field says otherwise (chart bars use seconds).

/** One price bin of the liquidation estimate.
 *  side "long"  = long positions that would be liquidated there (sits BELOW price).
 *  side "short" = short positions that would be liquidated there (sits ABOVE price). */
export interface LiquidationCluster {
  price: number;
  side: "long" | "short";
  usd: number;
}

/** A MODELLED liquidation map. Hyperliquid publishes no liquidation feed and
 *  no aggregate positions, so this is estimated from open interest, where
 *  recent volume traded and the market's leverage tiers. It is never real
 *  positions and every surface that shows it must say "estimated". */
export interface LiquidationMap {
  estimated: true;
  /** Mark price the map was built against. */
  markPx: number;
  /** One-sided open interest in USD (every contract has a long and a short). */
  openInterestUsd: number;
  /** The band either side of price that `longUsd` / `shortUsd` cover, in %. */
  windowPct: number;
  /** Binned clusters, sorted by price ascending. */
  clusters: LiquidationCluster[];
  /** Estimated long liquidations within `windowPct` BELOW price, USD. */
  longUsd: number;
  /** Estimated short liquidations within `windowPct` ABOVE price, USD. */
  shortUsd: number;
  /** Which pool is larger. "balanced" inside the model's noise band. */
  heavier: "long" | "short" | "balanced";
  /** Larger pool divided by the smaller, or null when one side is empty. */
  ratio: number | null;
  /** Price of the single largest cluster on each side, or null. */
  largest: { long: number | null; short: number | null };
  /** The assumptions behind the estimate, in plain words, for the tooltip. */
  assumptions: string[];
}

/** Who is paying to hold — read from Hyperliquid's own premium and funding.
 *  It is not a head count and not a long/short ratio: on a perp venue open
 *  longs and shorts are always equal in size. */
export interface PositioningSkew {
  /** Mark premium to the oracle, as a fraction (0.0005 = 0.05%). */
  premium: number | null;
  /** Hourly funding rate as a fraction. Positive = longs pay shorts. */
  fundingHourly: number | null;
  lean: "long" | "short" | "neutral";
  /** One descriptive sentence. Never an instruction. */
  detail: string;
}

export type MacroEventKind = "fomc-decision" | "fomc-press" | "fomc-minutes" | "other";

export interface MacroEvent {
  id: string;
  title: string;
  /** When it lands, epoch ms. */
  at: number;
  kind: MacroEventKind;
  /** major = market-wide macro (a Fed decision). minor = everything else. */
  impact: "major" | "minor";
  /** Where the date came from, e.g. "federalreserve.gov". */
  source: string;
  note?: string;
}

export interface IndexQuote {
  /** Venue symbol, e.g. "xyz:SP500". */
  symbol: string;
  /** Reader-facing name, e.g. "S&P 500". */
  label: string;
  price: number;
  /** Change against the previous day's price, in %. */
  changePct: number;
}

export interface MacroFeed {
  /** When the feed was assembled, epoch ms. */
  asOf: number;
  /** Upcoming and recent scheduled events, soonest first. */
  events: MacroEvent[];
  /** Index and tech-sector moves, or null when that source is switched off. */
  indices: IndexQuote[] | null;
  /** Says where the index numbers come from, or why there are none. */
  indicesNote: string;
  /** The latest policy rate statement, when known. */
  rate: { label: string; asOf: string } | null;
  /** Geopolitical events have no structured feed; this is always unconnected
   *  until a curated list exists. Never invented. */
  geopolitical: { connected: boolean; note: string; items: { title: string; at: number }[] };
  /** Sources that failed this time, in plain words. */
  errors: string[];
}

/** The live tick the host feeds the chart. */
export interface LivePrice {
  /** Midpoint of best bid and ask. The smooth line follows this. */
  mid: number | null;
  /** Last traded price. */
  last: number | null;
  mark: number | null;
  oracle: number | null;
  /** Time of the latest tick, epoch ms. */
  time: number | null;
}

/** How far back the liquidation heat map looks. */
export type LiqRange = "24h" | "1w" | "1m";
export const LIQ_RANGES: { id: LiqRange; label: string; long: string }[] = [
  { id: "24h", label: "24H", long: "the last 24 hours" },
  { id: "1w", label: "1W", long: "the last week" },
  { id: "1m", label: "1M", long: "the last month" },
];

/** The liquidation estimate laid out over TIME: a grid of price rows by time
 *  columns. A level appears in the column where the volume that implies it
 *  traded and runs right until price reached it (it would have been
 *  liquidated) or to the latest column. Like LiquidationMap it is a MODEL —
 *  never real positions — and every surface that draws it says "estimated". */
export interface LiquidationHeat {
  estimated: true;
  range: LiqRange;
  /** Column start times, unix SECONDS, ascending. */
  times: number[];
  /** Row centre prices, ascending (row 0 is the lowest price). */
  prices: number[];
  /** Height of one row in price units. */
  rowStep: number;
  /** Estimated notional per cell in USD, row-major: cells[row * times.length + col]. */
  cells: number[];
  /** The largest single cell, USD. 0 when the grid is empty. */
  maxUsd: number;
  /** Closing price per column, for the price line. Same length as `times`. */
  closes: number[];
  /** Mark price the estimate was built against. */
  markPx: number;
  /** Levels still standing at the latest column: long liquidations below
   *  price and short liquidations above, USD, across the whole grid. */
  longUsd: number;
  shortUsd: number;
  heavier: "long" | "short" | "balanced";
  ratio: number | null;
  assumptions: string[];
}

/** This market's traded volume against its own recent average. Measured, not
 *  modelled — but it describes activity, never direction. */
export interface VolumeRead {
  /** Notional traded in the last 24 hours, USD. */
  volume24hUsd: number;
  /** Mean daily notional over the comparison days, USD; null without history. */
  avgDailyUsd: number | null;
  /** volume24hUsd / avgDailyUsd, or null. */
  ratio: number | null;
  /** null = no history to compare against. */
  level: "high" | "typical" | "low" | null;
  /** How many full days the average covers. */
  days: number;
  /** One descriptive sentence. */
  detail: string;
}
