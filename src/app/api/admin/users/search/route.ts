// Admin user search. Returns up to 25 matches with the stats the
// management table renders. Search is case-insensitive across username,
// displayName, and email.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();

  // No query → return the most recent 25 accounts so the table isn't empty.
  const where = q
    ? {
        OR: [
          { username: { contains: q, mode: "insensitive" as const } },
          { displayName: { contains: q, mode: "insensitive" as const } },
          { email: { contains: q, mode: "insensitive" as const } },
        ],
      }
    : {};

  const users = await prisma.user.findMany({
    where,
    take: 25,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      email: true,
      createdAt: true,
      frozenAt: true,
      isAdmin: true,
      _count: {
        select: {
          posts: true,
          ownedStreams: true,
          followers: true,
          following: true,
        },
      },
      subscriptions: {
        where: { status: "ACTIVE" },
        select: { id: true, status: true, currentPeriodEnd: true },
        take: 1,
      },
    },
  });

  // Last-active proxy = greatest of latest post / latest chat msg / latest
  // direct message. One round-trip via groupBy each.
  const ids = users.map((u) => u.id);
  const [posts, chats, dms] = await Promise.all([
    prisma.post.groupBy({
      by: ["authorId"],
      where: { authorId: { in: ids } },
      _max: { createdAt: true },
    }),
    prisma.chatMessage.groupBy({
      by: ["userId"],
      where: { userId: { in: ids } },
      _max: { createdAt: true },
    }),
    prisma.directMessage.groupBy({
      by: ["senderId"],
      where: { senderId: { in: ids } },
      _max: { createdAt: true },
    }),
  ]);

  const lastActive = new Map<string, Date>();
  function bump(id: string, d: Date | null) {
    if (!d) return;
    const existing = lastActive.get(id);
    if (!existing || d > existing) lastActive.set(id, d);
  }
  for (const r of posts) bump(r.authorId, r._max.createdAt);
  for (const r of chats) bump(r.userId, r._max.createdAt);
  for (const r of dms) bump(r.senderId, r._max.createdAt);

  return NextResponse.json({
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      email: u.email,
      createdAt: u.createdAt.toISOString(),
      frozenAt: u.frozenAt ? u.frozenAt.toISOString() : null,
      isAdmin: u.isAdmin,
      postCount: u._count.posts,
      streamCount: u._count.ownedStreams,
      followerCount: u._count.followers,
      followingCount: u._count.following,
      subscriptionActive: u.subscriptions.length > 0,
      subscriptionRenewsAt:
        u.subscriptions[0]?.currentPeriodEnd?.toISOString() ?? null,
      lastActiveAt: lastActive.get(u.id)?.toISOString() ?? null,
    })),
  });
}
