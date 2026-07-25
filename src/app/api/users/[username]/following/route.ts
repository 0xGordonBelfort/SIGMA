// List users that a given user is following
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
  // profiles following more than one page of accounts keep loading.
  const cursor = url.searchParams.get("cursor");
  const before = cursor ? new Date(cursor) : null;

  const target = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
  if (!target) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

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

  return NextResponse.json({
    users: follows.map((f) => ({
      ...f.following,
      badges: badgeMap.get(f.following.id) ?? [],
      viewerFollows: viewerFollowingIds.has(f.following.id),
    })),
    nextCursor:
      follows.length === limit
        ? follows[follows.length - 1].createdAt.toISOString()
        : null,
  });
}
