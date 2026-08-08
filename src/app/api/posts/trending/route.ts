// Trending posts — top posts in the last 7 days, ranked by engagement.
// Engagement is the platform's shared feed score (likes + 2·reposts +
// 1.5·replies + bookmarks, decayed by age) so trending agrees with the
// For You ranking instead of counting bookmarks alone.
// Ties broken by recency.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { blockedAuthorIdsFor } from "@/lib/posts";
import { computeFeedScore } from "@/lib/feed/scoring";
import { resolvePostGates } from "@/lib/creatorSubs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const cursor = Number(url.searchParams.get("cursor") ?? 0); // page index
  const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 20));
  const me = await getCurrentUser();

  const since = new Date();
  since.setDate(since.getDate() - 7);

  // Block filter — hide posts authored by anyone the viewer blocked OR
  // who blocked the viewer. Shared helper so block semantics stay in sync
  // across every feed path. Anonymous viewers skip it.
  const blockedAuthorIds = me ? await blockedAuthorIdsFor(me.id) : [];

  // Candidate window ordered by the MATERIALIZED feedScore (indexed) — a
  // heavily-engaged post now makes the window even when it isn't among the
  // newest 200, which the old createdAt-only window excluded outright. The
  // column is refreshed by /api/feed/cron/score, so it only SELECTS
  // candidates; the ranking below is recomputed from live counts and stays
  // correct (identical to the old newest-first window) if the cron is behind.
  const posts = await prisma.post.findMany({
    where: {
      parentPostId: null,
      createdAt: { gte: since },
      ...(blockedAuthorIds.length
        ? { authorId: { notIn: blockedAuthorIds } }
        : {}),
    },
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
      bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
      _count: {
        select: { likes: true, reposts: true, replies: true, bookmarks: true },
      },
    },
    orderBy: [{ feedScore: "desc" }, { createdAt: "desc" }],
    take: 200, // candidate window
  });

  // One `now` for the whole page so the age decay can't shift mid-sort.
  // No promoted boost here (unlike For You): trending stays organic.
  const now = Date.now();
  const ranked = posts
    .map((p) => ({
      post: p,
      score: computeFeedScore({
        likes: p._count.likes,
        reposts: p._count.reposts,
        replies: p._count.replies,
        bookmarks: p._count.bookmarks,
        createdAt: p.createdAt,
        now,
      }),
    }))
    .sort((a, b) => {
      const diff = b.score - a.score;
      if (diff !== 0) return diff;
      return b.post.createdAt.getTime() - a.post.createdAt.getTime();
    })
    .slice(cursor * limit, cursor * limit + limit)
    .map((entry) => entry.post);

  // Subscriber-only redaction — this route serializes body/media
  // OUTSIDE shapePosts, so it applies the same fetch-layer gate
  // itself (locked → body null, media urls stripped).
  const { gatedIds, locked } = await resolvePostGates({
    viewerId: me?.id ?? null,
    posts: ranked.map((p) => ({ id: p.id, authorId: p.authorId })),
  });

  const shaped = ranked.map((p) => {
    const gate = locked.get(p.id);
    return {
      id: p.id,
      body: gate ? null : p.body,
      type: p.type,
      createdAt: p.createdAt.toISOString(),
      bookmarked: me ? p.bookmarks.length > 0 : false,
      author: p.author,
      audience: gatedIds.has(p.id) ? "SUBSCRIBERS" : "PUBLIC",
      gated: !!gate,
      gate: gate
        ? {
            priceUsd:
              gate.priceUsdCents != null ? gate.priceUsdCents / 100 : null,
          }
        : null,
      media: p.media.map((m) =>
        gate
          ? {
              id: m.id,
              url: "",
              thumbnailUrl: null,
              kind: m.kind,
              width: m.width,
              height: m.height,
              placeholder: true,
            }
          : {
              id: m.id,
              url: m.url,
              thumbnailUrl: m.thumbnailUrl,
              kind: m.kind,
              width: m.width,
              height: m.height,
            }
      ),
    };
  });

  // Use a numeric "page index" as the cursor for the trending feed
  return NextResponse.json({
    posts: shaped,
    nextCursor:
      shaped.length === limit && (cursor + 1) * limit < posts.length
        ? cursor + 1
        : null,
  });
}
