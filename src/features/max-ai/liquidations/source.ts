// The contract every liquidation data source implements, and the one reply
// shape the route sends. Types only: no request is made here and nothing
// reads configuration, so the chain's self-check can load it anywhere.
//
// Adding a source later = one module that implements LiquidationSource and
// one line in registry.ts. Nothing else names a source.
import type {
  LiqExchange,
  LiqExtras,
  LiqFreshness,
  LiqRange,
  LiqSource,
  LiqTotals,
  LiquidationHeat,
} from "../core/analysisTypes";

export interface SourceQuery {
  coin: string;
  /** Always "all" for a source whose `perExchange` is false. */
  exchange: LiqExchange;
  range: LiqRange;
}

/** Long and short totals as one source reports them. */
export interface SourceTotals {
  longUsd: number;
  shortUsd: number;
  /** "intensity" when the source's figure is not a dollar amount. A source
   *  that reports another currency converts to USD itself before returning. */
  unit: "usd" | "intensity";
  /** Venues covered, when the source says; never counted by Sigma. */
  venues: number | null;
  /** Epoch ms. `asOfFrom` says whether it is the source's own timestamp or
   *  the time Sigma read the reply. */
  asOf: number;
  asOfFrom: "source" | "fetch";
  /** The window the figure really covers. A source that cannot serve the
   *  asked range answers "none" — a 24 h figure is never scaled to a week. */
  window: LiqRange;
  /** "standing" (absent = standing): liquidation levels that would be hit —
   *  what the map's two totals are. "recorded": positions that WERE
   *  liquidated inside `window`. The two are never shown in each other's
   *  place. */
  basis?: "standing" | "recorded";
  /** One plain sentence saying what the figure counts, when the source has one. */
  what?: string;
}

/** A by-price map from an outside source, already in Sigma's shape. */
export interface SourceHeatmap {
  heat: LiquidationHeat;
  extras: LiqExtras | null;
  /** The source line the card prints for this map. */
  source: LiqSource;
  asOf: number;
  asOfFrom: "source" | "fetch";
}

/** "none"   = the source works but has nothing for this selection (a range or
 *             coin it does not cover). The chain moves on; nothing is stale.
 *  "failed" = the attempt failed. The chain shows the previous good value as
 *             stale if it has one, and otherwise moves on.
 *  Both strings are short, plain and written by Sigma — never an upstream
 *  message, a key or a URL. */
export type SourceResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "none"; reason: string }
  | { kind: "failed"; error: string };

export interface LiquidationSource {
  /** Stable id for the reply and the cache key, e.g. "coinglass". */
  id: string;
  /** What a reader sees, e.g. "CoinGlass". */
  label: string;
  /** Attribution link, when the source's terms ask for one. */
  url?: string;
  /** Whether the figures can be split by the card's exchange selection. */
  perExchange: boolean;
  /** How long the chain waits for one call. Default 5 s. */
  timeoutMs?: number;
  /** For a source that stamps its own figures (`asOfFrom: "source"`): how
   *  old that stamp may be when the reply arrives. Default 15 minutes; a
   *  source published less often (a daily rollup) sets its own. Older than
   *  this and the reply is treated as a failed attempt, never shown as
   *  current. */
  maxSourceAgeMs?: number;
  /** True = this source's heat map is a SAMPLE, not market data. The chain
   *  then still takes the figures beside the map (the extras) from the real
   *  sources after it, never from the sample. */
  sample?: boolean;
  fetchTotals(q: SourceQuery, signal: AbortSignal): Promise<SourceResult<SourceTotals>>;
  /** Only for a source that also has a by-price map. */
  fetchHeatmap?(q: SourceQuery, signal: AbortSignal): Promise<SourceResult<SourceHeatmap>>;
  /** The source's figures beside the map (account ratio, open interest), for
   *  when it serves them but not its map — a plan without the heatmap. */
  fetchExtras?(q: SourceQuery, signal: AbortSignal): Promise<SourceResult<LiqExtras>>;
}

/** Sigma's own model. It is built in the browser from the venue's candles,
 *  open interest and margin tiers, so the server names it and the hook fills
 *  in the figures and the time. */
export const SIGMA_ESTIMATE = { id: "sigma-estimate", label: "Sigma estimate" } as const;

/** What GET /api/max-ai/liquidations sends. `heat` / `extras` / `source` are
 *  the map payload the card already draws; `totals` and `heatmap` say, each
 *  on its own, whose figure is shown and how old it is. */
export interface LiquidationsResponse {
  heat: LiquidationHeat | null;
  extras: LiqExtras | null;
  source: LiqSource;
  totals: LiqTotals;
  heatmap: LiqFreshness;
  /** False = no configured source can split by exchange, so the selection
   *  changes nothing and the control should be disabled. */
  perExchange: boolean;
}
