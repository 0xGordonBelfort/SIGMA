// List followers of a user (paginated)
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
// DEMO_MODE-ONLY fixtures. Both helpers return null/[] with the flag off, so
// every branch below collapses to today's behaviour. See src/lib/profile-demo.ts.
import { demoFollowRows, demoPersonaProfile } from "@/lib/profile-demo";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  const me = await getCurrentUser();
  const url = new URL(req.url);
  // Clamp before Prisma sees it: `?limit=abc` reaches `take` as NaN (a
  // client-triggerable 500) and a negative one is read by Prisma as "from the
  // end", silently serving the last page as if it were the first. Same idiom
  // as posts/route.ts, where this was fixed and then never propagated.
  const rawLimit = Number(url.searchParams.get("limit") ?? 30);
  const limit = Math.min(
    50,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 30)
  );
  // Cursor pagination — `cursor` is the ISO createdAt of the last
  // follow row served (same convention as /api/posts/following), so
  // profiles with more than one page of followers can keep loading.
  const cursor = url.searchParams.get("cursor");
  // An unparseable cursor becomes an Invalid Date and throws inside the Prisma
  // filter. Reject it rather than dropping the filter and serving page one
  // dressed as page N — the INVALID_CURSOR rule from posts/route.ts.
  const before = cursor ? new Date(cursor) : null;
  if (before && Number.isNaN(before.getTime())) {
    return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
  }

  const target = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
  if (!target) {
    // DEMO_MODE-ONLY: the demo cohort has no User rows, but /profile/<one of
    // them> now renders (see the persona branch in profile/[username]/page.tsx)
    // and its Followers tile links here. `demoPersonaProfile` is null unless
    // the flag is on AND the handle is in the cohort, so a genuinely unknown
    // handle still 404s and production is untouched.
    if (demoPersonaProfile(username)) {
      return NextResponse.json({
        users: demoFollowRows(username, "followers"),
        nextCursor: null,
      });
    }
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  const follows = await prisma.follow.findMany({
    where: {
      followingId: target.id,
      ...(before ? { createdAt: { lt: before } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      follower: {
        select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true },
      },
    },
  });

  // Mark which of these the current viewer is also following
  let viewerFollowingIds = new Set<string>();
  if (me) {
    const ids = follows.map((f) => f.follower.id);
    const myFollows = await prisma.follow.findMany({
      where: { followerId: me.id, followingId: { in: ids } },
      select: { followingId: true },
    });
    viewerFollowingIds = new Set(myFollows.map((m) => m.followingId));
  }

  const badgeMap = await getBadgesForUsers(follows.map((f) => f.follower.id));

  const users = follows.map((f) => ({
    ...f.follower,
    badges: badgeMap.get(f.follower.id) ?? [],
    viewerFollows: viewerFollowingIds.has(f.follower.id),
  }));

  // DEMO_MODE-ONLY: a REAL account with zero followers on a frozen database
  // renders "No followers yet." under a header that says 18.4K. Fill the
  // FIRST page only (no cursor, so pagination can't compound it) and only
  // when the real query came back genuinely empty — one real follower
  // suppresses the whole thing, and with the flag off `demoFollowRows`
  // returns [] so this is a no-op.
  if (users.length === 0 && !before) {
    const demo = demoFollowRows(username, "followers");
    if (demo.length > 0) {
      return NextResponse.json({ users: demo, nextCursor: null });
    }
  }

  return NextResponse.json({
    users,
    nextCursor:
      follows.length === limit
        ? follows[follows.length - 1].createdAt.toISOString()
        : null,
  });
}
