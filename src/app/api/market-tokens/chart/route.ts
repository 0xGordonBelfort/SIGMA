// GET /api/market-tokens/chart?chain=&address=&range=live|1h|4h|all&candle=
//
// Price history (dollar candles) for one token of the multi-chain board: a
// token that did NOT launch on Sigma, so has no trades of its own here.
// lib/marketTokens/priceHistory.ts has the whole case: why, the vendor, what
// was verified, and the one parameter that must never be left off.
//
// A REGISTRY STOCK has a chart whether or not the board lists it: the pool its
// price is read from (lib/stocks/stockPrices.ts). A pool's candles are for one
// raw token, so they are divided into shares, as that price is.
//
//   { range, candle, source, shown, points: [{ t, o, h, l, c, v }] }  oldest first
//
// `points` carries a run-up BEFORE the window, for indicators that need one;
// the window itself is the last `shown` of them.
//
// `candle` is the size of candle the reader picked (candleSizes.ts), left off
// for the window's own. The answer says which it was drawn in: a pick this
// token's window cannot hold, or has no two candles of, is answered with the
// window's own.
//
// `points` is empty, with a `reason`, when there is nothing to draw:
//   unknown-token   not on the board, nor a registry stock (this is not an open
//                   proxy to the vendor)
//   no-pool         on the board, but no pool address was recorded for it
//   no-key          production with no COINGECKO_API_KEY: no feed is used
//   no-history      the vendor does not know the pool
// A vendor failure (throttle, error, timeout) is 503, never empty points: the
// page then says the chart could not be read, not that nothing traded.
//
// Signed-in members only: a cold read spends vendor quota.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { cgConfig } from "@/lib/marketTokens/coingecko7d";
import { isCandleSize, isSeconds } from "@/lib/marketTokens/candleSizes";
import { CHAINS, type Chain } from "@/lib/marketTokens/dexscreener";
import {
  GT_NETWORK,
  HALF_YEAR_DAYS,
  historyWindow,
  isHistoryRange,
  isTokenAddress,
  ohlcvPath,
  parseOhlcv,
  quietBefore,
  secondsFromTrades,
  toSize,
  upToNow,
  type HistoryPoint,
  type HistoryRange,
  type HistoryWindow,
} from "@/lib/marketTokens/priceHistory";
import { TRADES_TTL_S, parseTrades, tradesPath } from "@/lib/marketTokens/tokenFeed";
import { feedGet, poolOf, type TokenPool } from "@/lib/marketTokens/tokenPool";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

const PRIVATE = { "Cache-Control": "private, max-age=10" };

/** The feed answered that its plan has no candles under a minute: it is not
 *  asked for them again for this long. */
const NO_SECONDS_MS = 6 * 60 * 60_000;
let noSecondsAt = 0;

/** One window's candles, in shares, carried on to this moment. `points` is null
 *  when the feed did not answer. */
async function candles(
  network: string,
  pool: { token: string; pool: string; per: number },
  range: HistoryRange,
  w: HistoryWindow
): Promise<{ status: number; points: HistoryPoint[] | null }> {
  const { per } = pool;
  const read = async (one: HistoryWindow, before?: number) => {
    // The token is named, always: see priceHistory.ts.
    const { status, json } = await feedGet(ohlcvPath(network, pool.pool, pool.token, one, before), one.ttlS);
    if (json === null) return { status, points: null };
    const raw = parseOhlcv(json);
    return { status, points: per === 1 ? raw : raw.map((p) => ({ ...p, o: p.o / per, h: p.h / per, l: p.l / per, c: p.c / per })) };
  };

  /** The seconds, cut from the pool's own last trades. */
  const fromTrades = async () => {
    const { status, json } = await feedGet(tradesPath(network, pool.pool, pool.token), TRADES_TTL_S);
    if (json === null) return { status, points: null };
    const trades = parseTrades(json, pool.token, per);
    // Its one-minute candles say what the price was before a quiet day's first.
    const minutes = quietBefore(trades, w, Date.now()) ? ((await read(historyWindow(range, null))).points ?? []) : [];
    return { status, points: secondsFromTrades(trades, w, Date.now(), minutes) };
  };

  if (isSeconds(w.size) && Date.now() - noSecondsAt < NO_SECONDS_MS) return fromTrades();
  const first = await read(w);
  if (isSeconds(w.size) && (first.status === 401 || first.status === 403)) {
    noSecondsAt = Date.now();
    return fromTrades();
  }
  if (first.points === null) return first;
  let points = first.points;
  // One answer is at most half a year of days, and the window is longer.
  if (w.timeframe === "day" && points.length >= HALF_YEAR_DAYS) {
    const earlier = await read(w, Date.parse(points[0].t));
    points = [...(earlier.points ?? []).filter((p) => p.t < points[0].t), ...points];
  }
  return { status: first.status, points: toSize(upToNow(points, w, Date.now()), w) };
}

export async function GET(req: Request) {
  let user: Awaited<ReturnType<typeof getCurrentUser>> = null;
  try {
    user = await getCurrentUser();
  } catch {
    user = null;
  }
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });

  const q = new URL(req.url).searchParams;
  const chain = q.get("chain") ?? "";
  const address = (q.get("address") ?? "").trim();
  const range = q.get("range") ?? "1h";
  const asked = q.get("candle");
  if (!(CHAINS as readonly string[]).includes(chain) || !isTokenAddress(chain, address) || !isHistoryRange(range)) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }

  const empty = (reason: string) =>
    NextResponse.json({ range, source: null, shown: 0, points: [], reason }, { headers: PRIVATE });

  let pool: TokenPool;
  try {
    pool = await poolOf(chain as Chain, address);
  } catch {
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
  if (!pool) return empty("unknown-token");
  if (!pool.pool) return empty("no-pool");

  const cfg = cgConfig();
  if (!cfg) return empty("no-key");
  const network = GT_NETWORK[chain as Chain];
  const from = { token: pool.token, pool: pool.pool, per: pool.per };
  const age = pool.createdAt != null ? Date.now() - pool.createdAt : null;
  let window = historyWindow(range, age, isCandleSize(asked) ? asked : null);
  let got = await candles(network, from, range, window);
  const own = historyWindow(range, age);
  if (got.points !== null && got.points.length < 2 && own.size !== window.size) {
    window = own;
    got = await candles(network, from, range, window);
  }
  if (got.status === 404) return empty("no-history");
  if (got.points === null) return NextResponse.json({ error: "UPSTREAM", status: got.status }, { status: 503 });
  const { points } = got;
  return NextResponse.json(
    {
      range,
      candle: window.size,
      source: cfg.keyless ? "geckoterminal" : "coingecko",
      shown: Math.min(points.length, window.limit),
      points,
      ...(points.length ? {} : { reason: "no-history" }),
    },
    { headers: PRIVATE }
  );
}
