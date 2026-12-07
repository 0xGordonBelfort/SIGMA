"use client";
// Feeds the liquidation heat-map card for one perp market: the selected range
// (24H / 1W / 1M) and exchange (All / Binance / OKX / Bybit / Kraken /
// Hyperliquid), what the outside source (CoinGlass, through Sigma's own route) returns for that
// selection, and — as the FALLBACK that is always kept ready — Sigma's own
// estimate: that range's candles, the market's margin tiers and the pure
// model run over them. Read-only: the public info endpoint on the configured
// (testnet) host through hl/client, and GET /api/max-ai/liquidations.
//
// It also says, separately for the long/short totals and for the map, whose
// figure is on screen, when it was read and whether it is stale (`totals`,
// `heatmap`), and whether any connected source can split by exchange
// (`perExchange`). Which outside sources exist is the server's business
// (liquidations/registry.ts); nothing here names one to ask.
//
// It must never sign, place an order or talk to CoinGlass directly (the key
// is server-side only); never show one selection's picture under another
// selection's label; never show the estimate without a `source` that says it
// is the estimate (a fallback is never silent); never pass the testnet
// estimate off as Binance, Kraken or all-exchange data; never hand CoinGlass's
// map (real-market prices, sizes that are not dollars) to a caller that has
// not said it can label it — that takes `outsideHeat: true`, and `estimate`
// is always Sigma's own; and never fill a missing input with a guess
// (missing = "unavailable").
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Bar } from "@/features/max-ai/types";
import {
  LIQ_EXCHANGES,
  LIQ_RANGES,
  type LiqExchange,
  type LiqExtras,
  type LiqFreshness,
  type LiqRange,
  type LiqSource,
  type LiqTotals,
  type LiquidationHeat,
} from "@/features/max-ai/core/analysisTypes";
import type { MarginTier } from "@/features/max-ai/core/liquidation";
import { HEAT_CANDLES, buildLiquidationHeat, modelHeatLevels } from "@/features/max-ai/core/liquidationHeat";
import type { RailLevel } from "@/features/max-ai/standalone/chartGap";
import { fetchCandles, fetchMarginTiersByKey, marginTiersKey, type PerpMarket } from "./hl/client";
import { useMarketContextStale } from "./hooks";
import { readsFromMainnet } from "./hl/readNetwork";
import { tickerOf } from "./marketNames";

// ── The selected range and exchange ──────────────────────────────────────────
// A tiny external store over localStorage per choice, so the card can be
// server-rendered: the server (and hydration) always see the default, the
// stored choice arrives right after, and every mounted card follows the same
// control.
function choiceStore<T extends string>(storageKey: string, fallback: T, isValid: (v: unknown) => v is T) {
  const listeners = new Set<() => void>();
  // Held in memory as well: storage can be blocked (private mode), and the
  // control still has to work for the life of the page.
  let memory: T | null = null;
  return {
    read(): T {
      if (memory !== null) return memory;
      try {
        const stored = window.localStorage.getItem(storageKey);
        if (isValid(stored)) return stored;
      } catch {
        // Blocked storage reads as "nothing remembered".
      }
      return fallback;
    },
    subscribe(onChange: () => void): () => void {
      listeners.add(onChange);
      // Another tab changing it: drop the in-memory copy so storage wins.
      const onStorage = (e: StorageEvent) => {
        if (e.key !== storageKey) return;
        memory = null;
        onChange();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(onChange);
        window.removeEventListener("storage", onStorage);
      };
    },
    write(v: T) {
      memory = v;
      try {
        window.localStorage.setItem(storageKey, v);
      } catch {
        // Not remembered across reloads; the in-memory value still applies.
      }
      listeners.forEach((fn) => fn());
    },
    server: () => fallback,
  };
}
const isRange = (v: unknown): v is LiqRange => LIQ_RANGES.some((r) => r.id === v);
const isExchange = (v: unknown): v is LiqExchange => LIQ_EXCHANGES.some((e) => e.id === v);
const rangeStore = choiceStore<LiqRange>("maxai:liq-heat-range", "24h", isRange);
const exchangeStore = choiceStore<LiqExchange>("maxai:liq-exchange", "all", isExchange);

// ── The outside source ───────────────────────────────────────────────────────
const ESTIMATE_LABEL = "Sigma model · test-network data";
const MAINNET_ESTIMATE_LABEL = "Sigma model · mainnet data";
/** Sigma's estimate with nothing to explain: no market yet. */
const PLAIN_ESTIMATE: LiqSource = { kind: "estimate", network: "testnet", label: ESTIMATE_LABEL, fallbackReason: null };
/** While the first answer for a selection is on its way. No picture is shown
 *  under it, so it names no source it cannot yet vouch for. Nor does it
 *  name the outside source: the card prints this label, and no connection
 *  wording is shown anywhere (founder, 2026-11-21). */
const CHECKING: LiqSource = { kind: "estimate", network: "testnet", label: "Checking the source…", fallbackReason: null };
const estimateBecause = (fallbackReason: string): LiqSource => ({
  kind: "estimate",
  network: "testnet",
  label: ESTIMATE_LABEL,
  fallbackReason,
});
/** The ROUTE failed (not CoinGlass behind it — the route reports that itself). */
// Sigma's own route failed, so the reason names Sigma, not CoinGlass.
const UNREACHABLE_REASON = "Sigma's liquidation service could not be reached";
const UNREACHABLE = estimateBecause(UNREACHABLE_REASON);
/** CoinGlass served, but the caller did not ask for its map (see
 *  `outsideHeat`), so the estimate is shown — and said to be. */
const NOT_SHOWN = estimateBecause("CoinGlass answered, but this surface is not set up to show its map");
/** Must stay word-for-word what the server module sends for "no key". It is
 *  the one reason that is true of every selection at once, so once seen it is
 *  assumed for a selection still being asked about (the answer still
 *  replaces it) and the card does not blink to "loading" on every toggle. */
const NOT_CONNECTED = "CoinGlass is not connected (no API key set)";
/** The route only takes plain coin symbols; testnet lists names it would
 *  refuse ("kPEPE", "xyz:SP500"), and those are simply not asked about. */
const PLAIN_COIN = /^[A-Z0-9]{1,12}$/;

interface Remote {
  source: LiqSource;
  /** Non-null only when source.kind is "coinglass". */
  heat: LiquidationHeat | null;
  extras: LiqExtras | null;
  /** The route's own account of the totals and of the heat map: whose figure,
   *  how old, stale or not. Null when the route could not be reached or sent
   *  no such block — the estimate is then described by this hook alone. */
  totals: LiqTotals | null;
  heatmap: LiqFreshness | null;
  /** Whether any connected source can split by exchange. */
  perExchange: boolean;
}
/** A reply with no picture and nothing from the route about freshness. */
const bare = (source: LiqSource): Remote => ({ source, heat: null, extras: null, totals: null, heatmap: null, perExchange: false });
/** Sigma's own model: the id and label the route uses for it too
 *  (SIGMA_ESTIMATE in liquidations/source.ts). */
const SIGMA_ESTIMATE = { id: "sigma-estimate", label: "Sigma model" } as const;
/** The model as THIS hook builds it. The route can only name the estimate;
 *  the hook knows what it is built on — the test network's candles, open
 *  interest and margin tiers, whose open interest is a tiny fraction of the
 *  real market's — so the label a reader sees beside the two totals and the
 *  map says so (the same words the route's `source.label` uses). Without it
 *  "$3.1M longs" reads as an estimate of the real market. */
const MODEL_SOURCE = { id: SIGMA_ESTIMATE.id, label: ESTIMATE_LABEL } as const;
const remoteKey = (coin: string, exchange: LiqExchange, range: LiqRange) => `${coin}|${exchange}|${range}`;
/** CoinGlass's heatmap is cached a minute server-side; asking more often
 *  would only return the same reply. */
const REMOTE_REFRESH_MS = 60_000;
/** The server answers inside 13 s start to finish (OVERALL_MS in
 *  liquidations/coinglass.ts). This is longer than that on purpose: were it
 *  shorter, a slow but working CoinGlass would be reported as unreachable. */
const REMOTE_TIMEOUT_MS = 16_000;
/** When the route itself could not be reached the card does not sit on that
 *  for a full minute: it asks again shortly, a bounded number of times, and
 *  then falls back to the ordinary refresh. */
const REMOTE_RETRY_MS = 5_000;
const REMOTE_RETRIES = 2;
const REMOTE_CACHE_MAX = 60;
const remoteCache = new Map<string, { reply: Remote; at: number }>();
let notConnected: Remote | null = null;
/** Whether the connected sources can split by exchange, as the route last
 *  said. It is a property of the sources (the route's `perExchange` is "any
 *  connected source splits"), not of the coin, exchange or range picked, so
 *  it carries across selections: a new pick is not "cannot split" just
 *  because its own answer is still out. Undefined until the route has
 *  answered once; never taken from our own failure to reach the route. Only
 *  filled by the effect, so it is undefined on the server and at hydration. */
let knownPerExchange: boolean | undefined;
/** Whether a reply carries market figures that age: CoinGlass's map, or —
 *  on a plan without the map — the recorded totals, the ratio or the open
 *  interest that ride along with the estimate. Such a reply is never shown
 *  from memory as current once it may be old. */
const holdsMarketData = (r: Remote): boolean =>
  r.source.kind === "coinglass" || r.extras !== null || (r.totals !== null && !r.totals.estimated);

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The route's reasons are short by construction; this only stops a reply
 *  that is not ours from putting a paragraph on the card. */
const MAX_ERROR_CHARS = 160;

/** One freshness block, or null if it is not the agreed shape. */
function readFreshness(v: unknown): LiqFreshness | null {
  if (!isObj(v) || !isObj(v.source)) return null;
  const { id, label } = v.source;
  if (typeof id !== "string" || id === "" || typeof label !== "string" || label === "") return null;
  if (typeof v.estimated !== "boolean" || typeof v.stale !== "boolean") return null;
  const asOf = finite(v.asOf) && v.asOf > 0 ? v.asOf : null;
  // An outside figure with no time cannot be shown as "last updated".
  if (!v.estimated && asOf === null) return null;
  return {
    source: { id, label },
    estimated: v.estimated,
    asOf,
    asOfFrom: asOf === null ? null : v.asOfFrom === "source" ? "source" : "fetch",
    stale: v.stale,
    ...(typeof v.error === "string" && v.error !== "" ? { error: v.error.slice(0, MAX_ERROR_CHARS) } : {}),
    // Only ever an https link: the card may put it in an href.
    ...(typeof v.url === "string" && v.url.startsWith("https://") ? { url: v.url } : {}),
  };
}

function readTotals(v: unknown, range: LiqRange): LiqTotals | null {
  const f = readFreshness(v);
  if (f === null || !isObj(v)) return null;
  const amount = (x: unknown) => (finite(x) && x >= 0 ? x : null);
  const longUsd = amount(v.longUsd);
  const shortUsd = amount(v.shortUsd);
  // An outside total must be both figures, for the range on screen.
  if (!f.estimated && (longUsd === null || shortUsd === null || v.window !== range)) return null;
  return {
    ...f,
    // The estimate's figures come from this hook's own model, never the route.
    longUsd: f.estimated ? null : longUsd,
    shortUsd: f.estimated ? null : shortUsd,
    unit: v.unit === "intensity" ? "intensity" : "usd",
    venues: finite(v.venues) && Number.isInteger(v.venues) && v.venues > 0 ? v.venues : null,
    window: range,
    perExchange: v.perExchange === true,
    // Recorded (already liquidated) only when the route says so, and only in
    // dollars; anything else is read as standing levels, as before.
    ...(!f.estimated && v.basis === "recorded" && v.unit !== "intensity" ? { basis: "recorded" as const } : {}),
    ...(typeof v.what === "string" && v.what !== "" ? { what: v.what.slice(0, MAX_WHAT_CHARS) } : {}),
  };
}

/** The route's sentences are a line or two; this only bounds one that is not ours. */
const MAX_WHAT_CHARS = 400;

/** The figures beside the map, or null when the reply carries none. */
function readExtras(v: unknown): LiqExtras | null {
  if (!isObj(v)) return null;
  const r = v.accountRatio;
  const oi = v.openInterestUsd;
  const oiWhat = v.openInterestWhat;
  const oiOk = finite(oi) && oi > 0 && typeof oiWhat === "string" && oiWhat !== "";
  const accountRatio =
    isObj(r) && finite(r.long) && finite(r.short) && typeof r.what === "string" && r.what !== ""
      ? { long: r.long, short: r.short, what: r.what }
      : null;
  return {
    accountRatio,
    openInterestUsd: oiOk ? oi : null,
    openInterestWhat: oiOk ? oiWhat : null,
  };
}
const hasFigure = (x: LiqExtras | null): x is LiqExtras => x !== null && (x.accountRatio !== null || x.openInterestUsd !== null);

/** Reads the route's JSON. Anything that is not the agreed shape is null
 *  ("could not be reached"): a half-read reply is never drawn. */
function readReply(body: unknown, range: LiqRange): Remote | null {
  if (!isObj(body) || !isObj(body.source)) return null;
  const s = body.source;
  if (typeof s.label !== "string" || s.label === "") return null;
  const totals = readTotals(body.totals, range);
  const heatmap = readFreshness(body.heatmap);
  const perExchange = body.perExchange === true;
  if (s.kind === "estimate") {
    if (typeof s.fallbackReason !== "string" || s.fallbackReason === "") return null;
    // With no outside map, a heat-map block that claims one is not ours.
    // The source's own figures can still be here (a plan without the map).
    const extras = readExtras(body.extras);
    return {
      source: estimateBecause(s.fallbackReason),
      heat: null,
      extras: hasFigure(extras) ? extras : null,
      totals,
      heatmap: heatmap !== null && heatmap.estimated ? heatmap : null,
      perExchange,
    };
  }
  if (s.kind !== "coinglass" || s.network !== "mainnet") return null;
  const h = body.heat;
  if (!isObj(h) || h.estimated !== true || h.range !== range) return null;
  const arrays = [h.clusters, h.times, h.prices, h.cells, h.closes, h.assumptions];
  if (!arrays.every(Array.isArray)) return null;
  if (![h.rowStep, h.maxUsd, h.markPx, h.longUsd, h.shortUsd].every(finite)) return null;
  // An outside map is only drawn with the route's account of when it was
  // read: without it the card could not say how old the picture is.
  if (heatmap === null || heatmap.estimated) return null;
  const times = h.times as unknown[];
  if (times.length === 0 || (h.closes as unknown[]).length !== times.length || (h.prices as unknown[]).length === 0) return null;

  const extras = readExtras(body.extras);
  return {
    source: {
      kind: "coinglass",
      network: "mainnet",
      label: s.label,
      fallbackReason: null,
      // Only ever an https link: the card puts it in an href.
      ...(typeof s.url === "string" && s.url.startsWith("https://") ? { url: s.url } : {}),
    },
    heat: h as unknown as LiquidationHeat,
    extras,
    totals,
    heatmap,
    perExchange,
  };
}

/** Never rejects. Resolves null only when `signal` was aborted (the selection
 *  changed or the card unmounted) — that reply is nobody's any more. */
async function askRoute(coin: string, exchange: LiqExchange, range: LiqRange, signal: AbortSignal): Promise<Remote | null> {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal.addEventListener("abort", stop);
  const timer = setTimeout(stop, REMOTE_TIMEOUT_MS);
  try {
    const qs = new URLSearchParams({ coin, exchange, range });
    // Development only (dead in a production build): the page's
    // ?liqPreview=heatmap is passed on, and the route answers the heat map
    // from its documented-shape fixture (heatmapPreview.ts).
    if (process.env.NODE_ENV !== "production" && new URLSearchParams(window.location.search).get("liqPreview") === "heatmap") {
      qs.set("liqPreview", "heatmap");
    }
    const res = await fetch(`/api/max-ai/liquidations?${qs.toString()}`, { signal: ctl.signal, cache: "no-store" });
    if (!res.ok) return bare(UNREACHABLE);
    return readReply(await res.json(), range) ?? bare(UNREACHABLE);
  } catch {
    return signal.aborted ? null : bare(UNREACHABLE);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

// ── Margin tiers ─────────────────────────────────────────────────────────────
// Same policy as useLiquidationMap (venue configuration: one request per table
// for the life of the page, a failure evicted so a retry asks again). Kept as
// this hook's own cache because that file's is private to it.
const tiersCache = new Map<string, Promise<MarginTier[]>>();
function loadTiers(id: string): Promise<MarginTier[]> {
  let p = tiersCache.get(id);
  if (!p) {
    p = fetchMarginTiersByKey(id);
    p.catch(() => tiersCache.delete(id));
    tiersCache.set(id, p);
  }
  return p;
}
/** The info endpoint fails transiently; bounded so a table that truly does
 *  not exist settles on "unavailable" instead of polling forever. */
const TIER_RETRIES = 2;
const TIER_RETRY_MS = 4000;

// ── Candles ──────────────────────────────────────────────────────────────────
/** Closed candles per coin + range, so toggling back to a range already seen
 *  is instant. Only successful loads are stored. */
const candleCache = new Map<string, { bars: Bar[]; at: number }>();
const keyOf = (coin: string, range: LiqRange) => `${coin}:${range}`;
/** The shortest candle here is 15 minutes; five minutes keeps the newest
 *  closed one in without polling. */
const REFRESH_MS = 5 * 60_000;
/** A FIRST load that fails is asked for again on a short timer, like the
 *  tiers: the info endpoint fails transiently, and without this one dropped
 *  request left the range "unavailable" until the five-minute refresh.
 *  Bounded, so a coin with no candles settles instead of polling. */
const CANDLE_RETRIES = 2;
const CANDLE_RETRY_MS = 4000;

/** Mark and open interest tick several times a second and the grid does not
 *  meaningfully change inside these drifts, so the model is only re-run once
 *  a reading has moved this far from the one the current grid was built on. */
const MARK_DRIFT = 0.0005; // 0.05%
const OI_DRIFT = 0.001; // 0.1%
const drifted = (now: number, then: number, by: number) => Math.abs(now - then) > Math.abs(then) * by;

/** The readings the current grid is built on — values the venue actually
 *  sent, never a rounded stand-in, because the card prints the mark. */
interface Snapshot {
  coin: string;
  markPx: number;
  /** Base units, one-sided. */
  openInterest: number;
}

/** Sigma's estimate for a market only mainnet lists (a builder venue's stock,
 *  say) is built on MAINNET's candles and context (hl/readNetwork.ts), so it
 *  says so: same wording, the network named truly. A source from the outside
 *  provider is left as it came. */
export function useLiquidationHeat(
  market: PerpMarket | null,
  opts?: Parameters<typeof useLiquidationHeatOnNetwork>[1]
): ReturnType<typeof useLiquidationHeatOnNetwork> {
  const r = useLiquidationHeatOnNetwork(market, opts);
  const onMainnet = market !== null && readsFromMainnet(market.coin);
  const source = r.source;
  const fixed = useMemo<LiqSource>(
    () =>
      onMainnet && source.kind === "estimate" && source.network === "testnet"
        ? { ...source, network: "mainnet", label: source.label === ESTIMATE_LABEL ? MAINNET_ESTIMATE_LABEL : source.label }
        : source,
    [onMainnet, source]
  );
  return fixed === source ? r : { ...r, source: fixed };
}

function useLiquidationHeatOnNetwork(
  market: PerpMarket | null,
  opts?: {
    /** Allow `heat` to be CoinGlass's map when CoinGlass serves the
     *  selection. Pass true ONLY when everything that reads `heat` also reads
     *  `source` and labels it (the heat-map card does); anything else — the
     *  liquidation cue card, which prints dollar totals as Sigma's estimate —
     *  must read `estimate` instead. Off by default, so a caller that knows
     *  nothing of sources can never be handed real-market prices and
     *  non-dollar sizes under a "Sigma estimate" label. The route is asked
     *  either way: the selector and the fallback notice work without it. */
    outsideHeat?: boolean;
    /** The REAL market's open interest, USD (mainnet's, read-only). When
     *  given, Sigma's estimate is sized on it instead of the market's own, the
     *  same basis as the Confidence score's estimate (useLiquidationMap), so
     *  every dollar figure Sigma prints is real-market scale: a market traded
     *  on the test network has test-network open interest (a few million
     *  dollars on BTC, against billions on the real market). Prices and
     *  candles stay the market's own. Null or absent: the market's own. */
    openInterestUsd?: number | null;
    /** That read has stopped answering: the estimate sized on it is stale. */
    openInterestStale?: boolean;
    /** That read has not answered yet: the estimate waits ("loading") rather
     *  than being sized on the market's own for a moment (useLiquidationMap). */
    openInterestPending?: boolean;
  }
): {
  heat: LiquidationHeat | null;
  range: LiqRange;
  onRange: (r: LiqRange) => void;
  state: "loading" | "ready" | "unavailable";
  exchange: LiqExchange;
  onExchange: (e: LiqExchange) => void;
  /** What `heat` actually is. Always set; carries the reason on a fallback. */
  source: LiqSource;
  /** The outside source's own figures (account ratio, open interest), each
   *  with the sentence that labels it. Non-null only when CoinGlass served
   *  them — beside its map, or on their own on a plan without the map. */
  extras: LiqExtras | null;
  /** What CoinGlass RECORDED as liquidated in the selected range, in US
   *  dollars, for this exchange and range — past liquidations, never levels
   *  where liquidations would sit. Null when it did not answer for this
   *  selection. Never part of `totals`, which stay the map's standing levels. */
  recorded: LiqTotals | null;
  /** Sigma's own estimate from Hyperliquid testnet for this coin and range,
   *  whatever `heat` is and whichever exchange is picked. Never CoinGlass
   *  data: this is what a consumer that does not print `source` reads. */
  estimate: {
    heat: LiquidationHeat | null;
    state: "loading" | "ready" | "unavailable";
    /** The model's levels still standing, one by one, BEFORE they are grouped
     *  into the few bands the map draws: what the chart's side bands are
     *  drawn from, a bar for each row of prices. On the chart's own prices,
     *  like the heat. Null with no estimate. */
    levels: readonly RailLevel[] | null;
  };
  /** The long and short totals to print, with whose they are, when they were
   *  read and whether they are stale. `estimated: true` = Sigma's own model
   *  (no outside source answered); the figures are null until it has loaded,
   *  never a placeholder. Check `unit` before printing a "$". */
  totals: LiqTotals;
  /** The same account for the map in `heat`. */
  heatmap: LiqFreshness;
  /** False = the route answered that no connected source can split by
   *  exchange: `exchange` reads "all" and the control should be disabled
   *  rather than show one figure under every label. Undefined = not known
   *  yet (no answer so far): the control stays usable and shows the stored
   *  choice. Only `=== false` disables. */
  perExchange: boolean | undefined;
} {
  const outsideHeat = opts?.outsideHeat === true;
  const range = useSyncExternalStore(rangeStore.subscribe, rangeStore.read, rangeStore.server);
  const onRange = useCallback((r: LiqRange) => {
    if (isRange(r)) rangeStore.write(r);
  }, []);
  const exchange = useSyncExternalStore(exchangeStore.subscribe, exchangeStore.read, exchangeStore.server);
  const onExchange = useCallback((e: LiqExchange) => {
    if (isExchange(e)) exchangeStore.write(e);
  }, []);

  const coin = market?.coin ?? null;
  const key = coin === null ? null : keyOf(coin, range);

  // `bars: null` = the first request for that coin + range failed.
  // `at` = when the bars shown were read; `stale` = the latest refresh failed
  // and these are the previous good set. Both are set in the effect, never
  // during render.
  const [fetched, setFetched] = useState<{ key: string; bars: Bar[] | null; at: number | null; stale: boolean } | null>(null);
  useEffect(() => {
    if (coin === null) return;
    const k = keyOf(coin, range);
    const spec = HEAT_CANDLES[range];
    const ctl = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = (retriesLeft = 0) =>
      fetchCandles(coin, spec.interval, spec.count, ctl.signal)
        .then((bars) => {
          if (ctl.signal.aborted) return;
          // Closed candles only: the one still forming would move the weights
          // (and the newest column) on every trade.
          const nowS = Date.now() / 1000;
          const step = spec.seconds / spec.count;
          const closed = bars.filter((b) => b.time + step <= nowS);
          const at = Date.now();
          candleCache.set(k, { bars: closed, at });
          setFetched({ key: k, bars: closed, at, stale: false });
        })
        .catch(() => {
          if (ctl.signal.aborted) return;
          // A failed refresh keeps the last good set; only a range that has
          // never loaded is "unavailable" — and only once its retries are
          // spent (until then the range still reads as loading).
          const kept = candleCache.get(k);
          if (kept) setFetched({ key: k, bars: kept.bars, at: kept.at, stale: true });
          else if (retriesLeft > 0) {
            clearTimeout(retry);
            retry = setTimeout(() => load(retriesLeft - 1), CANDLE_RETRY_MS);
          } else setFetched({ key: k, bars: null, at: null, stale: false });
        });
    // A range seen moments ago is not asked for again on every toggle.
    const cached = candleCache.get(k);
    if (!cached || Date.now() - cached.at >= REFRESH_MS) load(CANDLE_RETRIES);
    const id = setInterval(() => load(), REFRESH_MS);
    return () => {
      ctl.abort();
      clearInterval(id);
      clearTimeout(retry);
    };
  }, [coin, range]);

  // Strictly this coin + range: state from another range is never shown under
  // this one. The cache is only ever filled by the effect above, so it is
  // empty on the server and at hydration. undefined = loading; null = failed.
  const bars: Bar[] | null | undefined =
    key === null ? undefined : fetched !== null && fetched.key === key ? fetched.bars : candleCache.get(key)?.bars;

  // When the estimate's candles were read: the time printed for it. Its
  // other two inputs, the mark and the open interest, come from the polled
  // market context; when THAT has stopped answering the estimate is standing
  // on kept inputs too, so it is stale for the same reason the strip's
  // figures are — whatever the candles say.
  const mine = key !== null && fetched !== null && fetched.key === key ? fetched : null;
  const modelAt: number | null = key === null ? null : mine !== null ? mine.at : (candleCache.get(key)?.at ?? null);
  const contextStale = useMarketContextStale();

  // Keyed by network and venue as well as id (marginTiersKey).
  const tableId = market ? marginTiersKey(market) : null;
  // `tiers: null` = the request for that id failed, retries included.
  const [loaded, setLoaded] = useState<{ id: string; tiers: MarginTier[] | null } | null>(null);
  useEffect(() => {
    if (tableId === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (retriesLeft: number) => {
      loadTiers(tableId)
        .then((tiers) => {
          if (live) setLoaded({ id: tableId, tiers });
        })
        .catch(() => {
          if (!live) return;
          if (retriesLeft > 0) timer = setTimeout(() => attempt(retriesLeft - 1), TIER_RETRY_MS);
          else setLoaded({ id: tableId, tiers: null });
        });
    };
    attempt(TIER_RETRIES);
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [tableId]);
  // Keyed by id so a market switch never pairs one market's price with the
  // previous market's tiers. undefined = still loading (or retrying).
  const tiers = loaded !== null && loaded.id === tableId ? loaded.tiers : undefined;

  // PerpMarket.openInterest is USD (contracts × mark); the model takes base units.
  const liveMark = market?.markPx ?? 0;
  const realOiUsd =
    opts?.openInterestUsd != null && Number.isFinite(opts.openInterestUsd) && opts.openInterestUsd > 0 ? opts.openInterestUsd : null;
  const oiPending = opts?.openInterestPending === true && realOiUsd === null;
  const liveOi = market && liveMark > 0 ? (realOiUsd ?? market.openInterest) / liveMark : 0;
  const usable = !oiPending && market !== null && Number.isFinite(liveMark) && liveMark > 0 && Number.isFinite(liveOi);
  // Stale when any input stands on a kept read: the candles; the mark, which
  // is the test network's context for a market traded there (a market only
  // mainnet lists takes its mark from mainnet's read, covered next); and,
  // when the estimate is sized on the real market's open interest, that read.
  const markOnTestnet = market !== null && !readsFromMainnet(market.coin);
  const modelStale =
    (mine !== null && mine.stale) || (markOnTestnet && contextStale) || (realOiUsd !== null && opts?.openInterestStale === true);

  // Hysteresis on the real readings (React's "adjust state while rendering"
  // pattern — it converges because the replacement equals the live reading),
  // so a tick does not rebuild a 48 × 36 grid and repaint the canvas.
  const [held, setHeld] = useState<Snapshot | null>(null);
  let snap = held;
  if (!usable || coin === null) {
    if (held !== null) {
      snap = null;
      setHeld(null);
    }
  } else if (
    held === null ||
    held.coin !== coin ||
    drifted(liveMark, held.markPx, MARK_DRIFT) ||
    drifted(liveOi, held.openInterest, OI_DRIFT)
  ) {
    snap = { coin, markPx: liveMark, openInterest: liveOi };
    setHeld(snap);
  }

  const maxLeverage = market?.maxLeverage ?? 0;
  const snapMark = snap?.markPx ?? 0;
  const snapOi = snap?.openInterest ?? 0;

  const sizedOnReal = realOiUsd !== null;
  const heat = useMemo(() => {
    const built =
      tiers && bars ? buildLiquidationHeat({ bars, range, markPx: snapMark, openInterest: snapOi, maxLeverage, marginTiers: tiers }) : null;
    return built && sizedOnReal ? { ...built, assumptions: ["Sized on the real market's open interest.", ...built.assumptions] } : built;
  }, [bars, range, snapMark, snapOi, maxLeverage, tiers, sizedOnReal]);

  // The same model's levels, one by one: the chart's side bands.
  const levels = useMemo<readonly RailLevel[] | null>(() => {
    if (!tiers || !bars) return null;
    const modelled = modelHeatLevels({ bars, range, markPx: snapMark, openInterest: snapOi, maxLeverage, marginTiers: tiers });
    return modelled ? modelled.levels.filter((l) => l.standing).map((l) => ({ price: l.price, usd: l.usd, side: l.side })) : null;
  }, [bars, range, snapMark, snapOi, maxLeverage, tiers]);

  // The estimate's own state — unchanged, and now the fallback path.
  const localState: "loading" | "ready" | "unavailable" =
    !market || tiers === undefined || bars === undefined || oiPending
      ? "loading"
      : tiers === null || bars === null
        ? "unavailable"
        : heat
          ? "ready"
          : "unavailable";

  // ── The outside source for this coin + exchange + range ────────────────────
  const askable = coin !== null && PLAIN_COIN.test(coin);
  const [answered, setAnswered] = useState<{ key: string; reply: Remote } | null>(null);
  useEffect(() => {
    if (coin === null || !PLAIN_COIN.test(coin)) return;
    const k = remoteKey(coin, exchange, range);
    const ctl = new AbortController();
    // One request at a time: a slow answer is not joined by the next tick's.
    let busy = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let retriesLeft = REMOTE_RETRIES;
    const ask = () => {
      if (busy) return;
      busy = true;
      void askRoute(coin, exchange, range, ctl.signal).then((reply) => {
        busy = false;
        // Aborted = the selection changed or the card is gone: the reply is
        // for something no longer on screen and is dropped.
        if (reply === null || ctl.signal.aborted) return;
        setAnswered({ key: k, reply });
        if (reply.source.fallbackReason === UNREACHABLE_REASON) {
          // Our own failure to reach the route says nothing about CoinGlass.
          // It is shown (with its reason) but not remembered, and asked
          // again shortly rather than left standing until the next minute.
          remoteCache.delete(k);
          if (retriesLeft > 0) {
            retriesLeft -= 1;
            clearTimeout(retry);
            retry = setTimeout(ask, REMOTE_RETRY_MS);
          }
          return;
        }
        retriesLeft = REMOTE_RETRIES;
        knownPerExchange = reply.perExchange;
        notConnected = reply.source.fallbackReason === NOT_CONNECTED ? reply : null;
        remoteCache.delete(k);
        remoteCache.set(k, { reply, at: Date.now() });
        if (remoteCache.size > REMOTE_CACHE_MAX) remoteCache.delete(remoteCache.keys().next().value as string);
      });
    };
    // A selection answered moments ago is not asked about again on every toggle.
    const kept = remoteCache.get(k);
    if (!kept || Date.now() - kept.at >= REMOTE_REFRESH_MS) ask();
    const id = setInterval(ask, REMOTE_REFRESH_MS);
    return () => {
      ctl.abort();
      clearInterval(id);
      clearTimeout(retry);
      // Market figures are not remembered once their selection is left: on
      // return they could be minutes old and would pass for current. That is
      // CoinGlass's map, and equally the recorded totals, ratio and open
      // interest an estimate reply carries. A bare fallback reason is kept —
      // it holds no market data, and the re-ask corrects it.
      const left = remoteCache.get(k);
      if (left && holdsMarketData(left.reply)) remoteCache.delete(k);
    };
  }, [coin, exchange, range]);

  // Strictly this selection's reply. Like the candle cache, `remoteCache` is
  // only ever filled by the effect above, so it is empty on the server and at
  // hydration.
  const rk = coin === null ? null : remoteKey(coin, exchange, range);
  // A remembered reply with market figures older than one refresh is not
  // shown while the new ask is out (another card may have left it behind).
  const keptEntry = rk === null ? undefined : remoteCache.get(rk);
  const kept = keptEntry && (!holdsMarketData(keptEntry.reply) || Date.now() - keptEntry.at < REMOTE_REFRESH_MS) ? keptEntry.reply : undefined;
  const reply: Remote | undefined =
    rk === null || !askable
      ? undefined
      : answered !== null && answered.key === rk
        ? answered.reply
        : (kept ?? notConnected ?? undefined);

  // `estimate` is the same on every path: Sigma's own, never CoinGlass's.
  // Whether the sources split by exchange: this selection's answer when it
  // has one (our own failure to reach the route is not an answer), else what
  // the route last said for any selection, else unknown. Unknown is NOT
  // false: while a new pick's answer is out the stored choice is shown as it
  // is and the controls stay usable, so cycling never snaps back to "All".
  const answeredSplit =
    reply !== undefined && reply.source.fallbackReason !== UNREACHABLE_REASON ? reply.perExchange === true : undefined;
  const perExchange: boolean | undefined = answeredSplit ?? knownPerExchange;
  // Recorded liquidations stand apart from everything else here: they are
  // what happened in the window, not where liquidations would sit, so they
  // never become `totals` (the levels the card's headline and the map share).
  const routeTotals = reply?.totals ?? null;
  // A stale kept copy (the chain's last good figure after an upstream
  // failure) is not handed on: every consumer then reads the same rule.
  const recorded =
    routeTotals !== null && !routeTotals.estimated && !routeTotals.stale && routeTotals.basis === "recorded" && routeTotals.window === range
      ? routeTotals
      : null;
  const base = {
    range,
    onRange,
    exchange: perExchange === false ? ("all" as const) : exchange,
    onExchange,
    estimate: { heat, state: localState, levels },
    perExchange,
    recorded,
  };

  // Sigma's model, described: its own figures and the time its candles were
  // read. `error` is why an outside source is not what is shown, when the
  // route gave a reason.
  const modelFreshness = (error: string | undefined, loaded: boolean): LiqFreshness => ({
    source: MODEL_SOURCE,
    estimated: true,
    asOf: loaded ? modelAt : null,
    asOfFrom: loaded && modelAt !== null ? "fetch" : null,
    stale: loaded && modelStale,
    ...(error ? { error } : {}),
  });
  const modelTotals = (error: string | undefined, shown: LiquidationHeat | null): LiqTotals => ({
    ...modelFreshness(error, shown !== null),
    longUsd: shown?.longUsd ?? null,
    shortUsd: shown?.shortUsd ?? null,
    unit: "usd",
    venues: null,
    window: range,
    perExchange: false,
  });
  /** The estimate on screen, with the route's reasons (if any) attached. */
  const asEstimate = (totalsError?: string, heatError?: string) => ({
    totals: modelTotals(totalsError, heat),
    heatmap: modelFreshness(heatError, heat !== null),
  });
  const unreachable = reply?.source.fallbackReason === UNREACHABLE_REASON ? UNREACHABLE_REASON : undefined;
  const heatWhy = reply?.heatmap?.error ?? unreachable;
  // The model's totals are the estimate's levels: they are shown for the
  // same reason the estimate's map is. The route's totals are recorded
  // liquidations (the only totals a source serves), so their lookup's
  // reasons ("no data", a rate limit) say nothing about the levels and stay
  // with the recorded figure, never on the model's line.
  const totalsWhy = heatWhy;
  // An outside STANDING total in US dollars stands on its own beside any map.
  // One in a source's own intensity only means something beside that
  // source's map, so it is used only where that map is what `heat` is.
  const outsideTotals = routeTotals !== null && !routeTotals.estimated && routeTotals.basis !== "recorded" ? routeTotals : null;
  const usdTotals = outsideTotals !== null && outsideTotals.unit === "usd" ? outsideTotals : null;
  /** CoinGlass's map's own standing totals (its intensity), under the map's
   *  freshness: what the totals line says when the map is CoinGlass's and the
   *  route's totals are recorded ones. */
  const mapTotals = (r: Remote): LiqTotals | null =>
    r.heat !== null && r.heatmap !== null && !r.heatmap.estimated
      ? {
          ...r.heatmap,
          longUsd: r.heat.longUsd,
          shortUsd: r.heat.shortUsd,
          unit: "intensity",
          venues: null,
          window: range,
          perExchange: r.perExchange,
        }
      : null;

  if (!market || coin === null) return { ...base, heat, state: localState, source: PLAIN_ESTIMATE, extras: null, ...asEstimate() };
  if (!askable) {
    return {
      ...base,
      heat,
      state: localState,
      source: estimateBecause(`CoinGlass was not asked: ${tickerOf(coin)} is not a plain coin symbol`),
      extras: null,
      ...asEstimate(),
    };
  }
  // Nothing is known for this selection yet. A caller that will draw
  // CoinGlass's map gets no picture, rather than the testnet estimate flashing
  // up and then being swapped for real-market data; a caller that only ever
  // draws the estimate keeps it, as it did before there was an outside source.
  if (reply === undefined) {
    return outsideHeat
      ? {
          ...base,
          heat: null,
          state: "loading",
          source: CHECKING,
          extras: null,
          totals: modelTotals(undefined, null),
          heatmap: modelFreshness(undefined, false),
        }
      : { ...base, heat, state: localState, source: PLAIN_ESTIMATE, extras: null, ...asEstimate() };
  }
  if (reply.source.kind === "coinglass" && reply.heat !== null) {
    if (outsideHeat) {
      return {
        ...base,
        heat: reply.heat,
        state: "ready",
        source: reply.source,
        extras: reply.extras,
        totals: outsideTotals ?? mapTotals(reply) ?? modelTotals(totalsWhy, heat),
        // readReply refuses an outside map without its freshness block, so
        // the fallback here is unreachable; it exists for the type only.
        heatmap: reply.heatmap ?? modelFreshness(heatWhy, false),
      };
    }
    // Served, but this caller cannot label it: the estimate, and the reason.
    return {
      ...base,
      heat,
      state: localState,
      source: NOT_SHOWN,
      extras: null,
      totals: usdTotals ?? modelTotals(totalsWhy, heat),
      heatmap: modelFreshness(heatWhy, heat !== null),
    };
  }
  // CoinGlass is not serving its map for this selection: the one estimate
  // there is — the test network's, whichever exchange was picked — with the
  // reason. Its own figures beside the map still come through when it served
  // them; each carries the sentence that labels it.
  return {
    ...base,
    heat,
    state: localState,
    source: reply.source,
    extras: reply.extras,
    totals: usdTotals ?? modelTotals(totalsWhy, heat),
    heatmap: modelFreshness(heatWhy, heat !== null),
  };
}
