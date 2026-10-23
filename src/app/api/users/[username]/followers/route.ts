// List followers of a user (paginated)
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
  // profiles with more than one page of followers can keep loading.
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
    // Demo switch only: the demo cohort has no User rows, but /profile/<one
    // of them> renders with the switch on (see the persona branch in
    // profile/[username]/page.tsx) and its Followers tile links here.
    // `demoPersonaProfile` is null unless the viewer's switch is on AND the
    // handle is in the cohort, so with it off a persona 404s like any
    // unknown handle.
    if (demoPersonaProfile(username, demo)) {
      return NextResponse.json({
        users: matchQuery(demoFollowRows(username, "followers", demo), q),
        nextCursor: null,
      });
    }
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  const follows = await prisma.follow.findMany({
    where: {
      followingId: target.id,
      ...(before ? { createdAt: { lt: before } } : {}),
      ...(q ? { follower: nameFilter } : {}),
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

  // Demo switch only: a REAL account with zero followers on a frozen
  // database renders "No followers yet." under a header that says 18.4K.
  // Fill the FIRST page only (no cursor, so pagination can't compound it) and
  // only when the real query came back genuinely empty — one real follower
  // suppresses the whole thing. With the viewer's switch off this is skipped
  // and the real (empty) list goes out: the profile list and NewMessageModal
  // both read it, and a persona row there is a dead end.
  if (demo && users.length === 0 && !before) {
    const fixtureRows = matchQuery(demoFollowRows(username, "followers", demo), q);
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
