// GET /api/rewards?offset=<minutes behind UTC>
//
// What the signed-in person has earned: by day, by what earned it, what waits
// to be claimed, and what has been (lib/rewards/read.ts). For the phone's
// Rewards page.
//
// ⚠️ OWNER-ONLY, and it takes no owner: it answers about the caller and there
// is no parameter that asks about anybody else. Do not add one.
//
// Read-only. `offset` is Date.getTimezoneOffset(): it decides where the
// reader's day begins, and nothing else.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { getCreatorRevenueDemo } from "@/lib/dashboard/demo";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { readRewards } from "@/lib/rewards/read";
import { sampleRewards } from "@/lib/rewards/sample";
import type { RewardsAnswer } from "@/lib/rewards/types";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 60, windowMs: 60_000 };

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const offset = Number(new URL(req.url).searchParams.get("offset") ?? 0);
  // UTC-12 to UTC+14 is every clock there is.
  if (!Number.isInteger(offset) || offset < -840 || offset > 720) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  const gate = await rateLimit(`rewards:${user.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const real = await readRewards(user, offset);
    // The sample stands in for an account with nothing on record, and only
    // while the viewer's Demo switch is on.
    const revenue = real.rows.length === 0 && real.claims.length === 0 ? getCreatorRevenueDemo(await getDemoMode()) : null;
    const answer: RewardsAnswer = revenue ? sampleRewards(real, revenue) : real;
    return NextResponse.json(answer, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.warn("[/api/rewards]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
