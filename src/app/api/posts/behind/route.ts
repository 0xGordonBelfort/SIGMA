// GET /api/posts/behind?market=<id or slug>
//                      ?room=<id>
//
// The post behind something a phone shows by itself, as the feed shapes one: the post a market's
// thesis is in (components/feed/PhoneMarket), and the one a live room went to the timeline with,
// whose comments are the room's (liveroom/phone/useRoomPost, components/feed/PhoneRoomPost).
// `post` is null when there is none, when the market has closed, and when the reader may not open
// it.
//
// Read-only. The answer is the viewer's own (their hearts, their blocks), so nobody caches it.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { feedPostInclude, shapePosts, viewerMayOpenPost } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { postOfRoom } from "@/lib/streams/roomPost";
import { postOfMarket } from "@/lib/thesis/openMarkets";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const LIMIT = { max: 90, windowMs: 60_000 };
const REF = /^[\w-]{1,200}$/;

export async function GET(req: Request) {
  const asked = new URL(req.url).searchParams;
  const room = asked.get("room");
  const ref = room ?? asked.get("market") ?? "";
  if (!REF.test(ref)) return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  const user = await getCurrentUser().catch(() => null);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`post-behind:${user?.id ?? ip}`, LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  try {
    const viewer = user?.id ?? null;
    const id = await (room === null ? postOfMarket(ref) : postOfRoom(ref));
    const row = id ? await prisma.post.findUnique({ where: { id }, include: feedPostInclude(viewer) }) : null;
    const [post = null] = row && (await viewerMayOpenPost(row.authorId, viewer)) ? await shapePosts([row], user, await getDemoMode()) : [];
    return NextResponse.json({ post }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.warn(`[/api/posts/behind] ${ref}`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
