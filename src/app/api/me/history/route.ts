// GET /api/me/history
//
// The reader's own cash in and out, for the History drawer on their profile
// (lib/profile/cashMoves.ts).
//
// ⚠️ OWNER-ONLY, and it takes no owner. Do not add a parameter that asks about
// anybody else. Read-only.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { cashMoves } from "@/lib/profile/cashMoves";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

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
  const gate = await rateLimit(`me-history:${user.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    return NextResponse.json({ moves: await cashMoves(user.id) }, { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/me/history]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
