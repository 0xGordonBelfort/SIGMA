// GET /api/me/reach?range=24h|7d|30d|all
//
// Who the reader's own profile and theses get to, for the Reach page on their
// profile (lib/profile/reach.ts).
//
// ⚠️ OWNER-ONLY, and it takes no owner. Do not add a parameter that asks about
// anybody else. Read-only.

import { NextResponse } from "next/server";
import { REACH_RANGES } from "@/components/profile/phone/reachMath";
import { requireUser } from "@/lib/auth";
import { readReach } from "@/lib/profile/reach";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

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
  const gate = await rateLimit(`me-reach:${user.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  const asked = new URL(req.url).searchParams.get("range");
  const range = REACH_RANGES.find((r) => r === asked);
  if (!range) return NextResponse.json({ error: "INVALID_RANGE" }, { status: 400 });
  try {
    return NextResponse.json(await readReach(user, range), { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/me/reach]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
