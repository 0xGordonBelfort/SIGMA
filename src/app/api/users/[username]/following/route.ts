// List users that a given user is following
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
  // profiles following more than one page of accounts keep loading.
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
    // DEMO_MODE-ONLY — mirrors the followers route. `demoPersonaProfile` is
    // null unless the flag is on AND the handle is in the demo cohort, so an
    // unknown handle still 404s and production is untouched.
    if (demoPersonaProfile(username)) {
      return NextResponse.json({
        users: demoFollowRows(username, "following"),
        nextCursor: null,
      });
    }
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  const follows = await prisma.follow.findMany({
    where: {
      followerId: target.id,
      ...(before ? { createdAt: { lt: before } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      following: {
        select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true },
      },
    },
  });

  let viewerFollowingIds = new Set<string>();
  if (me) {
    const ids = follows.map((f) => f.following.id);
    const myFollows = await prisma.follow.findMany({
      where: { followerId: me.id, followingId: { in: ids } },
      select: { followingId: true },
    });
    viewerFollowingIds = new Set(myFollows.map((m) => m.followingId));
  }

  const badgeMap = await getBadgesForUsers(follows.map((f) => f.following.id));

  const users = follows.map((f) => ({
    ...f.following,
    badges: badgeMap.get(f.following.id) ?? [],
    viewerFollows: viewerFollowingIds.has(f.following.id),
  }));

  // DEMO_MODE-ONLY: first page only, and only when the real query came back
  // genuinely empty. [] with the flag off. See the followers route.
  if (users.length === 0 && !before) {
    const demo = demoFollowRows(username, "following");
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
