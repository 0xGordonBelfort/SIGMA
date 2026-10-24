// GET /api/thesis-markets?limit= — every OPEN thesis market, across tokens
// (founder correction 2026-10-23: "appear under a thesis markets tab in live
// rooms and on the DEX"), in the prediction card's own shape with `thesis`
// set ("reuse that same card and flow — rebrand, don't rebuild"). Biggest
// pool first. Public read. The per-token list is
// GET /api/launchpad/[mint]/thesis-markets.
import { NextResponse } from "next/server";
import { getDemoMode } from "@/lib/demoModeServer";
import { getThesisMarketCards } from "@/lib/predictions/getOpenMarkets";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const raw = Number(new URL(req.url).searchParams.get("limit"));
  const limit = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : undefined;
  const demo = await getDemoMode();
  const markets = await getThesisMarketCards({ demo, limit });
  return NextResponse.json({ markets });
}
