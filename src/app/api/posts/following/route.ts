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
// Dedupe is cross-page stable: every post surfaces exactly once across
// the whole paginated stream, no matter where page boundaries fall. A
// post reposted by any followed user surfaces via that user's MOST-RECENT
// repost ("X reposted"); otherwise via the followed author's organic post.
// The choice is made from global truth (see topRepost below), not from
// the current page's rows, so a post shown via a repost on one page can
// never re-appear as an organic entry (or an older repost) on the next.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import {
  blockedAuthorIdsFor,
  feedPostInclude,
  shapePosts,
  visibleAuthorWhere,
  type RepostedBy,
  type ShapedFeedPost,
} from "@/lib/posts";
import { getDemoMode } from "@/lib/demoModeServer";

export async function GET(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  // Clamp before Prisma sees it: `?limit=abc` reaches `take` as NaN (a
  // client-triggerable 500) and a negative one is read by Prisma as "from the
  // end", silently serving the last page as if it were the first. Same idiom
  // as posts/route.ts, where this was fixed and then never propagated.
  const rawLimit = Number(url.searchParams.get("limit") ?? 20);
  const limit = Math.min(
    50,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 20)
  );
  // An unparseable cursor becomes an Invalid Date and throws inside the Prisma
  // filter. Reject it rather than dropping the filter and serving page one
  // dressed as page N — the INVALID_CURSOR rule from posts/route.ts.
  const before = cursor ? new Date(cursor) : null;
  if (before && Number.isNaN(before.getTime())) {
    return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
  }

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
          // A followed account reposting a PROTECTED account's post is the way
          // back around the isPrivate gate: the repost passes the followingIds
          // filter and, without this, the original rides in on it. The For You
          // feed closes exactly this (see the identical note in
          // feed/scoring.ts); this feed is the one that never got it.
          //
          // followingIds is passed through, so a private account the viewer
          // ALREADY follows stays visible — flipping the toggle is
          // non-destructive and historical follow rows keep their access.
          ...visibleAuthorWhere(me.id, followingIds),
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

  // Global truth for cross-page-stable dedupe: for every post reachable
  // this window, the single most-recent repost BY A FOLLOWED USER, looked
  // up across ALL time (not just this page's window). That fixed choice is
  // what keeps a post's feed position the same no matter which page it
  // falls on.
  const candidateIds = [
    ...new Set([...posts.map((p) => p.id), ...reposts.map((r) => r.post.id)]),
  ];
  const followRepostRows = candidateIds.length
    ? await prisma.repost.findMany({
        where: { userId: { in: followingIds }, postId: { in: candidateIds } },
        orderBy: { createdAt: "desc" },
        select: {
          postId: true,
          createdAt: true,
          user: { select: { id: true, username: true, displayName: true } },
        },
      })
    : [];
  const topRepost = new Map<string, { ts: Date; user: RepostedBy }>();
  for (const r of followRepostRows) {
    if (!topRepost.has(r.postId)) {
      topRepost.set(r.postId, { ts: r.createdAt, user: r.user });
    }
  }

  type Entry = { ts: Date; post: any; repostedBy: RepostedBy | null };
  const entries: Entry[] = [];
  // Organic entries only for posts no followed user has reposted — the
  // rest surface via their repost entry below.
  for (const p of posts) {
    if (topRepost.has(p.id)) continue;
    entries.push({ ts: p.createdAt, post: p, repostedBy: null });
  }
  // Repost entries: each reposted post once, and only from its canonical
  // (newest-followed) repost — older duplicate reposts are skipped, since
  // their canonical entry sorts onto an earlier page.
  const emittedRepost = new Set<string>();
  for (const r of reposts) {
    const top = topRepost.get(r.post.id);
    if (!top) continue;
    if (r.createdAt.getTime() !== top.ts.getTime()) continue;
    if (emittedRepost.has(r.post.id)) continue;
    emittedRepost.add(r.post.id);
    entries.push({ ts: r.createdAt, post: r.post, repostedBy: r.user });
  }
  entries.sort((a, b) => b.ts.getTime() - a.ts.getTime());
  const pageEntries = entries.slice(0, limit);

  const shaped = await shapePosts(
    pageEntries.map((e) => e.post),
    me,
    // The viewer's switch: only the fixture Q-card fallback reads it.
    await getDemoMode()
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
    entries.length > limit;
  // Cursor must advance even when this page emitted NOTHING. A window can
  // be entirely suppressed (every candidate's canonical repost already
  // shipped on an earlier page), which would leave pageEntries empty; if
  // we returned a null cursor there, the client would treat the feed as
  // finished and strand all older followed content below this window. So
  // fall back to the oldest row we examined to keep paging past it.
  const examinedTimes = [
    ...posts.map((p) => p.createdAt.getTime()),
    ...reposts.map((r) => r.createdAt.getTime()),
  ];
  const oldestExamined = examinedTimes.length
    ? new Date(Math.min(...examinedTimes))
    : null;
  const nextCursor = !hasMore
    ? null
    : pageEntries.length > 0
      ? pageEntries[pageEntries.length - 1].ts.toISOString()
      : oldestExamined
        ? oldestExamined.toISOString()
        : null;
  return NextResponse.json({ posts: out, nextCursor });
}
