// GET /api/thesis-markets?limit= — every OPEN thesis market, across tokens
// (founder correction 2026-10-23: "appear under a thesis markets tab in live
// rooms and on the DEX"). Biggest pool first. Public read; the viewer's own
// stakes ride along when signed in. The per-token list is
// GET /api/launchpad/[mint]/thesis-markets.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { listThesisMarkets } from "@/lib/thesisMarkets/list";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let viewerId: string | null = null;
  try {
    viewerId = (await requireUser()).id;
  } catch {
    viewerId = null;
  }
  const raw = Number(new URL(req.url).searchParams.get("limit"));
  const limit = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : undefined;
  try {
    const markets = await listThesisMarkets({ viewerId, limit });
    return NextResponse.json({ markets });
  } catch (err) {
    console.error("[thesis-markets] list failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ markets: [], error: "READ_FAILED" }, { status: 500 });
  }
}
