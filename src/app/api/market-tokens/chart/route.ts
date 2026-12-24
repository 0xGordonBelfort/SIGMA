// GET /api/market-tokens/chart?chain=&address=&range=live|1h|4h|all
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
//   { range, source, shown, points: [{ t, o, h, l, c, v }] }     oldest first
//
// `points` carries a run-up BEFORE the window, for indicators that need one;
// the window itself is the last `shown` of them.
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
import { CHAINS, type Chain } from "@/lib/marketTokens/dexscreener";
import {
  GT_NETWORK,
  historyWindow,
  isHistoryRange,
  isTokenAddress,
  ohlcvPath,
  parseOhlcv,
  upToNow,
} from "@/lib/marketTokens/priceHistory";
import { feedGet, poolOf, type TokenPool } from "@/lib/marketTokens/tokenPool";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

const PRIVATE = { "Cache-Control": "private, max-age=10" };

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
  const window = historyWindow(range, pool.createdAt != null ? Date.now() - pool.createdAt : null);
  // The token is named, always: see priceHistory.ts.
  const { status, json } = await feedGet(ohlcvPath(GT_NETWORK[chain as Chain], pool.pool, pool.token, window), window.ttlS);
  if (status === 404) return empty("no-history");
  if (json === null) return NextResponse.json({ error: "UPSTREAM", status }, { status: 503 });
  const { per } = pool;
  const raw = parseOhlcv(json);
  const shares = per === 1 ? raw : raw.map((p) => ({ ...p, o: p.o / per, h: p.h / per, l: p.l / per, c: p.c / per }));
  const points = upToNow(shares, window, Date.now());
  return NextResponse.json(
    {
      range,
      source: cfg.keyless ? "geckoterminal" : "coingecko",
      shown: Math.min(points.length, window.limit),
      points,
      ...(points.length ? {} : { reason: "no-history" }),
    },
    { headers: PRIVATE }
  );
}
