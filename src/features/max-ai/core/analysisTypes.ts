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
  /** Feed symbol, e.g. "SPY". */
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
  /** When each Fed-sourced block was last READ from its source, and whether
   *  what is shown is a copy kept through a failed refresh. Optional so a
   *  reply from before this field still parses; absent reads as "unknown". */
  freshness?: {
    // Each optional as well: a reply held in the browser from a build that
    // sent fewer of them must still render.
    calendar?: FeedFreshness;
    rate?: FeedFreshness;
    /** The share prices: `asOf` is the newest on-chain update among the
     *  feeds (the source's own time). Never stale: a failed read shows no
     *  prices at all rather than old ones. */
    indices?: FeedFreshness;
  };
  /** Prediction-market odds on macro questions. Optional: absent or null
   *  when that source is not connected. */
  predictions?: PredictionFeed | null;
  /** The crypto Fear and Greed index. Optional: absent or null when that
   *  source is not connected. */
  fearGreed?: FearGreed | null;
}

/** How old one block of the macro feed is. */
export interface FeedFreshness {
  /** When the source last answered, epoch ms. Null = it never has on this
   *  server (the calendar then shows the dates compiled into the build). */
  asOf: number | null;
  /** True when the latest attempt failed and an older copy is shown. */
  stale: boolean;
}

/** The crypto Fear and Greed index as its publisher reports it: one number
 *  from 0 (extreme fear) to 100 (extreme greed) with the publisher's own
 *  label. A reading of sentiment, not a forecast. */
export interface FearGreed {
  /** 0..100. */
  value: number;
  /** The publisher's classification, e.g. "Extreme Fear", "Greed". */
  label: string;
  /** Yesterday's value, when published, for the day's change. */
  previous: number | null;
  /** When the publisher stamped the reading, epoch ms. */
  asOf: number;
  /** Who publishes it, for the credit line. */
  source: string;
  /** True when the latest read of the publisher failed and this is the last
   *  good reading, kept for a bounded time. Absent = current. */
  stale?: boolean;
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
/** A CLUSTER: neighbouring estimated liquidation levels merged into one
 *  readable group at a price band. This is what a reader builds a view
 *  around, so it carries a single price to quote. Still a model. */
export interface HeatCluster {
  /** Stable within one heat: `${side}:${index}`. */
  id: string;
  /** "long" = long positions liquidated there (below price); "short" = above. */
  side: "long" | "short";
  /** Notional-weighted centre of the band — the price to quote. */
  price: number;
  /** The band's edges. */
  low: number;
  high: number;
  /** Estimated notional in the group, USD. */
  usd: number;
  /** First and last column the group is alive in (inclusive). */
  startCol: number;
  endCol: number;
  /** True when it still stands at the latest column; false when price has
   *  already reached it inside the range. */
  standing: boolean;
  /** Distance of `price` from mark, in % (negative = below). */
  distancePct: number;
}

export interface LiquidationHeat {
  estimated: true;
  /** The standing and already-reached groups, largest first. At most a
   *  handful per side, so the map reads as groups, not a blur. */
  clusters: HeatCluster[];
  range: LiqRange;
  /** Column start times, unix SECONDS, ascending. */
  times: number[];
  /** Where the newest column ENDS, unix seconds (column c ends where c + 1
   *  starts). Set by an outside map whose candles give their spacing
   *  (CoinGlass's: the newest open time plus one candle); absent otherwise,
   *  and then the grid is not drawn across time. */
  timeEnd?: number;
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

/** Which venue's liquidation data the card is asked to show. */
export type LiqExchange = "all" | "binance" | "okx" | "bybit" | "kraken" | "hyperliquid";
/** In picker order (the chart's cycler steps through it as listed). */
export const LIQ_EXCHANGES: { id: LiqExchange; label: string }[] = [
  { id: "all", label: "All" },
  { id: "binance", label: "Binance" },
  { id: "okx", label: "OKX" },
  { id: "bybit", label: "Bybit" },
  { id: "kraken", label: "Kraken" },
  { id: "hyperliquid", label: "Hyperliquid" },
];

/** What the liquidation card is ACTUALLY showing, which can differ from what
 *  was asked for. The card prints this, so a fallback is never silent. */
export interface LiqSource {
  /** "coinglass" = CoinGlass's liquidation heatmap (itself a model).
   *  "estimate"  = Sigma's own model from Hyperliquid testnet data. */
  kind: "coinglass" | "estimate";
  /** Real-market prices, or the test network's (which are not real prices). */
  network: "mainnet" | "testnet";
  /** One line naming the source, e.g. "Data Source: CoinGlass · Binance BTCUSDT"
   *  or "Sigma estimate · Hyperliquid testnet". */
  label: string;
  /** Set when CoinGlass was wanted and something else is shown: the plain
   *  reason ("CoinGlass is not connected", "CoinGlass has no Kraken data for
   *  this", "CoinGlass did not answer"). Null when nothing fell back. */
  fallbackReason: string | null;
  /** Where the attribution links, when the source asks for one. */
  url?: string;
  /** True = the map is Sigma's SAMPLE heatmap (a documented-shape fixture
   *  around the current price, chosen with the Liquidations menu's Data
   *  switch), not market data. `kind` stays "coinglass" so it is drawn like
   *  an outside map; every reader that names the source must say "Sample"
   *  instead of CoinGlass when this is set. */
  sample?: true;
}

/** Figures beside the map that only an outside source can supply. */
export interface LiqExtras {
  /** A long/short ratio BY ACCOUNTS (or by positions, as `what` says) from
   *  the source — a different thing from the estimated-liquidation ratio. */
  accountRatio: { long: number; short: number; what: string } | null;
  /** Open interest for the selected venue(s), USD. */
  openInterestUsd: number | null;
  /** What that open-interest figure covers, in words. */
  openInterestWhat: string | null;
}

/** Where one figure on the liquidation card came from and how old it is. The
 *  card prints this beside the figure, so a reader can always tell a real
 *  outside reading from Sigma's own model, and a current one from a kept one. */
export interface LiqFreshness {
  /** `id` is stable ("coinglass", "sigma-estimate"); `label` is what a reader
   *  sees ("CoinGlass", "Sigma estimate"). */
  source: { id: string; label: string };
  /** True = Sigma's own model is what is shown, because no outside source has
   *  answered for this selection. False = an outside source's figure. (An
   *  outside heat map can itself be that source's model; this flag only says
   *  whose figure it is.) */
  estimated: boolean;
  /** When the figure was read, epoch ms. Null until something has loaded. */
  asOf: number | null;
  /** "source" = the source's own timestamp; "fetch" = when Sigma read it. */
  asOfFrom: "source" | "fetch" | null;
  /** True when the latest attempt failed and what is shown is the previous
   *  good value. */
  stale: boolean;
  /** Why the preferred source is not what is shown, or why the last attempt
   *  failed. Short, plain, and never an upstream message. */
  error?: string;
  /** Attribution link, when the source's terms ask for one. */
  url?: string;
}

/** The long and short liquidation totals with their own freshness, apart from
 *  the heat map's: the two can come from different sources. */
export interface LiqTotals extends LiqFreshness {
  /** Null = no figure (nothing loaded). Never a placeholder number. */
  longUsd: number | null;
  shortUsd: number | null;
  /** "usd" = US dollars. "intensity" = a source's model output that is NOT a
   *  dollar amount (CoinGlass's heat map) and must be printed without "$". */
  unit: "usd" | "intensity";
  /** How many venues the totals cover, when the source says. */
  venues: number | null;
  window: LiqRange;
  /** False = the active source cannot split by exchange, so the exchange
   *  control would show one number under every label and should be disabled. */
  perExchange: boolean;
  /** "recorded" = positions that WERE liquidated inside `window` (CoinGlass's
   *  recorded liquidations), not levels where liquidations would sit; such
   *  totals are printed only under "liquidated" wording and never in place of
   *  the map's standing totals. Absent = standing levels, as before. */
  basis?: "standing" | "recorded";
  /** One plain sentence saying what the figures count, when the source sent one. */
  what?: string;
}

/** Price levels worked out by fixed rules for the side the USER already
 *  chose on the ticket. They never propose a direction, they are never sent
 *  anywhere, and the user accepts or ignores them. Analysis, not advice. */
export interface AnalysisLevels {
  side: "buy" | "sell";
  entry: number;
  stop: number;
  target: number;
  /** Reward-to-risk of these three levels. */
  ratio: number;
  /** How each level was worked out, one plain sentence each. */
  basis: { entry: string; stop: string; target: string };
}

/** One prediction market shown in the catalysts section. The odds are what
 *  that market's traders are paying — a reading of sentiment, never a
 *  forecast by Sigma. */
export interface PredictionMarket {
  id: string;
  /** The market's own question, as its venue words it. */
  question: string;
  /** The outcome whose odds are shown, e.g. "Yes" or "25 bps cut". */
  outcome: string;
  /** That outcome's implied probability, 0..1. */
  probability: number;
  /** Change over the last 24 hours in percentage POINTS, or null if unknown. */
  changePts24h: number | null;
  /** The probability over the last 24 hours, oldest first, for the sparkline.
   *  Empty when no history could be read — never back-filled. */
  history: number[];
  /** Notional traded in the last 24 hours, USD, or null. */
  volume24hUsd: number | null;
  /** When the market resolves, epoch ms, or null. */
  endsAt: number | null;
  topic: "fed" | "inflation" | "election" | "crypto" | "other";
  /** Which way a RISE in these odds leans for risk assets, by a stated rule;
   *  null when there is no defensible rule (an election, for instance). */
  lean: "up" | "down" | null;
  /** The rule behind `lean`, in plain words; null when lean is null. */
  leanRule: string | null;
  /** Link to the market on its venue. */
  url: string;
}

/** The prediction-market block of the macro feed. */
export interface PredictionFeed {
  /** Most relevant first. */
  markets: PredictionMarket[];
  /** Where the odds come from and when they were read. */
  note: string;
  asOf: number | null;
  /** True when the latest read of the venue failed and these are the last
   *  good odds, kept for a bounded time. Absent = current. */
  stale?: boolean;
}
