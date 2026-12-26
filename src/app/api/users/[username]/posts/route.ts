// GET /api/users/[username]/posts?before=<ISO>&only=theses
//
// What somebody posted, a page at a time, for their profile on a phone
// (lib/profile/timeline.ts). `before` is the last answer's `next`.
//
// ⚠️ Gated as the profile page itself is: a protected account's posts are for the
// people who follow it, and a block closes them both ways. viewerMayOpenPost
// answers no when it cannot be sure.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { viewerMayOpenPost } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { readPosts } from "@/lib/profile/timeline";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 120, windowMs: 60_000 };

export async function GET(req: Request, { params }: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const gate = await rateLimit(`profile-posts:${me.id}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  const asked = new URL(req.url).searchParams;
  const cursor = asked.get("before");
  const before = cursor ? new Date(cursor) : null;
  // Never page one dressed as page two.
  if (before && Number.isNaN(before.getTime())) return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
  try {
    const user = await prisma.user.findUnique({ where: { username: (await params).username.toLowerCase() }, select: { id: true, username: true, displayName: true } });
    if (!user) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
    if (!(await viewerMayOpenPost(user.id, me.id))) return NextResponse.json({ error: "NOT_VISIBLE" }, { status: 403 });
    const page = await readPosts({ user, me, demo: await getDemoMode(), before, thesesOnly: asked.get("only") === "theses" });
    return NextResponse.json(page, { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    console.warn("[/api/users/posts]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
