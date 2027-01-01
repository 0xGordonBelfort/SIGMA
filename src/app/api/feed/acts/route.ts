// GET /api/feed/acts?tab=foryou|following&before=<where the last page ended>
//
// What people did with their money, for the phone's Home to draw between the posts: a page of
// trades, newest first (lib/feed/acts.ts says whose, and what of them).
//
// ⚠️ EACH READER'S OWN. Following goes by whom they follow, and both by whom they blocked and
// who blocked them: never kept for the next one who asks.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { followingActs, forYouActs } from "@/lib/feed/acts";
import { readMark } from "@/lib/feed/actsMath";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 90, windowMs: 60_000 };

export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const gate = await rateLimit(`feed-acts:${me.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  const { searchParams } = new URL(req.url);
  const tab = searchParams.get("tab");
  if (tab !== "foryou" && tab !== "following") return NextResponse.json({ error: "INVALID_TAB" }, { status: 400 });
  const before = readMark(searchParams.get("before"));
  if (before === undefined) return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
  try {
    const page = await (tab === "following" ? followingActs : forYouActs)(me.id, before);
    return NextResponse.json(page, { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/feed/acts]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
