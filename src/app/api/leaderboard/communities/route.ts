// GET /api/leaderboard/communities: the communities of coins, the largest first, for the phone's
// leaderboard. The same directory the Creators tab lists (lib/communities/discovery), with the
// reader's own Demo switch, and nothing in it that the tab does not show to everybody.

import { NextResponse } from "next/server";
import { getRankedCommunities } from "@/lib/communities/discovery";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const MOST = 50;

export async function GET(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`leaderboard:communities:ip:${ip}`, { max: 120, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    return NextResponse.json({ rows: await getRankedCommunities(await getDemoMode(), MOST) });
  } catch (err) {
    console.error("[leaderboard/communities] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
