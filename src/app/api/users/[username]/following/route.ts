// List users that a given user is following
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
// Demo-switch-only fixtures. Both helpers return null/[] with the viewer's
// switch off, so every branch below collapses to the real rows (or the real
// 404). See src/lib/profile-demo.ts.
import { demoFollowRows, demoPersonaProfile } from "@/lib/profile-demo";
import { getDemoMode } from "@/lib/demoModeServer";
import { matchQuery } from "@/lib/profile/followSearch";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  const [me, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);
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
  // Search within the list (beta item 3: the profile header's follow
  // modals carry a search box). Matches handle or display name, case-
  // insensitive; trimmed and capped so a pasted essay cannot become a
  // Prisma filter. Paginates like the unfiltered list.
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
  const nameFilter = q
    ? {
        OR: [
          { username: { contains: q, mode: "insensitive" as const } },
          { displayName: { contains: q, mode: "insensitive" as const } },
        ],
      }
    : {};

  const target = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
  if (!target) {
    // Demo switch only — mirrors the followers route. `demoPersonaProfile` is
    // null unless the viewer's switch is on AND the handle is in the demo
    // cohort, so with it off a persona 404s like any unknown handle.
    if (demoPersonaProfile(username, demo)) {
      return NextResponse.json({
        users: matchQuery(demoFollowRows(username, "following", demo), q),
        nextCursor: null,
      });
    }
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  const follows = await prisma.follow.findMany({
    where: {
      followerId: target.id,
      ...(before ? { createdAt: { lt: before } } : {}),
      ...(q ? { following: nameFilter } : {}),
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

  // Demo switch only: first page only, and only when the real query came
  // back genuinely empty. Skipped with the viewer's switch off. See the
  // followers route.
  if (demo && users.length === 0 && !before) {
    const fixtureRows = matchQuery(demoFollowRows(username, "following", demo), q);
    if (fixtureRows.length > 0) {
      return NextResponse.json({ users: fixtureRows, nextCursor: null });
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
