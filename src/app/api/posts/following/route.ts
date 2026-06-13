// /api/posts/following — the Following tab: a strictly chronological
// stream of (a) top-level posts authored by accounts the viewer
// follows and (b) reposts BY followed accounts surfacing the ORIGINAL
// post with attribution, merged by the repost's createdAt.
//
// Cursor pagination matches the home-feed pattern: `cursor` is the ISO
// feed-timestamp of the last item served (post createdAt, or repost
// createdAt for repost entries). Replies are excluded; block filtering
// follows the house pattern (authors on either side of a block are
// hidden — relevant for the original authors behind reposts).
//
// Dedupe: the same post never appears twice in a page (a followed
// author's own post + a follow's repost of it, or two follows
// reposting the same post) — first by timestamp wins.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import {
  blockedAuthorIdsFor,
  feedPostInclude,
  shapePosts,
  type RepostedBy,
  type ShapedFeedPost,
} from "@/lib/posts";

export async function GET(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 20));
  const before = cursor ? new Date(cursor) : null;

  const [followRows, blockedIds] = await Promise.all([
    prisma.follow.findMany({
      where: { followerId: me.id },
      select: { followingId: true },
    }),
    blockedAuthorIdsFor(me.id),
  ]);
  // Blocks sever follows transactionally, but filter defensively so a
  // racing block can't leak rows into the feed.
  const blockedSet = new Set(blockedIds);
  const followingIds = followRows
    .map((f) => f.followingId)
    .filter((id) => !blockedSet.has(id));
  if (!followingIds.length) {
    return NextResponse.json({ posts: [], nextCursor: null });
  }

  const include = feedPostInclude(me.id);
  const [posts, reposts] = await Promise.all([
    prisma.post.findMany({
      where: {
        parentPostId: null,
        authorId: { in: followingIds },
        ...(before ? { createdAt: { lt: before } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      include,
    }),
    prisma.repost.findMany({
      where: {
        userId: { in: followingIds },
        ...(before ? { createdAt: { lt: before } } : {}),
        post: {
          parentPostId: null,
          ...(blockedIds.length
            ? { authorId: { notIn: blockedIds } }
            : {}),
        },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        user: { select: { id: true, username: true, displayName: true } },
        post: { include },
      },
    }),
  ]);

  type Entry = { ts: Date; post: any; repostedBy: RepostedBy | null };
  const merged: Entry[] = [
    ...posts.map((p) => ({ ts: p.createdAt, post: p, repostedBy: null })),
    ...reposts.map((r) => ({ ts: r.createdAt, post: r.post, repostedBy: r.user })),
  ].sort((a, b) => b.ts.getTime() - a.ts.getTime());

  const seen = new Set<string>();
  const deduped: Entry[] = [];
  for (const e of merged) {
    if (seen.has(e.post.id)) continue;
    seen.add(e.post.id);
    deduped.push(e);
  }
  const pageEntries = deduped.slice(0, limit);

  const shaped = await shapePosts(
    pageEntries.map((e) => e.post),
    me
  );
  const shapedById = new Map(shaped.map((p) => [p.id, p]));
  const out: ShapedFeedPost[] = [];
  for (const e of pageEntries) {
    const s = shapedById.get(e.post.id);
    if (s) out.push({ ...s, repostedBy: e.repostedBy });
  }

  // More pages exist when either source query hit its window (rows
  // remain past the boundary) or dedupe/merge left entries beyond this
  // page's cut — the next request re-fetches them via the cursor.
  const hasMore =
    posts.length === limit ||
    reposts.length === limit ||
    deduped.length > limit;
  const nextCursor =
    hasMore && pageEntries.length > 0
      ? pageEntries[pageEntries.length - 1].ts.toISOString()
      : null;
  return NextResponse.json({ posts: out, nextCursor });
}
