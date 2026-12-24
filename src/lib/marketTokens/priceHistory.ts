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
// ── WHAT IS SERVED, AND TO WHOM ──
// Only tokens in MarketToken (the route looks the pool up there; it is not an
// open proxy to the vendor) and the registry's stocks (the pool their price
// is read from, lib/stocks/stockPrices.ts), and only to a signed-in member:
// each cold read spends vendor quota. Answers are kept in Next's shared fetch cache for a
// short time that depends on the window (HISTORY_WINDOWS), so a token many
// people are looking at costs one upstream call per window per interval, not
// one per viewer.
//
// The pure parts are run by priceHistory.check.ts.

import type { Chain } from "./dexscreener";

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

export interface HistoryWindow {
  timeframe: "minute" | "hour" | "day";
  /** Candle size in `timeframe` units. The vendor takes 1 / 5 / 15 minutes,
   *  1 / 4 / 12 hours, 1 day. */
  aggregate: number;
  /** How many candles the WINDOW is. The call asks for these plus the
   *  run-up (historyLimit). */
  limit: number;
  /** How long one answer serves everyone, in seconds. */
  ttlS: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const UNIT_MS: Record<HistoryWindow["timeframe"], number> = { minute: 60_000, hour: 60 * 60_000, day: DAY_MS };

/** The candles to ask for. LIVE, 1H and 4H are fixed. ALL has no fixed
 *  window (the token's whole life), so its candle size follows the pool's
 *  age: an hours-old pool in hourly candles, a years-old one in daily. An
 *  unknown age is treated as old. */
export function historyWindow(range: HistoryRange, pairAgeMs: number | null): HistoryWindow {
  if (range === "live") return { timeframe: "minute", aggregate: 1, limit: 30, ttlS: 15 };
  if (range === "1h") return { timeframe: "minute", aggregate: 1, limit: 60, ttlS: 45 };
  if (range === "4h") return { timeframe: "minute", aggregate: 5, limit: 48, ttlS: 120 };
  const age = pairAgeMs != null && pairAgeMs >= 0 ? pairAgeMs : Infinity;
  if (age < 4 * DAY_MS) return { timeframe: "hour", aggregate: 1, limit: 96, ttlS: 300 };
  if (age < 40 * DAY_MS) return { timeframe: "hour", aggregate: 4, limit: 240, ttlS: 900 };
  if (age < 120 * DAY_MS) return { timeframe: "hour", aggregate: 12, limit: 240, ttlS: 900 };
  return { timeframe: "day", aggregate: 1, limit: 365, ttlS: 1800 };
}

/** How many candles one call asks for: the window and its run-up. */
export const historyLimit = (w: HistoryWindow): number => Math.min(HISTORY_MAX, w.limit + HISTORY_RUNUP);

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

/** The path and query for one pool's candles (the same under either base). */
export function ohlcvPath(network: string, pool: string, token: string, w: HistoryWindow): string {
  const q = new URLSearchParams({
    aggregate: String(w.aggregate),
    limit: String(historyLimit(w)),
    currency: "usd",
    token,
    include_empty_intervals: "true",
  });
  return `/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(pool)}/ohlcv/${w.timeframe}?${q.toString()}`;
}

/** An EVM address or a Solana mint, by shape. What the route accepts before
 *  it touches the database. */
export function isTokenAddress(chain: string, address: string): boolean {
  return chain === "solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) : /^0x[0-9a-fA-F]{40}$/.test(address);
}
