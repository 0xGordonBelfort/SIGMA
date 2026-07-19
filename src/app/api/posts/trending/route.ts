// Trending posts — top posts in the last 7 days, ranked by engagement.
// Engagement = bookmark count (only signal we currently track in MVP).
// Ties broken by recency.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { blockedAuthorIdsFor } from "@/lib/posts";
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

  // Pull a candidate window then sort by engagement.
  // For real scale you'd materialize a `trending_score` column.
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
      _count: { select: { bookmarks: true } },
    },
    orderBy: [{ createdAt: "desc" }],
    take: 200, // candidate window
  });

  const ranked = posts
    .sort((a, b) => {
      const diff = b._count.bookmarks - a._count.bookmarks;
      if (diff !== 0) return diff;
      return b.createdAt.getTime() - a.createdAt.getTime();
    })
    .slice(cursor * limit, cursor * limit + limit);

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
