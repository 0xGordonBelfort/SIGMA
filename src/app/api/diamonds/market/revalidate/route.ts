// POST /api/diamonds/market/revalidate — drop the cached on-chain market VM after a
// wallet-signed list / cancel / buy, so the grid stops advertising a cancelled or
// sold listing (and shows a new one) without waiting out the 30s cache.
//
// The write itself happened on chain, client-signed; this route only invalidates
// the read cache (`MARKET_CACHE_TAG` in lib/diamonds/onchain/market.ts). Signed-in
// and rate-limited so it can't be used to force a chain re-scan per request.
import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { MARKET_CACHE_TAG } from "@/lib/diamonds/onchain/market";

export async function POST() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = await rateLimit(`diamonds:market:revalidate:${me.id}`, {
    max: 10,
    windowMs: 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  revalidateTag(MARKET_CACHE_TAG);
  return NextResponse.json({ ok: true });
}
