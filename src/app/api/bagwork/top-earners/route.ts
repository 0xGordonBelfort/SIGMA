import { NextResponse } from "next/server";
import { getTopBountyEarners } from "@/lib/bagwork/leaderboard";
import { getDemoMode } from "@/lib/demoModeServer";

export const dynamic = "force-dynamic";

// GET /api/bagwork/top-earners?limit=8 — Top Earners sidebar data.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const limit = Math.min(25, Math.max(1, Number(url.searchParams.get("limit") ?? 8)));
  const earners = await getTopBountyEarners(await getDemoMode(), limit);
  return NextResponse.json({ ok: true, earners });
}
