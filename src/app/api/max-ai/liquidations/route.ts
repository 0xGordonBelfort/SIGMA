// GET /api/max-ai/liquidations?coin=BTC&exchange=binance&range=24h — the
// liquidation card's outside source, as JSON in Sigma's own reduced shape
// (LiquidationsReply). Public, read-only market context. It must never read
// cookies, headers or any auth data, never return CoinGlass's own payload or
// message (their API terms forbid relaying it), never echo a parameter back,
// and never expose the API key: that stays inside the server module.
import { NextResponse } from "next/server";
import { MAX_AI_CHART_VIEW, MAX_AI_EMBED } from "@/features/max-ai/flags";
import { getLiquidations, parseLiquidationsQuery } from "@/features/max-ai/liquidations/coinglass";
import { SIGMA_PERPS } from "@/features/perps/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Same gate as /api/max-ai/macro: reachable only where a Max AI surface is —
// in development, or when one of the surface flags is on. With every flag off
// the route does not exist.
const ENABLED =
  process.env.NODE_ENV === "development" || MAX_AI_CHART_VIEW || MAX_AI_EMBED || SIGMA_PERPS;

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // Only the query string is read.
  const params = new URL(request.url).searchParams;
  const parsed = parseLiquidationsQuery({
    coin: params.get("coin"),
    exchange: params.get("exchange"),
    range: params.get("range"),
  });
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400, headers: NO_STORE });
  // getLiquidations does not throw; a failed source arrives as heat: null
  // plus the plain reason. It caches upstream itself, so the response is not
  // cached again.
  return NextResponse.json(await getLiquidations(parsed.query), { headers: NO_STORE });
}
