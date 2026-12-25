// Hyperliquid public market data (the `info` endpoint). READ-ONLY: no wallet,
// no key, no signature. Nothing in this file can place or cancel an order.
import type { Bar } from "@/features/max-ai/types";
import { bookQueryString } from "../bookQuery";
import { candleQueryString } from "../candleQuery";
import { HL_ENDPOINTS, HL_MAINNET_INFO_URL } from "../config";
import { marginTiersQueryString } from "../marginTiersQuery";
import { reportReadFailure } from "../readReport";
import { noteRateLimited, type VenueNet } from "./readBudget";
import { readsFromMainnet } from "./readNetwork";

/** The chart's timeframe row. */
export const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const;
export type Interval = (typeof INTERVALS)[number];
/** Every candle length the app reads: the chart's row plus the month ("1M",
 *  the Confidence timeframe's longest). The month is not on the chart's row,
 *  where the one-minute "1m" is drawn upper-case and would read the same.
 *  The venue is case-sensitive: "1m" is a minute, "1M" a month. */
export type CandleInterval = Interval | "1M";

export const INTERVAL_MS: Record<CandleInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
  // The venue's month candles are fixed 30-day buckets aligned to the epoch
  // (checked live 2026-11-28), not calendar months.
  "1M": 2_592_000_000,
};

export interface PerpMarket {
  coin: string;
  szDecimals: number;
  maxLeverage: number;
  markPx: number;
  oraclePx: number;
  change24h: number | null;
  /** 24h notional volume, USD. */
  volume24h: number;
  /** Hourly funding rate as a fraction (0.0000125 = 0.00125%/h). */
  funding: number;
  /** Open interest in USD (contracts × mark). */
  openInterest: number;
  /** Premium to the oracle as a fraction (0.0005 = 0.05%), or null when the
   *  venue sends none. Never defaulted to 0: zero is a real reading. */
  premium: number | null;
  /** Impact bid / ask — the raw ingredients of the premium. Null when absent. */
  impactBid: number | null;
  impactAsk: number | null;
  /** Key for the market's margin tiers; see fetchMarginTiers. */
  marginTableId: number;
  /** Which of the strip's four figures the venue did NOT send as a number
   *  in this reply. `volume24h`, `funding` and `openInterest` above read 0
   *  in that case (the models that consume them need a number), and a
   *  surface that prints them must print "—" for a field listed here
   *  rather than that 0. Empty on a normal reply. */
  absent: readonly ("oracle" | "volume" | "openInterest" | "funding")[];
}

export interface BookLevel {
  px: number;
  sz: number;
}
export interface Book {
  coin: string;
  bids: BookLevel[];
  asks: BookLevel[];
}

/** One read of the venue's public info. It throws `HL_INFO_<status>` for an
 *  answer that is not a success, and with `timeoutMs` it throws
 *  `HL_INFO_TIMEOUT` when no answer has come in that time: a request that
 *  never answers never fails either, and its reader would wait on it for
 *  ever. readFailure.ts reads both codes. The limit is a controller and a
 *  timer, not `AbortSignal.timeout` / `.any`, which older Safari lacks. */
async function info<T>(
  body: Record<string, unknown>,
  signal?: AbortSignal,
  url = `${HL_ENDPOINTS.http}/info`,
  timeoutMs?: number
): Promise<T> {
  const limit = timeoutMs && timeoutMs > 0 ? new AbortController() : null;
  let timedOut = false;
  const timer = limit
    ? setTimeout(() => {
        timedOut = true;
        limit.abort();
      }, timeoutMs)
    : undefined;
  // The caller's own abort still ends the read.
  const onAbort = () => limit?.abort();
  if (limit && signal) {
    if (signal.aborted) limit.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: limit ? limit.signal : signal,
    });
    if (!res.ok) {
      // Refused for rate: the polls to that network stand down (readBudget.ts).
      if (res.status === 429) noteRateLimited(url === HL_MAINNET_INFO_URL ? "mainnet" : "testnet");
      throw new Error(`HL_INFO_${res.status}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (timedOut) throw new Error("HL_INFO_TIMEOUT");
    throw err;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (limit && signal) signal.removeEventListener("abort", onAbort);
  }
}

/** How long a candle read may take before it counts as failed. The answer
 *  is tens of kilobytes and comes in under a second on a working line. */
export const CANDLE_READ_TIMEOUT_MS = 15_000;

// ── When this browser cannot read the venue ─────────────────────────────────
// The two reads the chart waits on (the market list and the candles) go from
// the viewer's browser straight to the venue, and some browsers cannot make
// them: the venue counts reads per network address (readBudget.ts), so an
// address shared with strangers (a VPN's, a relay's, an office's) can be
// refused whatever this page does, and some networks do not reach the venue
// at all. Both are public data, so the page's own server can read them
// instead: GET /api/perps/markets and /api/perps/candles
// (server/venueReads.ts), tried when the venue fails and before the failure
// is shown. The failure is reported either way (readReport.ts), so what was
// wrong on a machine nobody can look at is in the server's log.
// THE ORDER BOOK goes the same way since 2026-12-08 (GET /api/perps/book):
// on the laptop this was built for the chart then drew and the book stayed
// empty, because the book's one read and its live feed both went to the
// venue that browser cannot reach (bookFeed.ts is how the page uses it).
//
// Only in a browser. On the server these functions are the direct read, and
// they are what those routes call.
//
// Nothing an order needs comes this way: a send reads its own price from the
// venue through its own client (exec.ts), and is refused by the venue itself
// when the venue cannot be reached.

/** After the venue failed this browser and the server did not, reads to that
 *  network ask the server FIRST for this long, so a venue that takes its
 *  whole time limit to fail is not waited on again for every read. */
const SIGMA_FIRST_MS = 60_000;
/** How long the server's answer is waited for. */
const SIGMA_READ_TIMEOUT_MS = 20_000;
const sigmaFirstUntil: Record<VenueNet, number> = { testnet: 0, mainnet: 0 };

/** True while reads to `net` ask this app's server first: the venue is not
 *  being asked, so a poll that goes this way has no stand-down to wait out. */
export const asksSigmaFirst = (net: VenueNet): boolean => typeof window !== "undefined" && Date.now() < sigmaFirstUntil[net];

/** For checks only: forget which network's reads ask the server first. */
export function resetSigmaFirstForCheck() {
  sigmaFirstUntil.testnet = 0;
  sigmaFirstUntil.mainnet = 0;
}

/** One GET of this app's own server, with a time limit and the caller's
 *  abort. Throws `SIGMA_FALLBACK_<status>` for an answer that is not a
 *  success and `SIGMA_FALLBACK_TIMEOUT` for none in time. */
async function sigmaGet<T>(path: string, signal?: AbortSignal, timeoutMs = SIGMA_READ_TIMEOUT_MS): Promise<T> {
  const limit = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    limit.abort();
  }, timeoutMs);
  const onAbort = () => limit.abort();
  if (signal) {
    if (signal.aborted) limit.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(path, { signal: limit.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`SIGMA_FALLBACK_${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    if (timedOut) throw new Error("SIGMA_FALLBACK_TIMEOUT");
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

const words = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** `direct`, and when that fails, `viaSigma`. What is thrown is always the
 *  DIRECT read's error: the chart's card says why this browser could not read
 *  the venue, not what the server said about it. A caller that gave up (its
 *  signal aborted) is never answered from the other source. */
async function withSigmaFallback<T>(o: {
  net: VenueNet;
  what: "markets" | "candles" | "book" | "tiers" | "account" | "orders";
  market: string | null;
  signal?: AbortSignal;
  direct: () => Promise<T>;
  viaSigma: () => Promise<T>;
}): Promise<T> {
  if (typeof window === "undefined") return o.direct();
  const sigmaFirst = Date.now() < sigmaFirstUntil[o.net];
  let via = "";
  if (sigmaFirst) {
    try {
      return await o.viaSigma();
    } catch (err) {
      if (o.signal?.aborted) throw err;
      // The server could not either: the venue is asked, as it always was.
      via = words(err);
    }
  }
  try {
    return await o.direct();
  } catch (direct) {
    if (o.signal?.aborted) throw direct;
    if (sigmaFirst) {
      reportReadFailure(o.what, o.market, direct, false, via);
      throw direct;
    }
    try {
      const value = await o.viaSigma();
      sigmaFirstUntil[o.net] = Date.now() + SIGMA_FIRST_MS;
      reportReadFailure(o.what, o.market, direct, true, "ok");
      return value;
    } catch (err) {
      if (!o.signal?.aborted) reportReadFailure(o.what, o.market, direct, false, words(err));
      throw direct;
    }
  }
}

/** The same rule and the same GET, for a read this file does not make: a
 *  signed-in tester's own account (accountFallback.ts). */
export { withSigmaFallback as readWithSigmaFallback, sigmaGet };

interface RawMeta {
  universe: {
    name: string;
    szDecimals: number;
    maxLeverage: number;
    marginTableId?: number;
    isDelisted?: boolean;
  }[];
  marginTables?: [number, RawMarginTable][];
}
interface RawMarginTable {
  description: string;
  /** `lowerBound` is USDC notional, as a string. */
  marginTiers: { lowerBound: string; maxLeverage: number }[];
}
interface RawCtx {
  funding: string;
  openInterest: string;
  prevDayPx: string;
  dayNtlVlm: string;
  oraclePx: string;
  markPx: string;
  premium?: string | null;
  /** [impactBid, impactAsk]. */
  impactPxs?: string[] | null;
}

/** The venue's answer to `metaAndAssetCtxs` as its two lists, or `code`
 *  thrown when it is anything else (an error object, a proxy's own JSON, a
 *  list of the wrong things): a failed read, said as such. Without this a
 *  reader that takes the answer apart throws a TypeError, and the chart's
 *  error card reads a TypeError as "the request did not get through"
 *  (readFailure.ts), which a wrong answer is not. */
function metaAndCtxs(raw: unknown, code: string): [RawMeta, RawCtx[]] {
  const pair: unknown[] = Array.isArray(raw) ? raw : [];
  const meta = pair[0] as RawMeta | null | undefined;
  const ctxs = pair[1];
  if (!meta || typeof meta !== "object" || !Array.isArray(meta.universe) || !Array.isArray(ctxs)) throw new Error(code);
  return [meta, ctxs as RawCtx[]];
}

/** A venue string as a number, or null when it is absent or not a number. */
const numOrNull = (v: string | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The test network's market list: from the venue, and in a browser from
 *  this app's own server when the venue fails (see "When this browser cannot
 *  read the venue" above). */
export function fetchMarkets(signal?: AbortSignal): Promise<PerpMarket[]> {
  return withSigmaFallback({
    net: "testnet",
    what: "markets",
    market: null,
    signal,
    direct: () => fetchMarketsDirect(signal),
    viaSigma: async () => {
      const body = await sigmaGet<{ markets?: unknown }>("/api/perps/markets", signal);
      const list = Array.isArray(body?.markets) ? (body.markets as (PerpMarket | null)[]) : null;
      const markets = list?.filter(
        (m): m is PerpMarket => m != null && typeof m.coin === "string" && Number.isFinite(m.markPx) && m.markPx > 0 && Array.isArray(m.absent)
      );
      if (!markets || markets.length === 0) throw new Error("SIGMA_FALLBACK_SHAPE");
      // The one figure that can be "not a number" in the venue's own reply
      // (an oracle price it did not send; `absent` says so) crosses JSON as
      // null: put back what the direct read would have held.
      return markets.map((m) => (typeof m.oraclePx === "number" ? m : { ...m, oraclePx: NaN }));
    },
  });
}

/** The same list, from the venue and nowhere else. */
export async function fetchMarketsDirect(signal?: AbortSignal): Promise<PerpMarket[]> {
  const [meta, ctxs] = metaAndCtxs(await info<unknown>({ type: "metaAndAssetCtxs" }, signal), "HL_MARKETS_SHAPE");
  const out: PerpMarket[] = [];
  meta.universe.forEach((u, i) => {
    const c = ctxs[i];
    if (!u || !c || u.isDelisted) return;
    const mark = Number(c.markPx);
    const prev = Number(c.prevDayPx);
    if (!Number.isFinite(mark) || mark <= 0) return;
    const absent: PerpMarket["absent"][number][] = [];
    const oracle = numOrNull(c.oraclePx);
    if (oracle === null || oracle <= 0) absent.push("oracle");
    if (numOrNull(c.dayNtlVlm) === null) absent.push("volume");
    if (numOrNull(c.openInterest) === null) absent.push("openInterest");
    if (numOrNull(c.funding) === null) absent.push("funding");
    out.push({
      coin: u.name,
      szDecimals: u.szDecimals,
      maxLeverage: u.maxLeverage,
      markPx: mark,
      oraclePx: Number(c.oraclePx),
      change24h: prev > 0 ? ((mark - prev) / prev) * 100 : null,
      volume24h: Number(c.dayNtlVlm) || 0,
      funding: Number(c.funding) || 0,
      openInterest: (Number(c.openInterest) || 0) * mark,
      premium: numOrNull(c.premium),
      impactBid: numOrNull(c.impactPxs?.[0]),
      impactAsk: numOrNull(c.impactPxs?.[1]),
      // Live universes always carry the id. Markets with a single flat tier
      // use their max leverage AS the id (SOL: maxLeverage 10, id 10), so
      // that is the venue's own convention, not a guess, if it is ever absent.
      marginTableId: u.marginTableId ?? u.maxLeverage,
      absent,
    });
  });
  return out.sort((a, b) => b.volume24h - a.volume24h);
}

// ── Mainnet market context, READ-ONLY ───────────────────────────────────────
// The whole header strip is mainnet's: the big price and 24h change (mark and
// prevDayPx) and the four market figures (oracle, 24h volume, open interest,
// funding), all read from its PUBLIC info endpoint: one unsigned
// POST of {"type":"metaAndAssetCtxs"}, no key, no wallet, no user data. This
// is the only request that goes to mainnet; nothing here can sign, send or
// place anything, and execution stays on the test network.

/** One mainnet market's four strip figures, keyed by coin NAME (the asset
 *  indexes differ between networks). Same units as PerpMarket. */
export interface MainnetMarketContext {
  oraclePx: number;
  /** 24h notional volume, USD. */
  volume24h: number;
  /** Open interest in USD (contracts × mainnet mark). */
  openInterest: number;
  /** Hourly funding rate as a fraction. */
  funding: number;
  /** Mainnet's mark, for the strip's big price (founder, 2026-11-22). Null
   *  when mainnet did not send a positive number: the strip prints "—". */
  markPx: number | null;
  /** 24h change in percent, from mainnet's mark and prevDayPx in this same
   *  reply. Null when either is missing or not positive. */
  change24h: number | null;
  /** The same 24h move in dollars (mark − prevDayPx), shown left of the
   *  percent. Null exactly when change24h is. */
  change24hUsd: number | null;
  /** Fields mainnet did not send as a number; the strip prints "—" for them. */
  absent: PerpMarket["absent"];
}

export async function fetchMainnetMarketContext(
  signal?: AbortSignal,
  /** A builder venue ("xyz"), whose markets come back named "xyz:NVDA";
   *  "" (the default) for the main venue. */
  dex = ""
): Promise<ReadonlyMap<string, MainnetMarketContext>> {
  const res = await fetch(HL_MAINNET_INFO_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" }),
    signal,
  });
  if (!res.ok) {
    if (res.status === 429) noteRateLimited("mainnet");
    throw new Error(`HL_MAINNET_INFO_${res.status}`);
  }
  const [meta, ctxs] = metaAndCtxs((await res.json()) as unknown, "HL_MAINNET_INFO_SHAPE");
  const out = new Map<string, MainnetMarketContext>();
  meta.universe.forEach((u, i) => {
    const c = ctxs[i];
    if (!u || !c || u.isDelisted) return;
    const absent: PerpMarket["absent"][number][] = [];
    const oracle = numOrNull(c.oraclePx);
    const volume = numOrNull(c.dayNtlVlm);
    const oi = numOrNull(c.openInterest);
    const mark = numOrNull(c.markPx);
    const funding = numOrNull(c.funding);
    const prevDay = numOrNull(c.prevDayPx);
    if (oracle === null || oracle <= 0) absent.push("oracle");
    if (volume === null) absent.push("volume");
    if (oi === null || mark === null || mark <= 0) absent.push("openInterest");
    if (funding === null) absent.push("funding");
    const markOk = mark !== null && mark > 0 ? mark : null;
    out.set(u.name, {
      oraclePx: oracle ?? 0,
      volume24h: volume ?? 0,
      openInterest: oi !== null && mark !== null ? oi * mark : 0,
      funding: funding ?? 0,
      markPx: markOk,
      change24h: markOk !== null && prevDay !== null && prevDay > 0 ? ((markOk - prevDay) / prevDay) * 100 : null,
      change24hUsd: markOk !== null && prevDay !== null && prevDay > 0 ? markOk - prevDay : null,
      absent,
    });
  });
  return out;
}

const parseTiers = (t: RawMarginTable | null | undefined) =>
  (Array.isArray(t?.marginTiers) ? t.marginTiers : [])
    .map((x) => ({ lowerBound: Number(x.lowerBound), maxLeverage: Number(x.maxLeverage) }))
    .filter((x) => Number.isFinite(x.lowerBound) && Number.isFinite(x.maxLeverage) && x.maxLeverage > 0)
    .sort((a, b) => a.lowerBound - b.lowerBound);

/** How long one read of a margin table may take before it counts as failed
 *  (each of its two requests). Without a limit a request that never answers
 *  never fails either, and the side bands that wait on the table would wait
 *  for ever with nothing said. */
export const MARGIN_TIERS_READ_TIMEOUT_MS = 10_000;

/** The margin tiers for one table, lowest notional first: from the venue,
 *  and in a browser from this app's own server when the venue fails (see
 *  "When this browser cannot read the venue" above). The liquidation
 *  estimate is built on them, so with no tiers there are no side bands, no
 *  liquidation levels and no heat: on the laptop the fallback was built for,
 *  the chart and the book then drew and those stayed away (founder,
 *  2026-12-08: "the side bands … do not appear on the MacBook with the
 *  toggle on … They must draw on every machine"). Throws when the venue
 *  returns no tiers — the caller shows "unavailable", it never assumes a
 *  tier. */
export function fetchMarginTiers(
  marginTableId: number,
  signal?: AbortSignal,
  where: { url?: string; dex?: string } = {}
): Promise<MarginTierRow[]> {
  const net: VenueNet = where.url === HL_MAINNET_INFO_URL ? "mainnet" : "testnet";
  const dex = where.dex ?? "";
  return withSigmaFallback({
    net,
    what: "tiers",
    market: null,
    signal,
    direct: () => fetchMarginTiersFrom(net, marginTableId, dex, signal),
    viaSigma: async () => {
      const body = await sigmaGet<{ tiers?: unknown }>(`/api/perps/margin-tiers?${marginTiersQueryString({ net, dex, id: marginTableId })}`, signal);
      const tiers = Array.isArray(body?.tiers)
        ? (body.tiers as ({ lowerBound?: unknown; maxLeverage?: unknown } | null)[])
            .map((t) => ({ lowerBound: Number(t?.lowerBound), maxLeverage: Number(t?.maxLeverage) }))
            .filter((t) => Number.isFinite(t.lowerBound) && t.lowerBound >= 0 && Number.isFinite(t.maxLeverage) && t.maxLeverage > 0)
            .sort((a, b) => a.lowerBound - b.lowerBound)
        : [];
      // No tiers is no answer: a tier is never assumed.
      if (tiers.length === 0) throw new Error("SIGMA_FALLBACK_SHAPE");
      return tiers;
    },
  });
}

export type MarginTierRow = { lowerBound: number; maxLeverage: number };

const infoUrlOf = (net: VenueNet) => (net === "mainnet" ? HL_MAINNET_INFO_URL : `${HL_ENDPOINTS.http}/info`);

/** The margin tables the venue's `meta` LISTS on `net` (a builder venue's
 *  own list when `dex` names one), each with its tiers. That is only the
 *  multi-tier tables (ids 50 and up on testnet); see fetchMarginTable for the
 *  rest. One request, whichever table is wanted. */
export async function fetchListedMarginTables(net: VenueNet, dex = "", signal?: AbortSignal): Promise<[number, MarginTierRow[]][]> {
  // A builder venue keeps its own table list: its `meta` is asked by name.
  const meta = await info<RawMeta | null>(dex ? { type: "meta", dex } : { type: "meta" }, signal, infoUrlOf(net), MARGIN_TIERS_READ_TIMEOUT_MS);
  const tables: unknown[] = Array.isArray(meta?.marginTables) ? meta.marginTables : [];
  const out: [number, MarginTierRow[]][] = [];
  for (const row of tables) {
    if (Array.isArray(row) && typeof row[0] === "number") out.push([row[0], parseTiers(row[1] as RawMarginTable | null)]);
  }
  return out;
}

/** One table by its id, with the `marginTable` request: how a flat
 *  single-tier table, which `meta` does not list and most markets point at,
 *  is read. Empty when the venue has no tiers for it. */
export async function fetchMarginTable(net: VenueNet, marginTableId: number, signal?: AbortSignal): Promise<MarginTierRow[]> {
  return parseTiers(
    await info<RawMarginTable | null>({ type: "marginTable", id: marginTableId }, signal, infoUrlOf(net), MARGIN_TIERS_READ_TIMEOUT_MS)
  );
}

/** The same tiers, from the venue's `net` and nowhere else: the listed table
 *  where `meta` lists it, the `marginTable` request where it does not. */
export async function fetchMarginTiersFrom(net: VenueNet, marginTableId: number, dex = "", signal?: AbortSignal): Promise<MarginTierRow[]> {
  const listed = (await fetchListedMarginTables(net, dex, signal)).find(([id]) => id === marginTableId)?.[1] ?? [];
  const tiers = listed.length > 0 ? listed : await fetchMarginTable(net, marginTableId, signal);
  if (tiers.length === 0) throw new Error("HL_MARGIN_TIERS_MISSING");
  return tiers;
}

/** The builder venue in a coin's name ("xyz" in "xyz:NVDA"), or "" for the
 *  main venue. */
export const dexOf = (coin: string): string => {
  const i = coin.indexOf(":");
  return i < 0 ? "" : coin.slice(0, i);
};

/** One key per margin table AS READ: the same id on two networks, or on two
 *  venues, is two different tables. Caches of tiers are keyed by this. */
export const marginTiersKey = (m: { coin: string; marginTableId: number }): string =>
  `${readsFromMainnet(m.coin) ? "mainnet" : "testnet"}|${dexOf(m.coin)}|${m.marginTableId}`;

/** fetchMarginTiers for a key from marginTiersKey. */
export function fetchMarginTiersByKey(key: string, signal?: AbortSignal) {
  const [net, dex, id] = key.split("|");
  return fetchMarginTiers(Number(id), signal, {
    url: net === "mainnet" ? HL_MAINNET_INFO_URL : undefined,
    dex: dex || undefined,
  });
}

export interface RawCandle {
  t: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
}

export const candleToBar = (c: RawCandle): Bar => ({
  time: Math.floor(c.t / 1000),
  open: Number(c.o),
  high: Number(c.h),
  low: Number(c.l),
  close: Number(c.c),
  volume: Number(c.v),
});

/** A market's latest `count` candles: from the venue, on the network its
 *  read-only data comes from (readNetwork.ts), and in a browser from this
 *  app's own server when the venue fails (see "When this browser cannot read
 *  the venue" above). `net` names the network outright, for a reader that
 *  shows the real market whatever the test network lists (the phone). */
export function fetchCandles(
  coin: string,
  interval: CandleInterval,
  count = 240,
  signal?: AbortSignal,
  net: VenueNet = readsFromMainnet(coin) ? "mainnet" : "testnet"
): Promise<Bar[]> {
  return withSigmaFallback({
    net,
    what: "candles",
    market: `${coin}, ${interval}`,
    signal,
    direct: () => fetchCandlesFrom(net, coin, interval, count, signal),
    viaSigma: async () => {
      const body = await sigmaGet<{ bars?: unknown }>(`/api/perps/candles?${candleQueryString({ net, coin, interval, count })}`, signal);
      if (!Array.isArray(body?.bars)) throw new Error("SIGMA_FALLBACK_SHAPE");
      return (body.bars as (Bar | null)[]).filter((b): b is Bar => b != null && Number.isFinite(b.time) && Number.isFinite(b.close));
    },
  });
}

/** The same candles, from the venue's `net` and nowhere else. */
export async function fetchCandlesFrom(
  net: VenueNet,
  coin: string,
  interval: CandleInterval,
  count = 240,
  signal?: AbortSignal
): Promise<Bar[]> {
  const endTime = Date.now();
  const startTime = endTime - count * INTERVAL_MS[interval];
  const raw = await info<RawCandle[]>(
    { type: "candleSnapshot", req: { coin, interval, startTime, endTime } },
    signal,
    net === "mainnet" ? HL_MAINNET_INFO_URL : `${HL_ENDPOINTS.http}/info`,
    CANDLE_READ_TIMEOUT_MS
  );
  // An answer that is not a list of candles (an error object, a proxy's
  // page parsed as something else) is a failed read, said as such.
  if (!Array.isArray(raw)) throw new Error("HL_CANDLES_SHAPE");
  return raw.map(candleToBar).filter((b) => Number.isFinite(b.close));
}

/** One hour of a market's funding: the hour's start in ms, and the rate
 *  paid for it, as a fraction. */
export interface FundingHour {
  time: number;
  rate: number;
}

/** A market's funding history between two times, oldest first, from MAINNET
 *  (read-only public info, no key, no wallet, no user data), like the strip's
 *  hourly funding figure it charts: the funding view never reads the test
 *  network's rates. The venue returns at most 500 rows, the oldest from
 *  `startTime`, so a caller asks for no more than that many hours at once
 *  (funding.ts). Rows that are not numbers are left out. */
export async function fetchFundingHistory(
  coin: string,
  startTime: number,
  endTime: number,
  signal?: AbortSignal
): Promise<FundingHour[]> {
  const raw = await info<{ time: number; fundingRate: string }[]>(
    { type: "fundingHistory", coin, startTime, endTime },
    signal,
    HL_MAINNET_INFO_URL
  );
  if (!Array.isArray(raw)) throw new Error("HL_FUNDING_SHAPE");
  return raw
    .map((r) => ({ time: Number(r.time), rate: Number(r.fundingRate) }))
    .filter((r) => Number.isFinite(r.time) && r.time > 0 && Number.isFinite(r.rate));
}

export interface RawBook {
  coin: string;
  levels: [{ px: string; sz: string }[], { px: string; sz: string }[]];
}

export const parseBook = (raw: RawBook): Book => ({
  coin: raw.coin,
  bids: raw.levels[0].map((l) => ({ px: Number(l.px), sz: Number(l.sz) })),
  asks: raw.levels[1].map((l) => ({ px: Number(l.px), sz: Number(l.sz) })),
});

/** How long one read of the book may take before it counts as failed. The
 *  answer is a few kilobytes; the book is asked for again every second or
 *  two while the live feed is silent (bookFeed.ts), so a read that hangs
 *  must not hold the next one for long. */
export const BOOK_READ_TIMEOUT_MS = 5_000;
/** And how long this app's server is given for the same read. */
const SIGMA_BOOK_TIMEOUT_MS = 6_000;

/** A level as this app holds it, or null when it is not one. */
const asLevel = (l: unknown): BookLevel | null => {
  const v = l as { px?: unknown; sz?: unknown } | null;
  return v != null && typeof v === "object" && typeof v.px === "number" && Number.isFinite(v.px) && typeof v.sz === "number" && Number.isFinite(v.sz)
    ? { px: v.px, sz: v.sz }
    : null;
};
/** One side of a book that crossed JSON: every level, or null when any
 *  entry is not a level (a book with a hole in it is not the book). */
function asSide(side: unknown): BookLevel[] | null {
  if (!Array.isArray(side)) return null;
  const out: BookLevel[] = [];
  for (const l of side) {
    const level = asLevel(l);
    if (!level) return null;
    out.push(level);
  }
  return out;
}

/** A market's order book as it stands: from the venue, on the network its
 *  read-only data comes from (readNetwork.ts), and in a browser from this
 *  app's own server when the venue fails (see "When this browser cannot read
 *  the venue" above). */
export function fetchBook(coin: string, signal?: AbortSignal): Promise<Book> {
  const net: VenueNet = readsFromMainnet(coin) ? "mainnet" : "testnet";
  return withSigmaFallback({
    net,
    what: "book",
    market: coin,
    signal,
    direct: () => fetchBookFrom(net, coin, signal),
    viaSigma: async () => {
      const body = await sigmaGet<{ book?: { coin?: unknown; bids?: unknown; asks?: unknown } | null }>(
        `/api/perps/book?${bookQueryString({ net, coin })}`,
        signal,
        SIGMA_BOOK_TIMEOUT_MS
      );
      const bids = asSide(body?.book?.bids);
      const asks = asSide(body?.book?.asks);
      // The book asked for, whole, or the read has failed.
      if (body?.book?.coin !== coin || !bids || !asks) throw new Error("SIGMA_FALLBACK_SHAPE");
      return { coin, bids, asks };
    },
  });
}

/** The same book, from the venue's `net` and nowhere else. */
export async function fetchBookFrom(net: VenueNet, coin: string, signal?: AbortSignal): Promise<Book> {
  const raw = await info<unknown>(
    { type: "l2Book", coin },
    signal,
    net === "mainnet" ? HL_MAINNET_INFO_URL : `${HL_ENDPOINTS.http}/info`,
    BOOK_READ_TIMEOUT_MS
  );
  // An answer that is not a book (null for a market the venue does not
  // list, an error object, a proxy's page) is a failed read, said as such:
  // taking it apart would throw a TypeError, which reads as "the request
  // did not get through" (readFailure.ts).
  const levels = (raw as { levels?: unknown } | null)?.levels;
  if (raw == null || typeof raw !== "object" || !Array.isArray(levels) || !Array.isArray(levels[0]) || !Array.isArray(levels[1])) {
    throw new Error("HL_BOOK_SHAPE");
  }
  return parseBook(raw as RawBook);
}
