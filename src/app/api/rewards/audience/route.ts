// GET /api/rewards/audience
//
// The signed-in creator's own subscribers, for page four of the phone's
// dashboard (lib/rewards/audience.ts).
//
// ⚠️ OWNER-ONLY, and it takes no owner. Do not add a parameter that asks about
// anybody else. Read-only.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { getCreatorRevenueDemo } from "@/lib/dashboard/demo";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { readAudience, sampleAudience, sampleTeam } from "@/lib/rewards/audience";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 60, windowMs: 60_000 };

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = await rateLimit(`rewards-audience:${user.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const real = await readAudience(user.id);
    const demo = getCreatorRevenueDemo(await getDemoMode());
    const answer = demo && real.count === 0 ? sampleAudience(real, demo.subscribers, new Date()) : real;
    return NextResponse.json(demo ? { ...answer, sampleTeam: sampleTeam(demo.subscribers) } : answer, { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/rewards/audience]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
