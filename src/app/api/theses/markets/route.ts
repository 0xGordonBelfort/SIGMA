// GET /api/theses/markets?list=trending|newest|volume|following|ending|saved
// GET /api/theses/markets?market=<id or slug>
//
// The open thesis markets on every token, for the phone homepage's Thesis tab,
// or the one a shared link names. lib/thesis/openMarkets.ts has which they are
// and in what order.
//
// Read-only. A signed-out reader gets the public ones and has none saved; the
// answer is the viewer's own (their blocks, their stars), so nobody caches it.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { MARKET_LISTS, type MarketList } from "@/lib/thesis/market";
import { openThesisMarket, openThesisMarkets } from "@/lib/thesis/openMarkets";
import type { TokenThesesAnswer } from "@/lib/thesis/tokenTheses";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 90, windowMs: 60_000 };
const REF = /^[\w-]{1,200}$/;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const one = q.get("market");
  const list = (q.get("list") ?? "trending") as MarketList;
  if (one !== null ? !REF.test(one) : !MARKET_LISTS.includes(list)) return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  const user = await getCurrentUser().catch(() => null);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`thesis-market-list:${user?.id ?? ip}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const viewer = user?.id ?? null;
    const demo = await getDemoMode();
    const theses = one !== null ? await openThesisMarket(one, viewer, demo) : await openThesisMarkets(list, viewer, demo);
    return NextResponse.json({ theses } satisfies TokenThesesAnswer, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.warn(`[/api/theses/markets] ${one ?? list}`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
