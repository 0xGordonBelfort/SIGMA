// /api/market-tokens/cron/sync — pulls DexScreener into MarketToken.
//
// Auth: the house pattern — bearer SIGMA_INTERNAL_TOKEN or CRON_SECRET
// (Vercel Cron injects the latter automatically), or an admin session so
// the sweep can be run by hand while iterating.

import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { runMarketTokenSync } from "@/lib/marketTokens/sync";

export const dynamic = "force-dynamic";
// The sweep makes ~20 spaced upstream calls; the default 10s would cut it off.
export const maxDuration = 60;

function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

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
