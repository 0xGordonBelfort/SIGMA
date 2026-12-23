// GET /api/market-tokens/chart?chain=&address=&range=live|1h|4h|all
//
// Price history (dollar candles) for one token of the multi-chain board: a
// token that did NOT launch on Sigma, so has no trades of its own here.
// lib/marketTokens/priceHistory.ts has the whole case: why, the vendor, what
// was verified, and the one parameter that must never be left off.
//
//   { range, source, shown, points: [{ t, o, h, l, c, v }] }     oldest first
//
// `points` carries a run-up BEFORE the window, for indicators that need one;
// the window itself is the last `shown` of them.
//
// `points` is empty, with a `reason`, when there is nothing to draw:
//   unknown-token   not on the board (this is not an open proxy to the vendor)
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
} from "@/lib/marketTokens/priceHistory";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

/** GeckoTerminal's own public base: the same JSON, no key. Local runs only
 *  (cgConfig never answers keyless in production). */
const KEYLESS_BASE = "https://api.geckoterminal.com/api/v2";
const TIMEOUT_MS = 8_000;

// Which pool a board token trades in does not change between two looks at
// its chart: one database read per token every ten minutes, not one per poll.
const POOL_MS = 10 * 60_000;
const POOLS_MAX = 2_000;
type Pool = { token: string; pool: string | null; createdAt: number | null } | null;
const pools = new Map<string, { at: number; pool: Pool }>();

async function poolOf(chain: Chain, address: string): Promise<Pool> {
  const key = `${chain}:${chain === "solana" ? address : address.toLowerCase()}`;
  const hit = pools.get(key);
  if (hit && Date.now() - hit.at < POOL_MS) return hit.pool;
  const row = await prisma.marketToken.findFirst({
    // A Solana mint is case-sensitive; an EVM address is not, and the board
    // stores it in mixed case.
    where: { chain, tokenAddress: chain === "solana" ? address : { equals: address, mode: "insensitive" } },
    select: { tokenAddress: true, pairAddress: true, pairCreatedAt: true },
  });
  const pool: Pool = row
    ? { token: row.tokenAddress, pool: row.pairAddress || null, createdAt: row.pairCreatedAt?.getTime() ?? null }
    : null;
  if (pools.size >= POOLS_MAX) pools.clear();
  pools.set(key, { at: Date.now(), pool });
  return pool;
}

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

  let pool: Pool;
  try {
    pool = await poolOf(chain as Chain, address);
  } catch {
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
  if (!pool) return empty("unknown-token");
  if (!pool.pool) return empty("no-pool");

  const cfg = cgConfig();
  if (!cfg) return empty("no-key");
  const base = cfg.keyless ? KEYLESS_BASE : `${cfg.base}/onchain`;
  const window = historyWindow(range, pool.createdAt != null ? Date.now() - pool.createdAt : null);
  // The token is named, always: see priceHistory.ts.
  const url = `${base}${ohlcvPath(GT_NETWORK[chain as Chain], pool.pool, pool.token, window)}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json", ...cfg.headers },
      signal: ctrl.signal,
      // Shared by every instance: one upstream call per pool and window per
      // interval, whoever is looking.
      next: { revalidate: window.ttlS },
    });
    if (res.status === 404) return empty("no-history");
    if (!res.ok) return NextResponse.json({ error: "UPSTREAM", status: res.status }, { status: 503 });
    const points = parseOhlcv(await res.json());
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
  } catch {
    return NextResponse.json({ error: "UPSTREAM", status: 0 }, { status: 503 });
  } finally {
    clearTimeout(timer);
  }
}
