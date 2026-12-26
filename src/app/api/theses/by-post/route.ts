// GET /api/theses/by-post?ids=<post id>,<post id>…
//
// The thesis, or the token, under each of these posts, with its author's
// position and what it trades at now, for the phone's timeline
// (lib/thesis/byPost.ts). A post with neither is absent from the answer.
//
// Read-only. A signed-out reader gets the public ones; the answer is the
// viewer's own (their blocks), so nobody caches it.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { BY_POST_MAX, thesesByPost } from "@/lib/thesis/byPost";
import type { PostThesesAnswer } from "@/lib/thesis/tokenTheses";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 90, windowMs: 60_000 };
const ID = /^[a-z0-9]{8,40}$/;

export async function GET(req: Request) {
  const ids = [...new Set((new URL(req.url).searchParams.get("ids") ?? "").split(","))];
  if (ids.length > BY_POST_MAX || !ids.every((id) => ID.test(id))) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  const user = await getCurrentUser().catch(() => null);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`theses-by-post:${user?.id ?? ip}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const posts = await thesesByPost(ids, user?.id ?? null, await getDemoMode());
    return NextResponse.json({ posts } satisfies PostThesesAnswer, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.warn("[/api/theses/by-post]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
