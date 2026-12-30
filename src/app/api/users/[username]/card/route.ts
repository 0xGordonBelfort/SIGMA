// GET /api/users/[username]/card
//
// Who somebody is, for the drawer their picture opens on a phone (lib/profile/card.ts).
// Read-only.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { personCard } from "@/lib/profile/card";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

const LIMIT = { max: 120, windowMs: 60_000 };

export async function GET(_req: Request, { params }: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const gate = await rateLimit(`profile-card:${me.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const card = await personCard((await params).username, me.id);
    if (!card) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
    return NextResponse.json(card, { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/users/card]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
