// /api/market-tokens/cron/sync — pulls DexScreener into MarketToken.
//
// Auth: the house pattern — bearer SIGMA_INTERNAL_TOKEN or CRON_SECRET
// (Vercel Cron injects the latter automatically), or an admin session so
// the sweep can be run by hand while iterating.

import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { runMarketTokenSync } from "@/lib/marketTokens/sync";

// isCronAuthorized uses node:crypto (timingSafeEqual) — Node runtime, never edge.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The sweep makes up to 41 upstream calls, not "~20" as this comment claimed:
// 1 boosts call + one batch per chain present in it (<= 6) + 34 seed queries
// (solana 8, base 6, bsc 5, ethereum 6, hyperevm 5, robinhood 4). The default
// 10s would cut it off — and 60 is not slack either: getJson aborts at 15s, so
// four slow calls used to consume the whole budget and the invocation was
// killed BEFORE the first upsert, writing nothing even though thirty queries
// had already come back. fetchMarketTokens now holds itself to
// FETCH_BUDGET_MS (35s) so the upsert/prune phase always gets to run.
// Changing either number without the other reopens that hole.
export const maxDuration = 60;

async function handle(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  try {
    const result = await runMarketTokenSync();
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("[market-tokens/cron] sync failed:", (e as Error).message);
    return NextResponse.json({ error: "SYNC_FAILED" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
