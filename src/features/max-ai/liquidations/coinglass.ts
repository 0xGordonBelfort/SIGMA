// Server-only CoinGlass client for the liquidation card: asks CoinGlass's
// documented v4 API for a liquidation heatmap, an account long/short ratio
// and current open interest, and reduces each reply to Sigma's own shapes
// (LiquidationHeat / LiqExtras / LiqSource).
//
// It must never: run in the browser or send the key anywhere but the
// CG-API-KEY header (the key is read only as process.env.COINGLASS_API_KEY,
// and "unset" is a normal state that makes NO request); put the key, the
// upstream message or the upstream body in a reply, a log or an error; relay
// a raw CoinGlass payload (their API terms forbid proxying — only the reduced
// shape leaves this file); throw out of getLiquidations; invent a figure a
// reply did not carry (a missing source is null plus a plain reason); average
// exchanges into a ratio CoinGlass does not publish; or call anything that
// is not a read-only GET on CoinGlass. Nothing here can place, change or
// cancel an order.
//
// SEEN LIVE on the Hobbyist key (2026-11-23 UTC; the reply header
// api-key-max-limit said 30): the RECORDED liquidations (exchange-list with
// range=1d, aggregated-history at 4h up to 181 rows), the account ratio at 4h
// and 1d on the five-exchange endpoint, open interest and the coin list. The
// recorded figures are numbers in US dollars; the per-pair history sends them
// as strings, so every amount goes through num(). "All" in exchange-list is
// the sum of the other rows (checked: 132.5M = the ten venues' rows), and
// Kraken has no row and an empty history — CoinGlass records no Kraken
// liquidations. REFUSED on Hobbyist: every liquidation heatmap (401 "Upgrade
// plan", Professional and above), the ratio at 1h (403) and Hyperliquid's own
// ratio endpoint at any interval (401); exchange-list range=7d answers code
// 500. The HEATMAP mapping below is still written from the documented shapes
// only (research file research-coinglass.md, corrected by verify-coinglass.md;
// section numbers in the comments refer to the research file).
// coinglass.check.ts proves the mappings on fixtures of both kinds.
//
// THE ONE ASSUMPTION THE DOCS DO NOT SETTLE: how dense
// `liquidation_leverage_data` is. The docs give only "[x index, y index,
// intensity]" and a two-point example. mapHeatmap reads it as a STANDING MAP —
// a level that is on the map at a candle has a triplet at that candle — and
// checks that the reply behaves that way (most levels on the newest candle are
// on the one before it too). If CoinGlass instead sends one triplet where a
// level BEGINS and leaves the chart to extend it, that check fails and the
// reply is refused as "could not read" rather than drawn wrongly. With a real
// payload in hand, that is the first thing to look at: an event-shaped payload
// needs each level carried forward until a later candle's high/low crosses it.
import "server-only";
import { unstable_cache } from "next/cache";
import {
  LIQ_EXCHANGES,
  LIQ_RANGES,
  type LiqExchange,
  type LiqExtras,
  type LiqRange,
  type LiqSource,
  type LiquidationHeat,
} from "../core/analysisTypes";
import { HEAVIER_RATIO } from "../core/liquidation";
import {
  HEAT_CLUSTER_BAND_PCT,
  HEAT_MAX_CLUSTERS_PER_SIDE,
  clusterHeatLevels,
  type HeatLevel,
} from "../core/liquidationHeat";

// ── What leaves this file ────────────────────────────────────────────────────
export interface LiquidationsReply {
  heat: LiquidationHeat | null;
  extras: LiqExtras | null;
  source: LiqSource;
  /** When Sigma READ the heat map from CoinGlass, epoch ms — the time of the
   *  upstream request, not of this call (answers are cached for a minute, and
   *  the card's "last updated" must not restart on every cache hit). Set only
   *  when `heat` is. Not CoinGlass's own update_time, which is not read. */
  fetchedAt?: number;
}
export interface LiquidationsQuery {
  coin: string;
  exchange: LiqExchange;
  range: LiqRange;
}

/** A plain coin symbol. Checked BEFORE any request or cache key is built, so
 *  nothing a caller sends can shape a URL or grow the cache with junk keys. */
export const COIN_PATTERN = /^[A-Z0-9]{1,12}$/;
export const isLiqExchange = (v: unknown): v is LiqExchange => LIQ_EXCHANGES.some((e) => e.id === v);
export const isLiqRange = (v: unknown): v is LiqRange => LIQ_RANGES.some((r) => r.id === v);

/** Validates the three inputs. The messages are plain and name only the
 *  parameter — never the value sent. */
export function parseLiquidationsQuery(raw: {
  coin: unknown;
  exchange: unknown;
  range: unknown;
}): { ok: true; query: LiquidationsQuery } | { ok: false; message: string } {
  if (typeof raw.coin !== "string" || !COIN_PATTERN.test(raw.coin)) {
    return { ok: false, message: "coin must be 1 to 12 capital letters or digits, for example BTC" };
  }
  if (!isLiqExchange(raw.exchange)) {
    return { ok: false, message: `exchange must be one of: ${LIQ_EXCHANGES.map((e) => e.id).join(", ")}` };
  }
  if (!isLiqRange(raw.range)) {
    return { ok: false, message: `range must be one of: ${LIQ_RANGES.map((r) => r.id).join(", ")}` };
  }
  return { ok: true, query: { coin: raw.coin, exchange: raw.exchange, range: raw.range } };
}

// ── The fallback reasons (the card prints these) ─────────────────────────────
export const ESTIMATE_LABEL = "Sigma estimate · test-network data";
export const REASON_NOT_CONNECTED = "CoinGlass is not connected (no API key set)";
/** Deliberately says nothing more: the upstream message can describe the key
 *  or the plan, and neither belongs on a user's screen. */
export const REASON_REFUSED = "CoinGlass refused the request (plan or key)";
/** Code 400 has two documented meanings (§1): an invalid key, or bad
 *  parameters. It cannot be told apart without the message, which is never
 *  read, so the wording claims neither. */
export const REASON_REJECTED = "CoinGlass refused the request";
/** The HEATMAP endpoint itself refused (401/403) after the same key was
 *  served CoinGlass's lists: the key works, so it is the plan. CoinGlass's
 *  docs put every liquidation heatmap endpoint on Professional and above, so
 *  this is the expected answer on Hobbyist, Startup and Standard. It is a
 *  plain "nothing for this" (the source adapter answers "none", nothing is
 *  marked stale) and the chart quietly keeps Sigma's estimate. */
export const REASON_NOT_IN_PLAN = "CoinGlass's current plan does not include the liquidation heatmap";
/** Sigma's own ceiling (maxCallsPerMinute), not CoinGlass's. Worded apart
 *  so it is never mistaken for the upstream limit. */
export const REASON_BUDGET = "Sigma has reached its own limit on CoinGlass requests for this minute";
export const REASON_RATE_LIMIT = "CoinGlass rate limit reached";
export const REASON_NO_ANSWER = "CoinGlass did not answer";
/** A reply that arrived but is not the documented shape. Kept apart from "did
 *  not answer" because none of this was seen live: if CoinGlass's fields
 *  differ from the docs, this is the line that says so. */
export const REASON_UNREADABLE = "CoinGlass sent a reply Sigma could not read";
export const REASON_BAD_REQUEST = "The liquidation request was not valid";
// This one id is never spelled out in a sentence: its name appears only as the
// selector option and in the CoinGlass source label (and the "Asked of
// CoinGlass" line that repeats that label). Everything else — above all the
// fallback notice — says "the selected exchange".
const SELECTED = "the selected exchange";
const EXCHANGE_WORDS: Record<Exclude<LiqExchange, "hyperliquid">, string> = {
  all: "all-exchange",
  binance: "Binance",
  okx: "OKX",
  bybit: "Bybit",
  kraken: "Kraken",
};
export const reasonNoData = (exchange: LiqExchange, coin: string) =>
  exchange === "hyperliquid"
    ? `CoinGlass has no liquidation data for ${coin} on ${SELECTED}`
    : `CoinGlass has no ${EXCHANGE_WORDS[exchange]} liquidation data for ${coin}`;

const fallback = (fallbackReason: string): LiquidationsReply => ({
  heat: null,
  extras: null,
  source: { kind: "estimate", network: "testnet", label: ESTIMATE_LABEL, fallbackReason },
});

// ── The API (research §1) ────────────────────────────────────────────────────
const BASE = "https://open-api-v4.coinglass.com";
/** The attribution link the API terms ask for (research §7). */
const ATTRIBUTION_URL = "https://www.coinglass.com";
const TIMEOUT_MS = 8_000;
/** The small list lookups (pairs, coins) get less: they come before the
 *  heatmap, and the two together must stay inside what the browser waits. */
const LOOKUP_TIMEOUT_MS = 4_000;
/** One getLiquidations call answers inside this, start to finish: lookup
 *  (4 s) + heatmap (8 s) leaves the extras at least EXTRAS_MIN_MS. An extra
 *  that is later than that is left out of THIS reply (its request carries on
 *  and is cached for the next one) — the map is never held back for it. The
 *  browser waits a little longer than this (REMOTE_TIMEOUT_MS in
 *  useLiquidationHeat), so a slow but working CoinGlass is not reported as
 *  unreachable. */
const OVERALL_MS = 13_000;
const EXTRAS_MIN_MS = 1_000;
/** The CoinGlass plan's request limit per minute, counted per ACCOUNT (§1),
 *  as ASSUMED until CoinGlass has said otherwise. It is no longer the number
 *  to change when the plan changes: every CoinGlass reply carries the key's
 *  own limit in the `api-key-max-limit` header (Hobbyist sent 30, seen live
 *  2026-11-23), and the live ceiling follows that header (planCallsPerMinute)
 *  — an upgrade to Professional (1,200 a minute on CoinGlass's pages) raises
 *  it on the first reply, a downgrade lowers it, with no code change or
 *  redeploy. This is the fallback before any header has been seen (a fresh
 *  instance's first requests) and whenever the header is missing or not a
 *  number: Hobbyist's 30, the lowest plan the key has been on, so a fresh
 *  instance never runs ahead of the plan. */
export const COINGLASS_CALLS_PER_MINUTE = 30;
/** The reply header that carries the key's per-minute limit. */
export const COINGLASS_LIMIT_HEADER = "api-key-max-limit";
/** A header value is held inside these before it is used: below 10 a broken
 *  header could starve the card (the ceiling is the limit less one route
 *  call's worth), above 1,200 (CoinGlass's largest listed plan) it could let
 *  a typo spend past any real plan. */
export const COINGLASS_LIMIT_MIN = 10;
export const COINGLASS_LIMIT_MAX = 1_200;
/** The header's value as a per-minute limit, or null when it says nothing
 *  usable (absent, empty, not a whole positive number). A usable value is
 *  held to COINGLASS_LIMIT_MIN..COINGLASS_LIMIT_MAX. */
export function parsePlanLimit(header: string | null): number | null {
  if (header === null) return null;
  const t = header.trim();
  if (!/^\d{1,7}$/.test(t)) return null;
  const n = Number(t);
  if (!(n > 0)) return null;
  return Math.min(COINGLASS_LIMIT_MAX, Math.max(COINGLASS_LIMIT_MIN, n));
}
/** The most upstream requests one route call can make on a cold cache: pair
 *  or coin list (asked at most once: either fetched, or re-asked to tell a
 *  plan refusal from a key refusal) + heatmap + ratio + open interest + the
 *  recorded liquidations (the exchange list, and one history for a week or a
 *  month). On Hobbyist the heatmap's refusal is held for PLAN_TTL_MS, so a
 *  steady call spends at most four. */
export const UPSTREAM_CALLS_PER_ROUTE_CALL = 6;
/** Sigma's own ceiling BEFORE CoinGlass has stated the key's limit (the
 *  fallback plan less one route call's worth). The live ceiling is
 *  maxCallsPerMinute(), the same rule applied to the header's figure.
 *
 *  Sigma's own ceiling on upstream requests per minute, per server instance.
 *  The route is public wherever the perps surface is on, so without this an
 *  anonymous caller cycling selections could spend the key's quota. It is the
 *  plan's limit less one route call's worth, so this instance always leaves
 *  room for one more selection elsewhere (another instance, or the shared
 *  cache's background refresh). It is PER INSTANCE and cannot hold a global
 *  limit on its own; what keeps several instances from multiplying the calls
 *  is the shared Data Cache (viaShared): the heatmap, the ratio and the open
 *  interest each have ONE entry per selection for every instance, and a
 *  heatmap the plan does not include is remembered there for PLAN_TTL_MS.
 *  What stays per instance: the pair and coin lists (one request per
 *  exchange per instance per day) and an upstream 429, which each instance
 *  learns from its own first refused request. A true account-wide counter
 *  would need a shared store (KV) that this module does not have. */
export const MAX_CALLS_PER_MINUTE = COINGLASS_CALLS_PER_MINUTE - UPSTREAM_CALLS_PER_ROUTE_CALL;

/** ONE heatmap model, used for every exchange and range: Model 2.
 *  Why one: CoinGlass computes its three models separately and says their
 *  intensities cannot be compared or added across models (§3), so switching
 *  model between exchanges or ranges would make the toggle compare unlike
 *  things. Why 2: it is the model the verified requests in §8(a) are written
 *  against and the path that was live-probed; its range list holds all three
 *  of ours; and its candles are coarser than Model 3's (5 minutes against 1
 *  at 12h), so the reply is smaller. The docs give no accuracy ranking, so
 *  this is not a claim that Model 2 is "better". */
const HEAT_MODEL = "model2";
const PATH_HEAT_PAIR = `/api/futures/liquidation/heatmap/${HEAT_MODEL}`;
/** Spelled "aggregated-heatmap" although two doc slugs say "aggregate" (§3;
 *  the other spelling is a 404). */
const PATH_HEAT_COIN = `/api/futures/liquidation/aggregated-heatmap/${HEAT_MODEL}`;
const PATH_PAIRS = "/api/futures/supported-exchange-pairs";
const PATH_COINS = "/api/futures/supported-coins";
const PATH_RATIO_GLOBAL = "/api/futures/global-long-short-account-ratio/history";
const PATH_RATIO_HYPERLIQUID = "/api/hyperliquid/global-long-short-account-ratio/history";
const PATH_OI_LIST = "/api/futures/open-interest/exchange-list";
/** Recorded liquidations: per-exchange totals over CoinGlass's own last day
 *  (range=1d; 7d answers code 500 on Hobbyist), and a coin's history summed
 *  over the exchanges named in `exchange_list` ("All" there returns nothing). */
const PATH_LIQ_EXCHANGES = "/api/futures/liquidation/exchange-list";
const PATH_LIQ_HISTORY = "/api/futures/liquidation/aggregated-history";

/** The card's toggle → the HEATMAP endpoints' `range` (§3 table). The
 *  liquidation MAP endpoints spell a day "1d" and reject "24h"; they are not
 *  used here. Model 2's documented values are 12h, 24h, 3d, 7d, 30d, 90d,
 *  180d and 1y (re-checked against the live docs 2026-11-22). */
const HEAT_RANGE: Record<LiqRange, string> = { "24h": "24h", "1w": "7d", "1m": "30d" };
const RANGE_WORDS: Record<LiqRange, string> = {
  "24h": "the last 24 hours",
  "1w": "the last week",
  "1m": "the last month",
};
/** The ratio endpoints have no `range`: the window is interval × limit
 *  (§4, §8(b)). Only intervals the Hobbyist plan serves: 4h and 1d (1h is
 *  refused with 403). Hyperliquid's own ratio endpoint is refused on Hobbyist
 *  at every interval (401), so it is not asked at all: RATIO_HYPERLIQUID is
 *  null until the plan includes it (its documented intervals are 5m / 1h /
 *  1d, so it would be { 1h, 1h, 1d } windows then). */
type RatioWindow = Record<LiqRange, { interval: string; limit: number; each: string }>;
const RATIO_BINANCE: RatioWindow = {
  "24h": { interval: "4h", limit: 6, each: "four-hour" },
  "1w": { interval: "4h", limit: 42, each: "four-hour" },
  "1m": { interval: "1d", limit: 30, each: "daily" },
};
const RATIO_HYPERLIQUID: RatioWindow | null = null;

/** The three venues whose USDT-margined perpetual is NAMED rather than read
 *  from the pairs list: the plain linear perp, the one the ratio endpoint is
 *  asked for. Seen live 2026-11-23 for BTC: OKX lists BTC-USDT-SWAP (and the
 *  coin-margined BTC-USD-SWAP), Bybit BTCUSDT (and BTCPERP in USDC, BTCUSD
 *  coin-margined); the ratio answered for both names at 4h. */
type NamedPerpVenue = "binance" | "okx" | "bybit";
const isNamedPerpVenue = (e: LiqExchange): e is NamedPerpVenue => e === "binance" || e === "okx" || e === "bybit";
const usdtPerp = (venue: NamedPerpVenue, coin: string) => (venue === "okx" ? `${coin}-USDT-SWAP` : `${coin}USDT`);

/** Recorded liquidations for a week and a month: CoinGlass's four-hour
 *  history, COMPLETE periods only, exactly the range long (42 × 4 h = 7 days,
 *  180 × 4 h = 30 days; 181 rows were served live). The day comes from
 *  exchange-list's own range=1d instead (see fetchRecorded). */
const HISTORY_INTERVAL = "4h";
const HISTORY_INTERVAL_MS = 4 * 3_600_000;
const HISTORY_PERIODS: Record<Exclude<LiqRange, "24h">, number> = { "1w": 42, "1m": 180 };
/** CoinGlass's own exchange names (§6). */
const CG_EXCHANGE: Record<Exclude<LiqExchange, "all">, string> = {
  binance: "Binance",
  okx: "OKX",
  bybit: "Bybit",
  kraken: "Kraken",
  hyperliquid: "Hyperliquid",
};

const HEAT_TTL_MS = 60_000;
const RATIO_TTL_MS = 60_000;
const OI_TTL_MS = 5 * 60_000;
const RECORDED_TTL_MS = 60_000;
const PAIRS_TTL_MS = 24 * 3_600_000;
/** A failure is remembered this long, so a down upstream is not hammered. */
const FAIL_TTL_MS = 30_000;
/** A heatmap endpoint the PLAN does not include is remembered this long, per
 *  endpoint, here and (as a sentinel) in the shared Data Cache, and then
 *  probed again. Five minutes (it was an hour): the plan is about to be
 *  upgraded (founder, 2026-11-23) and the map must start flowing within a few
 *  minutes of that, with no redeploy. The cost on a plan without the map is
 *  one refused request per heatmap endpoint (there are two: per pair and
 *  all-exchange) per five minutes per instance — at most 0.4 a minute of
 *  Hobbyist's 30, usually less, as the shared sentinel tells other instances
 *  (and the list that tells plan from key is a day-long cache hit). A served
 *  heatmap clears the hold for its endpoint at once (forgetPlan). */
export const PLAN_TTL_MS = 5 * 60_000;
/** Retry-After is honoured up to this and no further: a bad header must not
 *  switch the source off for hours. */
const RETRY_AFTER_CAP_MS = 5 * 60_000;
const MAX_ENTRIES = 200;

/** The reduced grid. CoinGlass's own grid is as many columns as candles and
 *  as many rows as price levels, which is undocumented for 7d / 30d and could
 *  be very large; the card draws groups, not cells, so this is plenty — and
 *  sending the full matrix on would be relaying their payload. */
export const CG_MAX_COLS = 48;
export const CG_MAX_ROWS = 72;

/** "plan" = the heatmap endpoint refused a key that CoinGlass's lists accept. */
type FailKind = "refused" | "plan" | "rejected" | "rate" | "budget" | "down" | "unreadable" | "empty";
type Outcome<T> = { ok: true; value: T } | { ok: false; fail: FailKind; retryMs?: number };
const failed = (fail: FailKind, retryMs?: number): Outcome<never> => ({ ok: false, fail, retryMs });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isEmpty = (v: unknown) =>
  v === null || v === undefined || (Array.isArray(v) ? v.length === 0 : isRecord(v) && Object.keys(v).length === 0);
/** Numbers arrive as numbers or as strings (§3, §5). Anything else is NaN. */
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);

/** Retry-After is seconds or an HTTP date. */
function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

// ── Account-wide state ───────────────────────────────────────────────────────
// CoinGlass counts its limit per ACCOUNT (§1), not per coin: a 429 for one
// selection means every selection is limited, so it is remembered here rather
// than only under the cache key that happened to receive it. A key or plan
// refusal is remembered per ENDPOINT — plans differ by endpoint (the heatmap
// needs Professional; an extra may be refused while the map is served), so a
// refused extra must not switch the map off. On globalThis for the same
// reason as the cache. Holds times and counts only.
interface Gate {
  rateUntil: number;
  refusedUntil: Map<string, number>;
  /** Per heatmap endpoint: until when the plan is known not to include it. */
  planUntil: Map<string, number>;
  /** Per heatmap endpoint: when this instance last saw it SERVED. A plan
   *  refusal seen before that (a shared sentinel another instance stored) is
   *  out of date and is not believed. */
  planClearedAt: Map<string, number>;
  /** The key's per-minute limit as CoinGlass last stated it (the
   *  api-key-max-limit header), already bounded; null until one is seen. */
  planLimit: number | null;
  /** Start times of upstream requests in the last minute. */
  calls: number[];
}
const gg = globalThis as typeof globalThis & { __maxAiCoinglassGate?: Gate };
const gate: Gate = (gg.__maxAiCoinglassGate ??= {
  rateUntil: 0,
  refusedUntil: new Map(),
  planUntil: new Map(),
  planClearedAt: new Map(),
  planLimit: null,
  calls: [],
});
// A gate made before these existed (a dev hot-reload keeps globalThis).
gate.planUntil ??= new Map();
gate.planClearedAt ??= new Map();
gate.planLimit ??= null;

/** The key's per-minute limit in force: CoinGlass's own figure once a reply
 *  has stated it, COINGLASS_CALLS_PER_MINUTE before that. Per process. */
export function planCallsPerMinute(): number {
  return gate.planLimit ?? COINGLASS_CALLS_PER_MINUTE;
}
/** Sigma's live ceiling: the limit in force less one route call's worth (see
 *  MAX_CALLS_PER_MINUTE for why). */
export function maxCallsPerMinute(): number {
  return planCallsPerMinute() - UPSTREAM_CALLS_PER_ROUTE_CALL;
}

/** One GET. Returns the envelope's `data` or a failure kind — never the
 *  message, never the body. Auth and plan failures arrive as HTTP 200 with a
 *  non-zero `code` (§1), so the status alone proves nothing; and an empty
 *  `data` on code "0" is also a failure for us (verify file: a wrong pair or
 *  a range outside the plan's history comes back success-shaped and empty). */
async function request(
  path: string,
  params: Record<string, string>,
  key: string,
  timeoutMs: number = TIMEOUT_MS
): Promise<Outcome<unknown>> {
  const now = Date.now();
  if (gate.rateUntil > now) return failed("rate", gate.rateUntil - now);
  const planUntil = gate.planUntil.get(path) ?? 0;
  if (planUntil > now) return failed("plan", planUntil - now);
  if ((gate.refusedUntil.get(path) ?? 0) > now) return failed("refused");
  while (gate.calls.length > 0 && now - gate.calls[0] >= 60_000) gate.calls.shift();
  if (gate.calls.length >= maxCallsPerMinute()) return failed("budget");
  gate.calls.push(now);

  const limited = (retry: number | undefined): Outcome<never> => {
    const wait = Math.min(RETRY_AFTER_CAP_MS, Math.max(1_000, retry ?? FAIL_TTL_MS));
    gate.rateUntil = Math.max(gate.rateUntil, Date.now() + wait);
    return failed("rate", wait);
  };
  const refused = (): Outcome<never> => {
    gate.refusedUntil.set(path, Date.now() + FAIL_TTL_MS);
    return failed("refused");
  };

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}?${new URLSearchParams(params).toString()}`, {
      headers: { "CG-API-KEY": key, accept: "application/json" },
      cache: "no-store",
      // Never followed: fetch re-sends a custom header such as CG-API-KEY to
      // a redirect's target, which could be another origin. A redirect is
      // simply "did not answer".
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return failed("down");
  }
  // The key's own limit, on whatever the reply says otherwise (a 429 states
  // it too). A reply without a usable figure leaves the last one in force.
  const limit = parsePlanLimit(res.headers.get(COINGLASS_LIMIT_HEADER));
  if (limit !== null) gate.planLimit = limit;
  const retry = retryAfterMs(res.headers.get("retry-after"));
  if (res.status === 429) return limited(retry);
  if (res.status === 401 || res.status === 403) return refused();
  if (res.status === 400) return failed("rejected");
  if (!res.ok) return failed("down");
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return failed("unreadable");
  }
  if (!isRecord(body)) return failed("unreadable");
  // "Normalize `code` to a string when comparing it" (§1).
  const code = String(body.code);
  if (code === "429") return limited(retry);
  if (code === "401" || code === "403") return refused();
  if (code === "400") return failed("rejected");
  if (code !== "0") return failed("down");
  // A heatmap endpoint that ANSWERS is in the plan, whatever was held: an
  // upgrade takes effect on the first map served (an empty one included —
  // CoinGlass accepted the request).
  if (path === PATH_HEAT_PAIR || path === PATH_HEAT_COIN) forgetPlan(path);
  if (isEmpty(body.data)) return failed("empty");
  return { ok: true, value: body.data };
}

// ── Cache ────────────────────────────────────────────────────────────────────
interface Entry {
  at: number;
  ttl: number;
  outcome: Outcome<unknown> | null;
  inflight: Promise<Outcome<unknown>> | null;
}
// On globalThis so a dev hot-reload keeps the cache (the house pattern in
// macro/feed.ts) instead of re-asking a metered API on every save. It holds
// reduced values only, never a payload and never the key.
const g = globalThis as typeof globalThis & { __maxAiCoinglassCache?: Map<string, Entry> };
const store: Map<string, Entry> = (g.__maxAiCoinglassCache ??= new Map());

/** The heatmap endpoint a cached heat entry was asked of. */
const heatPathOfKey = (k: string): string | null =>
  k.startsWith("heat|") ? (k.split("|")[2] === "all" ? PATH_HEAT_COIN : PATH_HEAT_PAIR) : null;

/** The plan includes `path` after all: the hold on it is dropped, and so is
 *  every per-instance heat entry that holds a plan refusal for it, so every
 *  selection on that endpoint asks again on its next call rather than when
 *  its own hold runs out. Shared sentinels stored before now are not believed
 *  on this instance (planClearedAt); other instances see the map within
 *  PLAN_TTL_MS. */
function forgetPlan(path: string): void {
  gate.planUntil.delete(path);
  gate.planClearedAt.set(path, Date.now());
  for (const [k, e] of store) {
    if (e.inflight === null && e.outcome && !e.outcome.ok && e.outcome.fail === "plan" && heatPathOfKey(k) === path) store.delete(k);
  }
}

/** For the self-check only. */
export function resetLiquidationsCacheForCheck(): void {
  store.clear();
  gate.rateUntil = 0;
  gate.refusedUntil.clear();
  gate.planUntil.clear();
  gate.planClearedAt.clear();
  gate.planLimit = null;
  gate.calls.length = 0;
  overallMs = OVERALL_MS;
}
let overallMs = OVERALL_MS;
/** For the self-check only: shortens the overall deadline so a late extra can
 *  be proven without a thirteen-second wait. */
export function setLiquidationsDeadlineForCheck(ms: number): void {
  overallMs = ms;
}

async function cached<T>(key: string, ttl: number, load: () => Promise<Outcome<T>>): Promise<Outcome<T>> {
  const hit = store.get(key);
  if (hit) {
    // Concurrent callers share the one request in flight.
    if (hit.inflight) return hit.inflight as Promise<Outcome<T>>;
    if (hit.outcome && Date.now() - hit.at < hit.ttl) return hit.outcome as Outcome<T>;
  }
  const entry: Entry = { at: 0, ttl: 0, outcome: null, inflight: null };
  const run: Promise<Outcome<T>> = load()
    .catch((): Outcome<T> => failed("down"))
    .then((outcome) => {
      entry.outcome = outcome;
      entry.at = Date.now();
      entry.ttl = outcome.ok
        ? ttl
        : outcome.fail === "plan"
          ? Math.min(PLAN_TTL_MS, Math.max(1_000, outcome.retryMs ?? PLAN_TTL_MS))
          : outcome.fail === "rate" && outcome.retryMs !== undefined
            ? Math.min(RETRY_AFTER_CAP_MS, Math.max(1_000, outcome.retryMs))
            : FAIL_TTL_MS;
      entry.inflight = null;
      return outcome;
    });
  entry.inflight = run;
  // Re-inserted so the map's order is "oldest request first".
  store.delete(key);
  store.set(key, entry);
  // Bounded: the keys are validated, but coins × exchanges × ranges is still
  // open-ended. The oldest settled entries go first.
  if (store.size > MAX_ENTRIES) {
    for (const [k, e] of store) {
      if (store.size <= MAX_ENTRIES) break;
      if (e.inflight === null) store.delete(k);
    }
  }
  return run;
}

// ── Pairs ────────────────────────────────────────────────────────────────────
const STABLE_SETTLEMENT = ["USDT", "USDC", "USD"];
const INSTRUMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:\/-]{0,39}$/;

/** Reduces supported-exchange-pairs to "coin → the pair to ask for" for one
 *  exchange. `data` is an object keyed by exchange name; each value is an
 *  array of { instrument_id, base_asset, quote_asset, settlement_currency,
 *  expiry_time? } (docs page futures-suported-exchange-pairs).
 *
 *  The pair is chosen EXPLICITLY, never "the first one for the coin": an
 *  exchange lists several (Binance has BTCUSDT and the coin-margined
 *  BTCUSD_PERP; OKX has BTC-USDT-SWAP and BTC-USD-SWAP — verify file). The
 *  rule: no expiry (a record with expiry_time is a delivery contract), not
 *  settled in the coin itself, settlement USDT before USDC before USD, then
 *  the shortest name and then by name, so the choice is the plain pair and
 *  the same on every call. A coin with no such pair has no entry. */
export function pickPairs(data: unknown, cgExchange: string): Map<string, string> | null {
  if (!isRecord(data)) return null;
  const name = Object.keys(data).find((k) => k.toLowerCase() === cgExchange.toLowerCase());
  const rows = name === undefined ? undefined : data[name];
  if (!Array.isArray(rows)) return null;
  const best = new Map<string, { id: string; rank: number }>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const id = row.instrument_id;
    const base = row.base_asset;
    const settle = row.settlement_currency;
    // The id ends up in a URL value, the source label and the assumptions, so
    // it has to look like an instrument name — not arbitrary upstream text.
    if (typeof id !== "string" || !INSTRUMENT_PATTERN.test(id) || typeof base !== "string" || typeof settle !== "string") continue;
    if (row.expiry_time !== undefined && row.expiry_time !== null) continue;
    const rank = STABLE_SETTLEMENT.indexOf(settle.toUpperCase());
    if (rank < 0) continue; // coin-margined, or settled in something else
    const coin = base.toUpperCase();
    const had = best.get(coin);
    const sooner = had !== undefined && rank === had.rank && (id.length < had.id.length || (id.length === had.id.length && id < had.id));
    if (!had || rank < had.rank || sooner) best.set(coin, { id, rank });
  }
  return new Map([...best].map(([coin, v]) => [coin, v.id]));
}

/** `onAccepted` runs when THIS call's request was answered with code "0" and
 *  data — CoinGlass accepted the key just now. It does not run for a list
 *  served from the cache. */
function pairsFor(cgExchange: string, key: string, onAccepted?: () => void): Promise<Outcome<Map<string, string>>> {
  return cached(`pairs|${cgExchange}`, PAIRS_TTL_MS, async () => {
    const res = await request(PATH_PAIRS, { exchange: cgExchange }, key, LOOKUP_TIMEOUT_MS);
    if (!res.ok) return res;
    onAccepted?.();
    const pairs = pickPairs(res.value, cgExchange);
    return pairs ? { ok: true, value: pairs } : failed("unreadable");
  });
}

/** supported-coins: the coins the coin-level endpoints take. The research
 *  probed the path but did not record its body; it is read as a plain array
 *  of symbols and anything else is null ("could not tell"), never a guess. */
export function parseSupportedCoins(data: unknown): Set<string> | null {
  if (!Array.isArray(data) || data.length === 0 || !data.every((c) => typeof c === "string")) return null;
  return new Set((data as string[]).map((c) => c.toUpperCase()));
}

function coinsFor(key: string, onAccepted?: () => void): Promise<Outcome<Set<string>>> {
  return cached("coins", PAIRS_TTL_MS, async () => {
    const res = await request(PATH_COINS, {}, key, LOOKUP_TIMEOUT_MS);
    if (!res.ok) return res;
    onAccepted?.();
    const coins = parseSupportedCoins(res.value);
    return coins ? { ok: true, value: coins } : failed("unreadable");
  });
}

// ── Heatmap ──────────────────────────────────────────────────────────────────
interface HeatTarget {
  /** Model, endpoint and what was asked, for the assumptions. */
  path: string;
  /** "Binance BTCUSDT", "All exchanges BTC". Goes in the source label. */
  what: string;
  exchange: LiqExchange;
}

/** Maps a documented heatmap payload (§3 "Heatmap response shape", identical
 *  for all six endpoints) to Sigma's LiquidationHeat:
 *    y_axis                     number[]            price levels
 *    price_candlesticks[i]      [open time in SECONDS, open, high, low, close,
 *                                volume USD]        positions 1–5 are strings
 *    liquidation_leverage_data  [x, y, intensity]   x → price_candlesticks,
 *                                                   y → y_axis, both 0-based
 *    update_time                MILLISECONDS        (not used)
 *
 *  UNITS. CoinGlass's intensity is a model output; they say it is not a
 *  liquidation amount or a dollar amount. LiquidationHeat's `usd`-named
 *  fields therefore carry INTENSITY here, the assumptions say so, and the
 *  card prints these without a currency sign. The two totals only compare the
 *  sides; they are not an expected total.
 *
 *  REDUCTION to at most CG_MAX_COLS × CG_MAX_ROWS. No triplet is dropped:
 *  - the newest column is the newest candle ALONE, so "standing" means
 *    exactly "on the map at the newest candle";
 *  - every other column is a run of consecutive earlier candles and shows,
 *    per price level, the LARGEST value that level had on any candle of the
 *    run (not a sum — the same standing level on several candles would be
 *    multiplied; not a sample of one candle — triplets on the others would
 *    be thrown away);
 *  - a row is a price band; levels whose price falls in one row are added.
 *
 *  DENSITY (see the file header): the reply is read as a standing map. If
 *  nothing is on the newest candle, or the levels on it are mostly absent
 *  from the candle before, the reply is not that — it is "unreadable", never
 *  "no data" (the data is there; Sigma cannot place it) and never drawn.
 *
 *  LEVELS for the clusters: one per row per unbroken run of non-zero cells,
 *  sized by the run's last cell. A run that reaches the newest column is
 *  standing, and its side is its position against the mark (long liquidations
 *  sit below price, short above). A run that ended earlier is sided against
 *  the close in the column where it began — where price was when the level
 *  appeared — because price has since moved through it.
 *
 *  "empty" = a well-formed reply with nothing in it (no coverage);
 *  "unreadable" = not the documented shape. Neither is ever drawn. */
export function mapHeatmap(
  data: unknown,
  ctx: { range: LiqRange; target: HeatTarget }
): { kind: "ok"; heat: LiquidationHeat } | { kind: "empty" } | { kind: "unreadable" } {
  const unreadable = { kind: "unreadable" } as const;
  if (!isRecord(data)) return unreadable;
  const yAxis = data.y_axis;
  const candles = data.price_candlesticks;
  const points = data.liquidation_leverage_data;
  if (!Array.isArray(yAxis) || !Array.isArray(candles) || !Array.isArray(points)) return unreadable;
  if (yAxis.length === 0 || candles.length === 0 || points.length === 0) return { kind: "empty" };

  const ys = yAxis.map(num);
  if (ys.length < 2 || ys.some((p) => !Number.isFinite(p) || p <= 0)) return unreadable;
  const nx = candles.length;
  const ny = ys.length;
  const openTimes: number[] = [];
  const candleCloses: number[] = [];
  for (const c of candles) {
    if (!Array.isArray(c) || c.length < 5) return unreadable;
    let t = num(c[0]);
    const close = num(c[4]);
    if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(close) || close <= 0) return unreadable;
    // Documented as seconds. A millisecond stamp is a thousand times larger
    // and unmistakable, so it is normalised rather than drawn in year 58,000.
    if (t > 1e11) t /= 1000;
    if (openTimes.length > 0 && t < openTimes[openTimes.length - 1]) return unreadable;
    openTimes.push(Math.round(t));
    candleCloses.push(close);
  }

  let yMin = Infinity;
  let yMax = -Infinity;
  for (const p of ys) {
    if (p < yMin) yMin = p;
    if (p > yMax) yMax = p;
  }
  const spacing = (yMax - yMin) / (ny - 1);
  if (!(spacing > 0)) return unreadable;
  const rows = Math.min(CG_MAX_ROWS, ny);
  const cols = Math.min(CG_MAX_COLS, nx);
  // Half a level of room each side, so the outermost levels are row centres.
  const low = yMin - spacing / 2;
  const rowStep = (yMax + spacing / 2 - low) / rows;
  // By PRICE, not by index: the docs do not promise y_axis is evenly spaced
  // or ascending.
  const rowOf = ys.map((p) => Math.min(rows - 1, Math.max(0, Math.floor((p - low) / rowStep))));
  // The newest candle is its own column; the nx - 1 before it are shared out
  // over the other cols - 1. (nx >= cols, so no column is empty.)
  const older = cols - 1;
  const firstX = (c: number) => (c === older ? nx - 1 : Math.ceil((c * (nx - 1)) / older));
  const lastX = (c: number) => (c === older ? nx - 1 : Math.ceil(((c + 1) * (nx - 1)) / older) - 1);
  const colOf = (x: number) => (x === nx - 1 ? older : Math.min(older - 1, Math.floor((x * older) / (nx - 1))));

  // Largest value per (column, price level) first, so a level repeated on the
  // candles of one column counts once; rows are added afterwards.
  const peak = new Float64Array(cols * ny);
  const onNewest = new Set<number>();
  const onPrevious = new Set<number>();
  let good = 0;
  let malformed = 0;
  for (const pt of points) {
    if (!Array.isArray(pt) || pt.length < 3) {
      malformed += 1;
      continue;
    }
    const x = num(pt[0]);
    const y = num(pt[1]);
    const v = num(pt[2]);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= nx || y < 0 || y >= ny || !Number.isFinite(v) || v < 0) {
      malformed += 1;
      continue;
    }
    if (v === 0) continue;
    good += 1;
    if (x === nx - 1) onNewest.add(y);
    else if (x === nx - 2) onPrevious.add(y);
    const i = colOf(x) * ny + y;
    if (v > peak[i]) peak[i] = v;
  }
  if (good === 0) return malformed > 0 ? unreadable : { kind: "empty" };
  // The density check. A standing map has levels on its newest candle, and a
  // level does not usually exist for one candle only.
  if (onNewest.size === 0) return unreadable;
  if (nx >= 2) {
    let persisted = 0;
    for (const y of onNewest) if (onPrevious.has(y)) persisted += 1;
    if (persisted * 2 < onNewest.size) return unreadable;
  }
  const cells = new Array<number>(rows * cols).fill(0);
  for (let c = 0; c < cols; c += 1) {
    for (let y = 0; y < ny; y += 1) {
      const v = peak[c * ny + y];
      if (v > 0) cells[rowOf[y] * cols + c] += v;
    }
  }

  const times = Array.from({ length: cols }, (_, c) => openTimes[firstX(c)]);
  // Where the newest column ENDS: its candle's open plus one candle (the
  // spacing of the last two documented open times). Every other column ends
  // where the next begins. One candle alone gives no spacing, so no end.
  const candleSec = nx >= 2 ? openTimes[nx - 1] - openTimes[nx - 2] : 0;
  const timeEnd = candleSec > 0 ? openTimes[nx - 1] + candleSec : undefined;
  const closes = Array.from({ length: cols }, (_, c) => candleCloses[lastX(c)]);
  // The newest candle's close FROM THE PAYLOAD: a real-market price. Never
  // the testnet mark, which is a different market's number.
  const markPx = candleCloses[nx - 1];
  const prices = Array.from({ length: rows }, (_, r) => low + (r + 0.5) * rowStep);

  const levels: HeatLevel[] = [];
  let longUsd = 0;
  let shortUsd = 0;
  let maxUsd = 0;
  for (let r = 0; r < rows; r += 1) {
    const price = prices[r];
    let c = 0;
    while (c < cols) {
      if (!(cells[r * cols + c] > 0)) {
        c += 1;
        continue;
      }
      const startCol = c;
      while (c + 1 < cols && cells[r * cols + c + 1] > 0) c += 1;
      const endCol = c;
      for (let k = startCol; k <= endCol; k += 1) if (cells[r * cols + k] > maxUsd) maxUsd = cells[r * cols + k];
      const usd = cells[r * cols + endCol];
      const standing = endCol === cols - 1;
      const against = standing ? markPx : closes[startCol];
      c += 1;
      // A row centred exactly on price is on neither side.
      if (price === against) continue;
      const side = price < against ? "long" : "short";
      if (standing) {
        if (side === "long") longUsd += usd;
        else shortUsd += usd;
      }
      levels.push({ side, price, usd, startCol, endCol, standing, row: r });
    }
  }
  if (!(maxUsd > 0) || !Number.isFinite(maxUsd)) return unreadable;
  const clusters = clusterHeatLevels(levels, markPx);
  // Points arrived but nothing can be quoted from them (no group, or nothing
  // standing on either side): not served as a CoinGlass reading. A map with
  // no totals and no groups under CoinGlass's name would be a blank passed
  // off as their data.
  if (clusters.length === 0 || !(longUsd + shortUsd > 0)) return unreadable;

  const larger = Math.max(longUsd, shortUsd);
  const smaller = Math.min(longUsd, shortUsd);
  const ratio = smaller > 0 ? larger / smaller : null;
  const heavier: LiquidationHeat["heavier"] =
    larger <= 0 || (ratio !== null && ratio < HEAVIER_RATIO) ? "balanced" : longUsd > shortUsd ? "long" : "short";

  const { target } = ctx;
  const assumptions = [
    // The one line quoted from CoinGlass's own docs (§3).
    `This is CoinGlass's liquidation heatmap, not Sigma's estimate and not observed liquidations. CoinGlass's description: "A liquidation heatmap plots the model-estimated distribution of liquidations on a time–price plane."`,
    `Asked of CoinGlass: ${target.what}, heatmap ${HEAT_MODEL === "model2" ? "Model 2" : HEAT_MODEL} (${target.path}), range ${HEAT_RANGE[ctx.range]} (${RANGE_WORDS[ctx.range]}). One model is used throughout because CoinGlass says its three models cannot be compared with each other.`,
    `Prices are real-market (mainnet) prices from CoinGlass's candles, not the test network's. The mark shown is the close of the newest candle in CoinGlass's reply, so it will not match the price on the testnet ticket.`,
    `Sizes are CoinGlass's model intensity. CoinGlass says they are not liquidation amounts or dollar amounts, so they are printed without a currency sign and only compare one level with another.`,
    `The two totals are the intensity standing in the newest column below the mark (long side) and above it (short side). They compare the sides; they are not an expected total.`,
    `CoinGlass's grid of ${nx} candles by ${ny} price levels is reduced to ${cols} columns by ${rows} rows: the newest column is the newest candle alone, every other column shows the largest value each price level had during its period, and price levels that fall in one row are added together.`,
    `Sigma reads CoinGlass's reply as a standing map (a level is listed on every candle it is on the map) and refuses a reply that does not behave that way. This reading has not yet been checked against a live CoinGlass reply.`,
    `Neighbouring levels are grouped the same way as Sigma's estimate: price bands ${HEAT_CLUSTER_BAND_PCT}% wide, touching bands form one group, and at most the ${HEAT_MAX_CLUSTERS_PER_SIDE} largest groups per side are drawn and listed. A level that is gone from the newest column is drawn as an outline.`,
    ...(target.exchange === "kraken" || target.exchange === "hyperliquid"
      ? [`CoinGlass does not document which exchanges its heatmap covers; this is what it returned for ${target.what}.`]
      : []),
    `CoinGlass offers no open interest by price level. This heatmap is the by-price view.`,
  ];

  return {
    kind: "ok",
    heat: {
      estimated: true,
      clusters,
      range: ctx.range,
      times,
      ...(timeEnd !== undefined ? { timeEnd } : {}),
      prices,
      rowStep,
      // Two decimals: the grid is a picture, and full floats double the reply.
      cells: cells.map((v) => Math.round(v * 100) / 100),
      maxUsd,
      closes,
      markPx,
      longUsd,
      shortUsd,
      heavier,
      ratio,
      assumptions,
    },
  };
}

interface HeatValue {
  heat: LiquidationHeat;
  what: string;
  at: number;
}

/** One heatmap read straight from CoinGlass (lists, then the map), reduced. */
async function fetchHeat(q: LiquidationsQuery, key: string): Promise<Outcome<HeatValue>> {
  // Every branch first confirms the coin against a list CoinGlass publishes
  // (cached for a day), so a symbol CoinGlass does not list costs no
  // heatmap request — it is "no data", decided here. That is also what
  // stops made-up symbols on the public route from spending the quota.
  let target: HeatTarget;
  let params: Record<string, string>;
  // Whether CoinGlass accepted this key IN THIS CALL (a list fetched now, not
  // one served from the day-long cache).
  const proof = { accepted: false };
  const accepted = () => {
    proof.accepted = true;
  };
  let list: { path: string; params: Record<string, string> };
  if (q.exchange === "all") {
    list = { path: PATH_COINS, params: {} };
    const coins = await coinsFor(key, accepted);
    if (coins.ok) {
      if (!coins.value.has(q.coin)) return failed("empty");
    } else if (coins.fail !== "unreadable" && coins.fail !== "empty") {
      // The list's shape is the one thing here read without documentation:
      // if it cannot be read the heatmap is still asked (the per-minute
      // ceiling still applies). Any other failure is the answer.
      return coins;
    }
    // The coin-level endpoint: CoinGlass's own all-exchange aggregate.
    target = { path: PATH_HEAT_COIN, what: `All exchanges ${q.coin}`, exchange: q.exchange };
    params = { symbol: q.coin, range: HEAT_RANGE[q.range] };
  } else {
    list = { path: PATH_PAIRS, params: { exchange: CG_EXCHANGE[q.exchange] } };
    const pairs = await pairsFor(CG_EXCHANGE[q.exchange], key, accepted);
    if (!pairs.ok) return pairs;
    const found = pairs.value.get(q.coin);
    if (found === undefined) return failed("empty");
    // Binance's, OKX's and Bybit's pair is NAMED — the USDT-margined perp
    // (Binance's is the documented default, `exchange=Binance&symbol=BTCUSDT`;
    // OKX's BTC-USDT-SWAP and Bybit's BTCUSDT were seen live) — and the list
    // only confirms it exists: whatever the list holds, a coin-margined or
    // USDC pair is never asked for in its place.
    // Kraken's names appear nowhere in the docs and Hyperliquid's only by
    // example ("BTC-USD"), so those two are read from the list.
    if (isNamedPerpVenue(q.exchange) && found !== usdtPerp(q.exchange, q.coin)) return failed("empty");
    target = { path: PATH_HEAT_PAIR, what: `${CG_EXCHANGE[q.exchange]} ${found}`, exchange: q.exchange };
    params = { exchange: CG_EXCHANGE[q.exchange], symbol: found, range: HEAT_RANGE[q.range] };
  }
  const res = await request(target.path, params, key);
  if (!res.ok) {
    if (res.fail !== "refused") return res;
    // A refusal of the map itself is the PLAN only when CoinGlass accepted
    // this key in this same call. A list from the cache proves nothing about
    // the key now (it may have been revoked since), so the list is asked once
    // more, directly; if that is not plainly accepted, it is the key (or
    // cannot be told) and stays "refused" — a failure, marked as one.
    if (!proof.accepted) {
      const again = await request(list.path, list.params, key, LOOKUP_TIMEOUT_MS);
      if (!again.ok) return failed("refused");
    }
    gate.planUntil.set(target.path, Date.now() + PLAN_TTL_MS);
    return failed("plan", PLAN_TTL_MS);
  }
  const mapped = mapHeatmap(res.value, { range: q.range, target });
  if (mapped.kind !== "ok") return failed(mapped.kind);
  return { ok: true, value: { heat: mapped.heat, what: target.what, at: Date.now() } };
}

// ── The shared Data Cache ────────────────────────────────────────────────────
// Vercel runs many server instances, and every one has its own `store` and
// `gate` above, so a per-instance cache cannot keep a popular selection to one
// request a minute account-wide. Every per-selection read — the heatmap, the
// account ratio and the open interest — therefore also goes through Next's
// Data Cache (unstable_cache), which every instance shares: one entry per
// read, coin, exchange and range, refreshed after that read's TTL.
//
// What is stored is the REDUCED value Sigma built — never the raw CoinGlass
// payload (their terms forbid relaying it), and never the key: the key parts
// are fixed words and the validated query, the cached function takes no
// arguments (Next puts arguments in the key; the function's SOURCE, not its
// captured values, is in the key too). A failure is THROWN, so it is never
// stored — except one: a heatmap the plan does not include is stored as a
// sentinel for PLAN_TTL_MS, so no instance probes it again inside that window
// (an instance that has never seen it may still make one probe when Next
// refreshes the entry in the background). The raw fetch inside is not stored
// either: Next treats a fetch inside unstable_cache as no-store, and request()
// sets no-store anyway.
export const COINGLASS_CACHE_TAG = "max-ai:coinglass";
/** A shared entry older than this is not shown. Next serves a stale entry at
 *  once and refreshes it in the background; past this age the reply waits
 *  for that refresh (it is THIS call's load) instead of showing the old one. */
const SHARED_MAX_AGE_MS = 15 * 60_000;

export type SharedCache = <T>(
  load: () => Promise<T>,
  keyParts: string[],
  opts: { revalidate: number; tags: string[] }
) => () => Promise<T>;
const nextSharedCache: SharedCache = (load, keyParts, opts) => unstable_cache(load, keyParts, opts);
let sharedCache: SharedCache = nextSharedCache;
/** For the self-check only: stands in for Next's Data Cache (null restores it). */
export function setSharedCacheForCheck(c: SharedCache | null): void {
  sharedCache = c ?? nextSharedCache;
}

/** A failure carried out of the shared cache so that it is not stored. Its
 *  message is fixed: Next logs a failed background refresh with the error,
 *  so it must say nothing about the key or the reply. */
class NotServed extends Error {
  constructor(readonly outcome: Outcome<never>) {
    super("CoinGlass read not served");
    this.name = "NotServed";
  }
}

/** What one shared entry holds: when it was read, and the reduced value — or,
 *  for a heatmap only, `plan: true` and no value. */
interface SharedEntry {
  at: number;
  value: unknown;
  plan: boolean;
}

async function viaShared<T>(o: {
  /** After COINGLASS_CACHE_TAG: the read's name and the validated query. */
  parts: string[];
  ttlMs: number;
  direct: () => Promise<Outcome<T>>;
  /** To a JSON-safe value (the Data Cache stores JSON), and back; `decode`
   *  answers null for anything that is not that shape. */
  encode: (v: T) => unknown;
  decode: (v: unknown) => T | null;
  /** Set for a heatmap: its endpoint, under which a "plan" refusal is kept. */
  planPath?: string;
}): Promise<Outcome<T>> {
  // The load's own promise, whether Next runs it in the foreground (a miss)
  // or in the background (a stale entry, refreshed while the old one is
  // returned) — in both cases it is THIS call's read.
  const ran: { p: Promise<SharedEntry> | null } = { p: null };
  const load = (): Promise<SharedEntry> => {
    const p = (async (): Promise<SharedEntry> => {
      const out = await o.direct();
      if (out.ok) return { at: Date.now(), value: o.encode(out.value), plan: false };
      // Stamped when the plan was SEEN (a gate-held "plan" carries what is
      // left of the window), so re-storing it never stretches the window.
      if (out.fail === "plan" && o.planPath) {
        return { at: Date.now() + Math.min(PLAN_TTL_MS, out.retryMs ?? PLAN_TTL_MS) - PLAN_TTL_MS, value: null, plan: true };
      }
      throw new NotServed(out);
    })();
    ran.p = p;
    return p;
  };
  const read = (e: unknown): Outcome<T> | null => {
    if (!isRecord(e) || typeof e.at !== "number" || !Number.isFinite(e.at)) return null;
    const age = Date.now() - e.at;
    if (e.plan === true) {
      if (!o.planPath || age >= PLAN_TTL_MS) return null;
      // Seen before this instance saw the endpoint served: out of date.
      if (e.at < (gate.planClearedAt.get(o.planPath) ?? 0)) return null;
      const until = e.at + PLAN_TTL_MS;
      gate.planUntil.set(o.planPath, Math.max(gate.planUntil.get(o.planPath) ?? 0, until));
      return failed("plan", until - Date.now());
    }
    if (age > SHARED_MAX_AGE_MS) return null;
    const value = o.decode(e.value);
    return value === null ? null : { ok: true, value };
  };
  try {
    const entry = await sharedCache(load, [COINGLASS_CACHE_TAG, ...o.parts], {
      revalidate: o.ttlMs / 1000,
      tags: [COINGLASS_CACHE_TAG],
    })();
    const got = read(entry);
    if (got) return got;
    // Too old to show, or not this shape. If our load has started, Next is
    // already refreshing it (in the background when it handed back a stale
    // entry): that refresh IS the read, so it is awaited, never asked again.
    if (ran.p) {
      try {
        return read(await ran.p) ?? failed("unreadable");
      } catch (err) {
        return err instanceof NotServed ? err.outcome : failed("down");
      }
    }
  } catch (err) {
    if (err instanceof NotServed) return err.outcome;
    // The load started and something else went wrong: no second request.
    if (ran.p) return failed("down");
    // Otherwise there is no Data Cache here (outside Next, e.g. a self-check):
    // asked directly, behind the per-instance cache and ceiling as before.
  }
  return o.direct();
}

const isHeatValue = (v: unknown): v is HeatValue =>
  isRecord(v) &&
  isRecord(v.heat) &&
  Array.isArray(v.heat.clusters) &&
  typeof v.what === "string" &&
  typeof v.at === "number" &&
  Number.isFinite(v.at);

function loadHeat(q: LiquidationsQuery): Promise<Outcome<HeatValue>> {
  return cached(`heat|${q.coin}|${q.exchange}|${q.range}`, HEAT_TTL_MS, () =>
    viaShared({
      parts: ["heat", HEAT_MODEL, q.coin, q.exchange, q.range],
      ttlMs: HEAT_TTL_MS,
      // The key is read here, inside the load, and held only on its stack.
      direct: async () => {
        const key = process.env.COINGLASS_API_KEY?.trim();
        return key ? fetchHeat(q, key) : failed("down");
      },
      encode: (v) => v,
      decode: (v) => (isHeatValue(v) ? v : null),
      planPath: q.exchange === "all" ? PATH_HEAT_COIN : PATH_HEAT_PAIR,
    })
  );
}

// ── Long/short ratio ─────────────────────────────────────────────────────────
/** Reads an account-ratio history (§4): rows of { time,
 *  global_account_long_percent, global_account_short_percent, … }, the same
 *  field names on the five-exchange endpoint and on Hyperliquid's own. The
 *  percent fields are already percentages (62.62 = 62.62%) and add up to
 *  about 100 — a row that does not is not in the documented units and is left
 *  out rather than printed. Returns the plain mean of each share over the
 *  rows (one series over time; exchanges are never mixed), or null. */
export function parseAccountRatio(data: unknown): { long: number; short: number; rows: number } | null {
  if (!Array.isArray(data)) return null;
  let long = 0;
  let short = 0;
  let rows = 0;
  for (const row of data) {
    if (!isRecord(row)) continue;
    const l = num(row.global_account_long_percent);
    const s = num(row.global_account_short_percent);
    if (!Number.isFinite(l) || !Number.isFinite(s) || l < 0 || s < 0) continue;
    if (l + s < 99 || l + s > 101) continue;
    long += l;
    short += s;
    rows += 1;
  }
  return rows === 0 ? null : { long: long / rows, short: short / rows, rows };
}

function loadRatio(q: LiquidationsQuery, key: string): Promise<Outcome<NonNullable<LiqExtras["accountRatio"]>>> | null {
  // Kraken: the account and position ratio endpoints cover only Binance, OKX,
  // Bybit, Gate and HTX (§4). All: CoinGlass publishes no all-exchange
  // account ratio (only taker VOLUME, a different thing), and averaging
  // exchanges here would invent one. Both are null, not a substitute.
  if (q.exchange === "all" || q.exchange === "kraken") return null;
  const venue = q.exchange;
  // Binance, OKX and Bybit share the five-exchange endpoint and its windows.
  const windows = venue === "hyperliquid" ? RATIO_HYPERLIQUID : RATIO_BINANCE;
  // Not on the current plan: no request, no figure.
  if (windows === null) return null;
  const window = windows[q.range];
  const direct = async (): Promise<Outcome<NonNullable<LiqExtras["accountRatio"]>>> => {
    const span = { interval: window.interval, limit: String(window.limit) };
    const pair = venue === "hyperliquid" ? null : usdtPerp(venue, q.coin);
    const res =
      venue === "hyperliquid"
        ? await request(PATH_RATIO_HYPERLIQUID, { symbol: q.coin, ...span }, key)
        : await request(PATH_RATIO_GLOBAL, { exchange: CG_EXCHANGE[venue], symbol: usdtPerp(venue, q.coin), ...span }, key);
    if (!res.ok) return res;
    const parsed = parseAccountRatio(res.value);
    if (!parsed) return failed("unreadable");
    // Says exactly what is measured: ACCOUNTS, by count. Never "positions" —
    // that is a different CoinGlass endpoint and a different number.
    const where = venue === "hyperliquid" ? `${SELECTED} (${q.coin})` : `${CG_EXCHANGE[venue]} ${pair}`;
    const what = `Accounts net long against accounts net short on ${where}: a count of accounts, not the size of their positions. Averaged over ${RANGE_WORDS[q.range]} (${parsed.rows} ${window.each} ${parsed.rows === 1 ? "reading" : "readings"}).`;
    return { ok: true, value: { long: parsed.long, short: parsed.short, what } };
  };
  return cached(`ratio|${q.coin}|${venue}|${q.range}`, RATIO_TTL_MS, () =>
    viaShared({
      parts: ["ratio", q.coin, venue, q.range],
      ttlMs: RATIO_TTL_MS,
      direct,
      encode: (v) => v,
      decode: (v) =>
        isRecord(v) && typeof v.long === "number" && typeof v.short === "number" && typeof v.what === "string"
          ? { long: v.long, short: v.short, what: v.what }
          : null,
    })
  );
}

// ── Open interest ────────────────────────────────────────────────────────────
/** Reads open-interest/exchange-list (§5): an array of rows with `exchange`
 *  and `open_interest_usd`; the first row's exchange is "All", CoinGlass's
 *  own market-wide total (not guaranteed to equal the sum of the others, so
 *  it is used as given and never recomputed). Keeps only the venues the card
 *  can select, by lower-cased name. */
export function parseOpenInterest(data: unknown): Map<string, number> | null {
  if (!Array.isArray(data)) return null;
  const wanted = new Set(["all", ...Object.values(CG_EXCHANGE).map((n) => n.toLowerCase())]);
  const out = new Map<string, number>();
  for (const row of data) {
    if (!isRecord(row) || typeof row.exchange !== "string") continue;
    const name = row.exchange.toLowerCase();
    const usd = num(row.open_interest_usd);
    if (!wanted.has(name) || out.has(name) || !Number.isFinite(usd) || usd <= 0) continue;
    out.set(name, usd);
  }
  return out.size === 0 ? null : out;
}

function loadOpenInterest(coin: string, key: string): Promise<Outcome<Map<string, number>>> {
  // Keyed by coin only: one call carries every exchange's row.
  const direct = async (): Promise<Outcome<Map<string, number>>> => {
    const res = await request(PATH_OI_LIST, { symbol: coin }, key);
    if (!res.ok) return res;
    const rows = parseOpenInterest(res.value);
    return rows ? { ok: true, value: rows } : failed("unreadable");
  };
  return cached(`oi|${coin}`, OI_TTL_MS, () =>
    viaShared({
      parts: ["oi", coin],
      ttlMs: OI_TTL_MS,
      direct,
      // A Map is not JSON: stored as a plain object of the same rows.
      encode: (m) => Object.fromEntries(m),
      decode: (v) => {
        if (!isRecord(v)) return null;
        const rows = Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] > 0);
        return rows.length > 0 ? new Map(rows) : null;
      },
    })
  );
}

// ── Recorded liquidations ────────────────────────────────────────────────────
/** What already HAPPENED: futures positions CoinGlass recorded as liquidated
 *  inside a window, in US dollars. These are past liquidations, not levels
 *  where liquidations would sit, so every line that prints them says
 *  "liquidated" and names the window; they never stand in for the map's
 *  standing totals. Served on Hobbyist (the heatmap is not). */
export interface RecordedLiquidations {
  longUsd: number;
  shortUsd: number;
  /** Exactly the range asked for: never a shorter window, never scaled. */
  window: LiqRange;
  /** Epoch ms. The week and the month: the end of the newest COMPLETE
   *  four-hour period CoinGlass stamped ("source"). The day: when Sigma read
   *  CoinGlass's rolling day, which carries no time of its own ("fetch"). */
  asOf: number;
  asOfFrom: "source" | "fetch";
  /** For "all": how many exchanges the figure adds up. Null for one. */
  venues: number | null;
  /** One plain sentence: what was counted, where, over which window. */
  what: string;
}
export type RecordedReply =
  | { kind: "ok"; value: RecordedLiquidations }
  | { kind: "none"; reason: string }
  | { kind: "failed"; reason: string };

interface LiqListRow {
  name: string;
  long: number;
  short: number;
}
/** A venue name as it may appear in a URL value and a sentence. */
const VENUE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,29}$/;

/** liquidation/exchange-list (range=1d), seen live: rows of { exchange,
 *  liquidation_usd, longLiquidation_usd, shortLiquidation_usd }, the first
 *  "All" (the sum of the others, checked live). Amounts may be numbers or
 *  strings. A row that is not a plain venue name with two finite,
 *  non-negative amounts is left out; nothing usable is null. */
export function parseLiquidationExchangeList(data: unknown): LiqListRow[] | null {
  if (!Array.isArray(data)) return null;
  const out: LiqListRow[] = [];
  const seen = new Set<string>();
  for (const row of data) {
    if (!isRecord(row) || typeof row.exchange !== "string" || !VENUE_NAME.test(row.exchange)) continue;
    const long = num(row.longLiquidation_usd);
    const short = num(row.shortLiquidation_usd);
    if (!Number.isFinite(long) || !Number.isFinite(short) || long < 0 || short < 0) continue;
    const k = row.exchange.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: row.exchange, long, short });
  }
  return out.length === 0 ? null : out;
}

/** Sums the newest `periods` COMPLETE periods of a liquidation history.
 *  aggregated-history rows are { time (ms), aggregated_long_liquidation_usd,
 *  aggregated_short_liquidation_usd } (numbers, seen live); the per-pair
 *  history names them long_liquidation_usd / short_liquidation_usd and sends
 *  strings — both are read. The period still in progress is dropped, so the
 *  window is exactly periods × interval long, ending at the newest complete
 *  period's end. Fewer complete periods than that (CoinGlass's history does
 *  not reach back the whole range) is "short", never a smaller window passed
 *  off as the range; periods that are not back to back are "unreadable". */
export function sumRecordedHistory(
  data: unknown,
  periods: number,
  intervalMs: number,
  now: number
): { kind: "ok"; long: number; short: number; end: number } | { kind: "short" } | { kind: "unreadable" } {
  const unreadable = { kind: "unreadable" } as const;
  if (!Array.isArray(data) || periods < 1) return unreadable;
  const rows: { t: number; long: number; short: number }[] = [];
  for (const row of data) {
    if (!isRecord(row)) return unreadable;
    let t = num(row.time);
    const long = num(row.aggregated_long_liquidation_usd ?? row.long_liquidation_usd);
    const short = num(row.aggregated_short_liquidation_usd ?? row.short_liquidation_usd);
    if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(long) || !Number.isFinite(short) || long < 0 || short < 0) return unreadable;
    // Milliseconds live; a seconds stamp is a thousand times smaller.
    if (t < 1e11) t *= 1000;
    rows.push({ t, long, short });
  }
  rows.sort((a, b) => a.t - b.t);
  const complete = rows.filter((r) => r.t + intervalMs <= now);
  if (complete.length < periods) return { kind: "short" };
  const take = complete.slice(-periods);
  for (let i = 1; i < take.length; i += 1) if (take[i].t - take[i - 1].t !== intervalMs) return unreadable;
  let long = 0;
  let short = 0;
  for (const r of take) {
    long += r.long;
    short += r.short;
  }
  return { kind: "ok", long, short, end: take[take.length - 1].t + intervalMs };
}

interface LiqListValue {
  at: number;
  rows: LiqListRow[];
}
const isListValue = (v: unknown): v is LiqListValue =>
  isRecord(v) &&
  typeof v.at === "number" &&
  Number.isFinite(v.at) &&
  Array.isArray(v.rows) &&
  v.rows.length > 0 &&
  v.rows.every((r) => isRecord(r) && typeof r.name === "string" && typeof r.long === "number" && typeof r.short === "number");

/** The same guard fetchHeat runs: a coin CoinGlass does not list (its own
 *  coin list, cached a day) is "no data" decided here, before any recorded
 *  read is asked, so made-up symbols on the public route spend no quota.
 *  Null = go on (listed, or the list could not be read: the per-minute
 *  ceiling still applies); otherwise the failure to answer with. */
async function recordedCoinGuard(coin: string, key: string): Promise<Outcome<never> | null> {
  const coins = await coinsFor(key);
  if (coins.ok) return coins.value.has(coin) ? null : failed("empty");
  if (coins.fail === "unreadable" || coins.fail === "empty") return null;
  return failed(coins.fail, coins.retryMs);
}

/** CoinGlass's rolling day of recorded liquidations for one coin, every
 *  exchange in one reply. It answers the DAY only (for every selection); the
 *  week and the month never take their exchanges from it (see fetchRecorded). */
function loadLiquidationList(coin: string): Promise<Outcome<LiqListValue>> {
  const direct = async (): Promise<Outcome<LiqListValue>> => {
    const key = process.env.COINGLASS_API_KEY?.trim();
    if (!key) return failed("down");
    const guard = await recordedCoinGuard(coin, key);
    if (guard) return guard;
    const res = await request(PATH_LIQ_EXCHANGES, { symbol: coin, range: "1d" }, key);
    if (!res.ok) return res;
    const rows = parseLiquidationExchangeList(res.value);
    return rows ? { ok: true, value: { at: Date.now(), rows } } : failed("unreadable");
  };
  return cached(`liqlist|${coin}`, RECORDED_TTL_MS, () =>
    viaShared({
      parts: ["liqlist", coin],
      ttlMs: RECORDED_TTL_MS,
      direct,
      encode: (v) => v,
      decode: (v) => (isListValue(v) ? v : null),
    })
  );
}

interface HistoryValue {
  long: number;
  short: number;
  end: number;
  venues: number;
}
const isHistoryValue = (v: unknown): v is HistoryValue =>
  isRecord(v) && [v.long, v.short, v.end, v.venues].every((x) => typeof x === "number" && Number.isFinite(x));

function loadRecordedHistory(q: LiquidationsQuery & { range: "1w" | "1m" }, names: string[]): Promise<Outcome<HistoryValue>> {
  const periods = HISTORY_PERIODS[q.range];
  const direct = async (): Promise<Outcome<HistoryValue>> => {
    const key = process.env.COINGLASS_API_KEY?.trim();
    if (!key) return failed("down");
    const guard = await recordedCoinGuard(q.coin, key);
    if (guard) return guard;
    // One more row than the window, for the period still in progress.
    const res = await request(
      PATH_LIQ_HISTORY,
      { exchange_list: names.join(","), symbol: q.coin, interval: HISTORY_INTERVAL, limit: String(periods + 1) },
      key
    );
    if (!res.ok) return res;
    const sum = sumRecordedHistory(res.value, periods, HISTORY_INTERVAL_MS, Date.now());
    if (sum.kind === "short") return failed("empty");
    if (sum.kind === "unreadable") return failed("unreadable");
    return { ok: true, value: { long: sum.long, short: sum.short, end: sum.end, venues: names.length } };
  };
  return cached(`rec|${q.coin}|${q.exchange}|${q.range}`, RECORDED_TTL_MS, () =>
    viaShared({
      parts: ["rec", HISTORY_INTERVAL, q.coin, q.exchange, q.range],
      ttlMs: RECORDED_TTL_MS,
      direct,
      encode: (v) => v,
      decode: (v) => (isHistoryValue(v) ? v : null),
    })
  );
}

const RECORDED_WINDOW_WORDS: Record<LiqRange, string> = {
  "24h": "in CoinGlass's last 24 hours",
  "1w": "in the last 7 days of complete four-hour periods",
  "1m": "in the last 30 days of complete four-hour periods",
};

/** The exchanges a week or a month adds up for "all". CoinGlass's day list
 *  leaves out a venue with nothing in the last day, so it cannot say which
 *  venues had liquidations across a week or a month: the week and the month
 *  ask this standing roster (every venue CoinGlass listed for BTC live,
 *  2026-11-23) together with whatever the day's list names besides. A name
 *  with no history adds nothing to aggregated-history's sum (checked live
 *  with Kraken). Kraken is left out: CoinGlass records none there. */
const RECORDED_ROSTER = ["Binance", "Hyperliquid", "Bybit", "OKX", "Bitget", "Gate", "Aster", "HTX", "Lighter", "Bitfinex"] as const;

async function fetchRecorded(q: LiquidationsQuery): Promise<Outcome<RecordedLiquidations>> {
  const isAll = (r: LiqListRow) => r.name.toLowerCase() === "all";
  const where = (venueCount: number) =>
    q.exchange !== "all"
      ? `on ${q.exchange === "hyperliquid" ? SELECTED : CG_EXCHANGE[q.exchange]}`
      : q.range === "24h"
        ? `across ${venueCount === 1 ? "the one exchange" : `the ${venueCount} exchanges`} CoinGlass lists liquidations for ${q.coin} on`
        : `summed over ${venueCount === 1 ? "the one exchange" : `${venueCount} exchanges`} CoinGlass tracks`;
  const say = (venueCount: number) =>
    `${q.coin} futures positions recorded as liquidated ${where(venueCount)}, ${RECORDED_WINDOW_WORDS[q.range]}, in US dollars. Positions already closed out — not levels where liquidations would sit.`;

  if (q.range === "24h") {
    // Only the day depends on the day's list and its rows.
    const list = await loadLiquidationList(q.coin);
    if (!list.ok) return list;
    const venues = list.value.rows.filter((r) => !isAll(r));
    let row: LiqListRow | null;
    if (q.exchange === "all") {
      // A list without its own "All" row cannot answer for every exchange.
      row = list.value.rows.find(isAll) ?? null;
      if (row === null) return failed("unreadable");
    } else {
      const wanted = CG_EXCHANGE[q.exchange].toLowerCase();
      row = venues.find((r) => r.name.toLowerCase() === wanted) ?? null;
      // No row = CoinGlass records nothing there for this coin today (Kraken, live).
      if (row === null) return failed("empty");
    }
    return {
      ok: true,
      value: {
        longUsd: row.long,
        shortUsd: row.short,
        window: "24h",
        asOf: list.value.at,
        asOfFrom: "fetch",
        venues: q.exchange === "all" ? venues.length : null,
        what: say(venues.length),
      },
    };
  }

  let names: string[];
  if (q.exchange !== "all") {
    // One exchange: its own history, asked directly. An empty history is "no data".
    names = [CG_EXCHANGE[q.exchange]];
  } else {
    // Every exchange: the roster, plus any venue the day's list names that
    // the roster does not. A list that cannot be had leaves the roster alone,
    // unless the failure holds for every endpoint (then it is the answer).
    const list = await loadLiquidationList(q.coin);
    if (!list.ok && list.fail !== "down" && list.fail !== "unreadable" && list.fail !== "empty") return list;
    names = [...RECORDED_ROSTER];
    const seen = new Set(names.map((n) => n.toLowerCase()));
    if (list.ok) {
      for (const r of list.value.rows) {
        const k = r.name.toLowerCase();
        if (isAll(r) || seen.has(k)) continue;
        seen.add(k);
        names.push(r.name);
      }
    }
  }
  const h = await loadRecordedHistory({ ...q, range: q.range }, names);
  if (!h.ok) return h;
  return {
    ok: true,
    value: {
      longUsd: h.value.long,
      shortUsd: h.value.short,
      window: q.range,
      asOf: h.value.end,
      asOfFrom: "source",
      venues: q.exchange === "all" ? h.value.venues : null,
      what: say(h.value.venues),
    },
  };
}

// ── The one entry point ──────────────────────────────────────────────────────
const REASON: Record<Exclude<FailKind, "empty">, string> = {
  refused: REASON_REFUSED,
  plan: REASON_NOT_IN_PLAN,
  rejected: REASON_REJECTED,
  rate: REASON_RATE_LIMIT,
  budget: REASON_BUDGET,
  down: REASON_NO_ANSWER,
  unreadable: REASON_UNREADABLE,
};

/** Resolves with the work's result, or null once `ms` has passed. The work is
 *  not cancelled: it finishes into the cache for the next caller. */
function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function loadExtras(query: LiquidationsQuery, key: string, started: number): Promise<LiqExtras> {
  const left = Math.max(EXTRAS_MIN_MS, overallMs - (Date.now() - started));
  const ratioWork = loadRatio(query, key);
  const [ratio, oi] = await Promise.all([
    ratioWork === null ? null : within(ratioWork, left),
    within(loadOpenInterest(query.coin, key), left),
  ]);
  const oiUsd = oi !== null && oi.ok ? (oi.value.get(query.exchange === "all" ? "all" : CG_EXCHANGE[query.exchange].toLowerCase()) ?? null) : null;
  return {
    accountRatio: ratio !== null && ratio.ok ? ratio.value : null,
    openInterestUsd: oiUsd,
    openInterestWhat:
      oiUsd === null
        ? null
        : query.exchange === "all"
          ? `${query.coin} futures open interest across every exchange CoinGlass tracks (its own market-wide total), in US dollars. Current; it does not follow the range.`
          : `${query.coin} futures open interest on ${query.exchange === "hyperliquid" ? SELECTED : CG_EXCHANGE[query.exchange]}, every ${query.coin} contract CoinGlass tracks there, in US dollars. Current; it does not follow the range.`,
  };
}

/** The recorded liquidations for one coin, exchange and range: what CoinGlass
 *  recorded as liquidated in that window, in US dollars. Independent of the
 *  heatmap — served on plans that do not include it. "none" = CoinGlass has
 *  nothing for this selection (no key, no such exchange or coin, a history
 *  shorter than the range); "failed" = the attempt failed. Never throws. */
export async function getRecordedLiquidations(q: LiquidationsQuery): Promise<RecordedReply> {
  try {
    const parsed = parseLiquidationsQuery(q ?? { coin: null, exchange: null, range: null });
    if (!parsed.ok) return { kind: "failed", reason: REASON_BAD_REQUEST };
    const query = parsed.query;
    // Only a set / not-set test here; the loads read the key themselves.
    if (!process.env.COINGLASS_API_KEY?.trim()) return { kind: "none", reason: REASON_NOT_CONNECTED };
    const out = await fetchRecorded(query);
    if (out.ok) return { kind: "ok", value: out.value };
    if (out.fail === "empty") return { kind: "none", reason: reasonNoData(query.exchange, query.coin) };
    return { kind: "failed", reason: REASON[out.fail] };
  } catch {
    return { kind: "failed", reason: REASON_NO_ANSWER };
  }
}

/** The liquidation heatmap for one coin, exchange and range from CoinGlass,
 *  with the outside figures beside it — or, on ANY failure, no heat and the
 *  plain reason, so the caller shows Sigma's own estimate under a visible
 *  label (the extras still ride along when CoinGlass served them). Never
 *  throws. With no key it makes no request at all. */
export async function getLiquidations(q: LiquidationsQuery): Promise<LiquidationsReply> {
  try {
    const parsed = parseLiquidationsQuery(q ?? { coin: null, exchange: null, range: null });
    if (!parsed.ok) return fallback(REASON_BAD_REQUEST);
    const query = parsed.query;
    // Read per call and held only in this stack: never cached, never logged.
    const key = process.env.COINGLASS_API_KEY?.trim();
    if (!key) return fallback(REASON_NOT_CONNECTED);
    const started = Date.now();

    // The heatmap first: it needs the highest plan (Professional). Its
    // extras are asked whatever it answers — the ratio and the open interest
    // are on lower plans, and on Hobbyist they are the outside figures there
    // are. A refused map still costs them nothing extra: each is cached.
    const heat = await loadHeat(query);

    // A failed extra is just absent: the map stands on its own. So is a LATE
    // one — each gets what is left of the overall deadline and no more.
    // Only when the map was served or refused for itself (the plan, or a
    // reply Sigma could not read): a refused key, a rate limit, Sigma's own
    // ceiling or a down upstream hold for every endpoint alike, and a
    // selection CoinGlass does not list ("empty") has nothing beside it.
    const extras = heat.ok || heat.fail === "plan" || heat.fail === "unreadable" ? await loadExtras(query, key, started) : null;
    if (!heat.ok) {
      const reply = fallback(heat.fail === "empty" ? reasonNoData(query.exchange, query.coin) : REASON[heat.fail]);
      return extras !== null && (extras.accountRatio !== null || extras.openInterestUsd !== null) ? { ...reply, extras } : reply;
    }
    return {
      heat: heat.value.heat,
      extras,
      source: {
        kind: "coinglass",
        network: "mainnet",
        label: `Data Source: CoinGlass · ${heat.value.what}`,
        fallbackReason: null,
        url: ATTRIBUTION_URL,
      },
      fetchedAt: heat.value.at,
    };
  } catch {
    // Nothing above should throw; if it does, the reason stays generic so no
    // internal detail reaches a screen.
    return fallback(REASON_NO_ANSWER);
  }
}
