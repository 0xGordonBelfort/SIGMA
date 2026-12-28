// GET /api/posts/behind?market=<id or slug>
//
// The post behind something the phone's timeline suggests by itself, as the feed shapes one:
// the post the market's thesis is in (components/feed/PhoneMarket). `post` is null when there is
// none, when the market has closed, and when the reader may not open it.
//
// Read-only. The answer is the viewer's own (their hearts, their blocks), so nobody caches it.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { feedPostInclude, shapePosts, viewerMayOpenPost } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { postOfMarket } from "@/lib/thesis/openMarkets";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 90, windowMs: 60_000 };
const REF = /^[\w-]{1,200}$/;

export async function GET(req: Request) {
  const ref = new URL(req.url).searchParams.get("market") ?? "";
  if (!REF.test(ref)) return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  const user = await getCurrentUser().catch(() => null);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`post-behind:${user?.id ?? ip}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const viewer = user?.id ?? null;
    const id = await postOfMarket(ref);
    const row = id ? await prisma.post.findUnique({ where: { id }, include: feedPostInclude(viewer) }) : null;
    const [post = null] = row && (await viewerMayOpenPost(row.authorId, viewer)) ? await shapePosts([row], user, await getDemoMode()) : [];
    return NextResponse.json({ post }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.warn(`[/api/posts/behind] ${ref}`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
