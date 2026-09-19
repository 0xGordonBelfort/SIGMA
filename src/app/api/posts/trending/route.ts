// Trending posts — top posts in the last 7 days, ranked by engagement.
// Engagement is the platform's shared feed score (likes + 2·reposts +
// 1.5·replies + bookmarks, decayed by age) so trending agrees with the
// For You ranking instead of counting bookmarks alone.
// Ties broken by recency.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { blockedAuthorIdsFor, visibleAuthorWhere } from "@/lib/posts";
import { computeFeedScore } from "@/lib/feed/scoring";
import { resolvePostGates } from "@/lib/creatorSubs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  // ── BOTH PAGE MATH INPUTS ARE CLAMPED: THEY MULTIPLY ──
  // These two feed `.slice(cursor * limit, cursor * limit + limit)` further
  // down, so a bad value is not just a bad bound — it is a bad PRODUCT.
  // Measured against the 200-row candidate window this route selects:
  //   ?limit=-1      Math.min(50, -1) is -1, so slice(0, -1) means "all but
  //                  the last" -> 199 posts, roughly 4x the 50 cap, on the
  //                  heaviest payload we serve (full post + author + counts
  //                  + media, not scalar columns).
  //   ?limit=abc     NaN -> slice(NaN, NaN) -> [], a silently empty trending
  //                  feed returned as HTTP 200.
  //   ?cursor=-1     slice(-20, 0) -> [], likewise empty.
  //   ?cursor=abc    NaN -> [] again.
  //
  // The DB read above is take: 200 and fixed, so this was never an unbounded
  // query — the ceiling is the candidate window, not the table. The defect is
  // that the advertised 50 cap is not the real one.
  //
  // Ordering is safe for slice: the array is sorted by score DESC with a
  // createdAt DESC tie-break immediately before it, so slice(0, n) really is
  // the top n rather than the oldest n.
  //
  // Cap stays 50 — both callers (FeedPanel limit=20, TrendingModule limit=8)
  // sit under it, so no caller changes behaviour. cursor floors at 0 so a
  // malformed page index serves page 1 instead of an empty feed; nextCursor
  // below multiplies these too, and needs finite values to be meaningful.
  const rawCursor = Number(url.searchParams.get("cursor") ?? 0); // page index
  const rawLimit = Number(url.searchParams.get("limit") ?? 20);
  const cursor = Math.max(
    0,
    Number.isFinite(rawCursor) ? Math.trunc(rawCursor) : 0
  );
  const limit = Math.min(
    50,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 20)
  );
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
      // Protected accounts — same rule as the by-id surfaces
      // (viewerMaySeePostsOf). Trending is a PUBLIC ranking served to
      // signed-out callers, so it takes the strict reading: a protected
      // account's post never appears here, not even for its own followers,
      // who still see it on the profile and in For You. No follow list is
      // consulted, so this costs no extra query.
      ...visibleAuthorWhere(me?.id ?? null),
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
