// GET /api/market-tokens/about?chain=&address=
//
// The facts of one token that did not launch on Sigma, or of a registry stock:
// the phone token page's About tab (founder, 2026-12-24). A launch's come from
// its own row and tape. lib/marketTokens/tokenFeed.ts has the feed's three
// answers this is put together from, and what each field is.
//
//   { about: TokenAbout }   what the feed did not say is null
//
// `partial` says the feed refused one of the three (it counts calls by the
// minute): what is missing is owed, not unknown, and the tab asks again.
// `reason` says why there is nothing (as the chart route's does); a feed that
// answered none of the three is 503. Signed-in members only: a cold read
// spends vendor quota.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { cgConfig } from "@/lib/marketTokens/coingecko7d";
import { CHAINS, type Chain } from "@/lib/marketTokens/dexscreener";
import { GT_NETWORK, isTokenAddress } from "@/lib/marketTokens/priceHistory";
import { parseAbout } from "@/lib/marketTokens/tokenFeed";
import { feedGet, poolOf } from "@/lib/marketTokens/tokenPool";
import { wholeCoins } from "@/lib/marketTokens/wholeCoin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

/** Trades and liquidity move; what a token is does not. */
const POOL_TTL_S = 30;
const TOKEN_TTL_S = 300;
const INFO_TTL_S = 3_600;
const PRIVATE = { "cache-control": "private, max-age=20" };

export async function GET(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const chain = q.get("chain") ?? "";
  const address = (q.get("address") ?? "").trim();
  if (!(CHAINS as readonly string[]).includes(chain) || !isTokenAddress(chain, address)) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  const empty = (reason: string) => NextResponse.json({ about: null, reason }, { headers: PRIVATE });
  try {
    const pool = await poolOf(chain as Chain, address);
    if (!pool) return empty("unknown-token");
    if (!cgConfig()) return empty("no-key");
    const net = `/networks/${GT_NETWORK[chain as Chain]}`;
    const token = encodeURIComponent(pool.token);
    const [coins, info, facts, trading] = await Promise.all([
      wholeCoins(pool.coin ? [pool.coin] : []),
      feedGet(`${net}/tokens/${token}/info`, INFO_TTL_S),
      feedGet(`${net}/tokens/${token}`, TOKEN_TTL_S),
      pool.pool
        ? feedGet(
            `${net}/pools/${encodeURIComponent(pool.pool)}?include=base_token,quote_token,dex&include_volume_breakdown=true`,
            POOL_TTL_S
          )
        : Promise.resolve({ status: 404, json: null }),
    ]);
    const answers = [info, facts, trading];
    if (answers.every((a) => a.json === null)) {
      return answers.some((a) => a.status === 404)
        ? empty("no-history")
        : NextResponse.json({ error: "UPSTREAM", status: info.status }, { status: 503 });
    }
    const partial = answers.some((a) => a.json === null && a.status !== 404);
    const about = parseAbout(info.json, facts.json, trading.json, pool.token, pool.per);
    // The feed counts what is on this one chain. A known coin's supply is all
    // of it, the one its market cap is (lib/marketTokens/figures).
    const supply = (pool.coin && coins.get(pool.coin)?.supply) || about.supply;
    return NextResponse.json(
      { about: { ...about, supply }, ...(partial ? { partial } : {}) },
      { headers: partial ? { "cache-control": "no-store" } : PRIVATE }
    );
  } catch {
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
