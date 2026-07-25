// List followers of a user (paginated)
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  const me = await getCurrentUser();
  const url = new URL(req.url);
  const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 30));
  // Cursor pagination — `cursor` is the ISO createdAt of the last
  // follow row served (same convention as /api/posts/following), so
  // profiles with more than one page of followers can keep loading.
  const cursor = url.searchParams.get("cursor");
  const before = cursor ? new Date(cursor) : null;

  const target = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
  if (!target) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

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

  return NextResponse.json({
    users: follows.map((f) => ({
      ...f.follower,
      badges: badgeMap.get(f.follower.id) ?? [],
      viewerFollows: viewerFollowingIds.has(f.follower.id),
    })),
    nextCursor:
      follows.length === limit
        ? follows[follows.length - 1].createdAt.toISOString()
        : null,
  });
}
