// GET /api/me/worth
//
// What the reader's own account was worth over the last day, week and month and since
// its first money: the line under the balance on their profile (lib/profile/worth.ts).
//
// ⚠️ OWNER-ONLY, and it takes no owner and no address. Do not add a parameter that asks
// about anybody else. Read-only.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readWorth } from "@/lib/profile/worth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 30, windowMs: 60_000 };

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = await rateLimit(`me-worth:${user.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    return NextResponse.json(await readWorth(user), { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/me/worth]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
