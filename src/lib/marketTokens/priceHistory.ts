// Price history for a token that did NOT launch on Sigma (founder 2026-12-23,
// after seeing "No price history yet" on the phone token page: "Wire a feed").
//
// ── THE GAP THIS FILLS ──
// A Sigma launch's chart is its own indexed trades
// (GET /api/launchpad/[mint]/chart). An outside token (cbBTC, WETH, SOL and
// most of the board) has no trades here, so until now it had no chart
// anywhere in the app. The board itself comes from DexScreener, whose API
// has no candles.
//
// ── THE SOURCE: COINGECKO'S ON-CHAIN (GECKOTERMINAL) CANDLES ──
// CoinGecko is already this app's keyed market-data vendor (coingecko7d.ts,
// COINGECKO_API_KEY). Its on-chain API serves OHLCV for any DEX pool by pool
// address, and MarketToken already stores each token's pool (`pairAddress`,
// from DexScreener). One call for a chart, no mapping table, every chain the
// board has.
//   keyed (production, beta)   {cgConfig base}/onchain/networks/…  + the key
//   keyless (local runs only)  https://api.geckoterminal.com/api/v2/…
// The two serve the same JSON. Keyless is never used in production, the rule
// cgConfig already keeps: with no key there, there is no feed and the chart
// says so.
//
// Checked against the live API on 2026-12-23, not taken from memory:
//   • all six of our chains exist there, under the ids in GT_NETWORK
//     (ours "ethereum" is theirs "eth"; the rest are the same word);
//   • the answer is `data.attributes.ohlcv_list`, rows of
//     [unix seconds, open, high, low, close, volume], NEWEST FIRST;
//   • `currency=usd` prices the candles in dollars;
//   • ⚠️ `token=<address>` is NOT optional for us. Without it the candles are
//     the pool's base token as THEY order the pair, which is not always the
//     token the board lists (a USDC/WETH pool answered with WETH by default
//     and with USDC when asked for USDC). Always name the token;
//   • ⚠️ neither is `include_empty_intervals=true`. Without it a minute nobody
//     traded in is left out, so sixty one-minute candles of a quiet token
//     were its last sixty TRADED minutes: a "1H" chart of nearly ten hours,
//     and a "1h" move to match (CRCL, 2026-12-24). With it each window is the
//     time it says, and a quiet minute is level at the last price;
//   • it still stops at the pool's LAST trade, not at this moment. upToNow
//     carries the candles on from there.
//
// ── CANDLE SIZES (founder, 2026-12-26: the chart's candle button) ──
// Checked against its documents and the live API on 2026-12-26:
//   • its candles are 1 / 15 / 30 seconds, 1 / 5 / 15 minutes, 1 / 4 / 12 hours
//     and 1 day. A half hour is two of its quarters and a week seven of its
//     days (joinCandles);
//   • one answer is at most half a year, so a week's candles take two of them;
//   • ⚠️ SECONDS ARE FOR ITS PAID PLANS. Any other key is told so with a 401.
//     Its list of a pool's trades, the last three hundred of a day, is on every
//     plan, and the seconds are then cut from those (secondsFromTrades). On a
//     busy pool that list is minutes long: the chart then starts where it does.
//
// ── WHAT IS SERVED, AND TO WHOM ──
// Only tokens in MarketToken (the route looks the pool up there; it is not an
// open proxy to the vendor) and the registry's stocks (the pool their price
// is read from, lib/stocks/stockPrices.ts), and only to a signed-in member:
// each cold read spends vendor quota. Answers are kept in Next's shared fetch cache for a
// short time that depends on the window (HISTORY_WINDOWS), so a token many
// people are looking at costs one upstream call per window per interval, not
// one per viewer.
//
// The pure parts are run by token/phone/chartTools.check.ts.

import { CANDLE_MS, candleCount, cutCandles, drawnSize, isSeconds, joinCandles, type CandleSize } from "./candleSizes";
import type { Chain } from "./dexscreener";
import type { FeedTrade } from "./tokenFeed";

/** Our MarketToken.chain → the vendor's network id. Verified 2026-12-23
 *  against GET /networks (224 listed). */
export const GT_NETWORK: Record<Chain, string> = {
  solana: "solana",
  base: "base",
  bsc: "bsc",
  ethereum: "eth",
  hyperevm: "hyperevm",
  robinhood: "robinhood",
};

/** CoinGecko's on-chain API under one of cgConfig's answers: a path of the
 *  keyed base, or GeckoTerminal's own public one, which serves the same JSON
 *  without a key (local runs only: cgConfig is never keyless in production). */
export const onchainBase = (cfg: { base: string; keyless: boolean }): string =>
  cfg.keyless ? "https://api.geckoterminal.com/api/v2" : `${cfg.base}/onchain`;

export const HISTORY_RANGES = ["live", "1h", "4h", "all"] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

export const isHistoryRange = (v: unknown): v is HistoryRange =>
  typeof v === "string" && (HISTORY_RANGES as readonly string[]).includes(v);

/** Candles asked for BEFORE the window, so an indicator that needs a long
 *  run-up (an EMA 200) is real by the time the window starts. They are sent
 *  to the page, which draws only the window (`shown`). */
export const HISTORY_RUNUP = 200;
/** The vendor's ceiling on one answer. */
export const HISTORY_MAX = 1000;
/** And its other one: the days of about half a year. An answer that long may
 *  have more before it. (183 came for a thousand asked, 2026-12-26.) */
export const HALF_YEAR_DAYS = 180;

/** One of the feed's own candles, and how many of them make one of ours. */
interface FeedCandle {
  timeframe: "second" | "minute" | "hour" | "day";
  /** Its length in `timeframe` units. */
  aggregate: number;
  join: number;
  /** How long one answer serves everyone, in seconds. */
  ttlS: number;
}

export interface HistoryWindow extends FeedCandle {
  /** The candle drawn. */
  size: CandleSize;
  /** How many of them the WINDOW is. The call asks for these plus the run-up
   *  (historyLimit). */
  limit: number;
}

const FEED: Record<CandleSize, FeedCandle> = {
  "1s": { timeframe: "second", aggregate: 1, join: 1, ttlS: 5 },
  "15s": { timeframe: "second", aggregate: 15, join: 1, ttlS: 10 },
  "30s": { timeframe: "second", aggregate: 30, join: 1, ttlS: 15 },
  "1m": { timeframe: "minute", aggregate: 1, join: 1, ttlS: 45 },
  "5m": { timeframe: "minute", aggregate: 5, join: 1, ttlS: 120 },
  "15m": { timeframe: "minute", aggregate: 15, join: 1, ttlS: 300 },
  "30m": { timeframe: "minute", aggregate: 15, join: 2, ttlS: 300 },
  "1h": { timeframe: "hour", aggregate: 1, join: 1, ttlS: 300 },
  "4h": { timeframe: "hour", aggregate: 4, join: 1, ttlS: 900 },
  "12h": { timeframe: "hour", aggregate: 12, join: 1, ttlS: 900 },
  "1d": { timeframe: "day", aggregate: 1, join: 1, ttlS: 1800 },
  "1w": { timeframe: "day", aggregate: 1, join: 7, ttlS: 1800 },
};
/** LIVE's candles are read again this often, whatever their size. */
const LIVE_TTL_S = 15;

const UNIT_MS: Record<FeedCandle["timeframe"], number> = { second: 1_000, minute: 60_000, hour: 60 * 60_000, day: 24 * 60 * 60_000 };

/** The candles to ask for: the reader's pick of a size where the window can
 *  hold it, the window's own otherwise (candleSizes has both). ALL's own goes
 *  by the pool's age; an unknown age is treated as old. */
export function historyWindow(range: HistoryRange, pairAgeMs: number | null, picked: CandleSize | null = null): HistoryWindow {
  const age = pairAgeMs !== null && pairAgeMs >= 0 ? pairAgeMs : null;
  const size = drawnSize(range, picked, age, false);
  const feed = FEED[size];
  return { ...feed, size, limit: candleCount(range, size, age) ?? 60, ttlS: range === "live" ? Math.min(LIVE_TTL_S, feed.ttlS) : feed.ttlS };
}

/** How many of the feed's candles one call asks for: the window and its
 *  run-up. */
export const historyLimit = (w: HistoryWindow): number => Math.min(HISTORY_MAX, (w.limit + HISTORY_RUNUP) * w.join);

/** One candle, in dollars. `t` is ISO, the launch chart route's own field
 *  names, so one reader takes both. */
export interface HistoryPoint {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** The vendor's answer → candles, oldest first. A row that is not six finite
 *  numbers with a positive price is dropped, and anything that is not the
 *  expected shape is no candles: never a guess. */
export function parseOhlcv(json: unknown): HistoryPoint[] {
  const list = (json as { data?: { attributes?: { ohlcv_list?: unknown } } } | null)?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  const out: HistoryPoint[] = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const [ts, o, h, l, c] = row.map(Number);
    const v = Number(row[5] ?? 0);
    if (![ts, o, h, l, c].every(Number.isFinite) || !(c > 0) || !(o > 0) || !(ts > 0)) continue;
    out.push({ t: new Date(ts * 1000).toISOString(), o, h, l, c, v: Number.isFinite(v) ? v : 0 });
  }
  out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  return out;
}

/** The candles carried on to this moment, level at the last price: nothing
 *  traded since, so that is still what it costs. Without this the last hour
 *  of a quiet token is the hour before its last trade. */
export function upToNow(points: HistoryPoint[], w: HistoryWindow, nowMs: number): HistoryPoint[] {
  const last = points[points.length - 1];
  if (!last) return points;
  const step = UNIT_MS[w.timeframe] * w.aggregate;
  const from = Date.parse(last.t);
  const quiet = Math.floor((nowMs - from) / step);
  if (!(quiet > 0)) return points;
  const most = historyLimit(w);
  const added = Math.min(quiet, most);
  const level = Array.from({ length: added }, (_, i) => ({
    t: new Date(from + (quiet - added + 1 + i) * step).toISOString(),
    o: last.c,
    h: last.c,
    l: last.c,
    c: last.c,
    v: 0,
  }));
  return [...points, ...level].slice(-most);
}

/** The path and query for one pool's candles (the same under either base).
 *  `before`: the ones that came before that moment, for a second page. */
export function ohlcvPath(network: string, pool: string, token: string, w: HistoryWindow, before?: number): string {
  const q = new URLSearchParams({
    aggregate: String(w.aggregate),
    limit: String(historyLimit(w)),
    currency: "usd",
    token,
    include_empty_intervals: "true",
    ...(before !== undefined ? { before_timestamp: String(Math.floor(before / 1000)) } : {}),
  });
  return `/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(pool)}/ohlcv/${w.timeframe}?${q.toString()}`;
}

const point = (t: number, c: Omit<HistoryPoint, "t">): HistoryPoint => ({ t: new Date(t).toISOString(), o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });

/** The feed's candles as the size drawn: themselves, or joined (a half hour, a
 *  week). */
export function toSize(points: HistoryPoint[], w: HistoryWindow): HistoryPoint[] {
  if (w.join === 1) return points;
  return joinCandles(points.map((p) => ({ ...p, t: Date.parse(p.t) })), w.size).map((c) => point(c.t, c));
}

/** The most trades the feed lists for a pool: a shorter list is all of the last
 *  day's. */
export const TRADES_LISTED = 300;
/** A trade under a dollar does not set the price: its amounts are rounded, and
 *  what is left of them can be a price nobody paid. */
const LEAST_USD = 1;

/** A POOL'S SECONDS, CUT FROM ITS OWN LAST TRADES, for a feed whose plan has no
 *  candles under a minute. `held` is its one-minute candles, for the price as
 *  the first trade came. They are needed only where the list is the whole of a
 *  quiet day (`quietBefore` says when). */
export function secondsFromTrades(trades: readonly FeedTrade[], w: HistoryWindow, nowMs: number, held: readonly HistoryPoint[] = []): HistoryPoint[] {
  const priced = trades.flatMap((one) => (one.priceUsd !== null ? [{ t: one.at, p: one.priceUsd, v: one.usd }] : []));
  const real = priced.filter((one) => one.v >= LEAST_USD);
  const ticks = (real.length > 0 ? real : priced).sort((a, b) => a.t - b.t);
  const from = nowMs - (w.limit + HISTORY_RUNUP) * CANDLE_MS[w.size];
  const earlier = ticks.filter((one) => one.t < from);
  const first = ticks.find((one) => one.t >= from)?.t ?? nowMs;
  const minutes = held.filter((p) => Date.parse(p.t) + 60_000 <= first);
  const before = earlier[earlier.length - 1]?.p ?? (minutes[minutes.length - 1] ?? held[0])?.c ?? null;
  return cutCandles(ticks, w.size, from, nowMs, before).map((c) => point(c.t, c));
}

/** The list is the whole of the last day, and nothing in it is as old as the
 *  window: what the price was before it comes from the minute candles. */
export const quietBefore = (trades: readonly FeedTrade[], w: HistoryWindow, nowMs: number): boolean =>
  isSeconds(w.size) && trades.length < TRADES_LISTED && !trades.some((one) => one.at < nowMs - w.limit * CANDLE_MS[w.size]);

/** An EVM address or a Solana mint, by shape. What the route accepts before
 *  it touches the database. */
export function isTokenAddress(chain: string, address: string): boolean {
  return chain === "solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) : /^0x[0-9a-fA-F]{40}$/.test(address);
}
