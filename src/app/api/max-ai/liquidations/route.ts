// GET /api/max-ai/liquidations?coin=BTC&exchange=binance&range=24h[&sample=1] — the
// liquidation card's outside sources, as JSON in Sigma's own reduced shape
// (LiquidationsResponse): the map payload plus, separately for the long/short
// totals and for the heat map, whose figure it is, when it was read and
// whether it is stale. The sources are chosen by configuration in
// liquidations/registry.ts and asked HERE, on the server, so an upstream's
// rate limit and CORS never depend on a visitor. Public, read-only market
// context. It must never read cookies, headers or any auth data, never return
// a source's own payload or message (CoinGlass's API terms forbid relaying
// it), never echo a parameter back, never send a number no source supplied,
// and never expose an API key: that stays inside the server module.
import { NextResponse } from "next/server";
import { MAX_AI_CHART_VIEW, MAX_AI_EMBED } from "@/features/max-ai/flags";
import { parseLiquidationsQuery } from "@/features/max-ai/liquidations/coinglass";
import { getLiquidationsResponse } from "@/features/max-ai/liquidations/registry";
import { routeAsksForSample } from "@/features/max-ai/liquidations/sampleMode";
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
  // The chain does not throw; a source that fails or has nothing arrives as
  // Sigma's estimate named with the plain reason and no number. It caches
  // upstream itself, so the response is not cached again.
  // `sample=1` (the Liquidations menu's Data switch on Sample): the heat map
  // is the sample (heatmapSample.ts, no CoinGlass call); totals and extras
  // stay the real sources'. Open to every visitor; no other value counts.
  const sample = routeAsksForSample(params);
  return NextResponse.json(await getLiquidationsResponse(parsed.query, { sample }), { headers: NO_STORE });
}
