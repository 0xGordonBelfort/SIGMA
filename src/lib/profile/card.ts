import "server-only";

// The head of somebody's profile, for the drawer their picture opens on a phone
// (components/profile/phone/PersonDrawer). Their profile page has all of it for anybody who
// opens it, a private account's included: what such an account keeps to its followers is what
// it posted, and none of that is here. What they hold is a read of its own (./book).

import { inTopHundred } from "@/components/profile/phone/worthMath";
import { getBadgesForUser } from "@/lib/badges";
import { getRankedLeaderboard } from "@/lib/points-leaderboard";
import { prisma } from "@/lib/prisma";

/** How many of the faces of whoever follows both are asked for: the drawer shows three. */
const FACES = 3;

export async function personCard(username: string, readerId: string) {
  const user = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: {
      id: true,
      username: true,
      displayName: true,
      bio: true,
      websiteUrl: true,
      avatarUrl: true,
      bannerUrl: true,
      walletAddress: true,
      createdAt: true,
      _count: { select: { followers: true, following: true } },
    },
  });
  if (!user) return null;
  // Whom the reader follows that follows them too, as on the page.
  const both = { following: { some: { followingId: user.id } }, followers: { some: { followerId: readerId } } };
  const [badges, follow, mutualFollowers, mutualCount, topHundred] = await Promise.all([
    getBadgesForUser(user.id),
    prisma.follow.findUnique({ where: { followerId_followingId: { followerId: readerId, followingId: user.id } } }),
    prisma.user.findMany({ where: both, select: { id: true, username: true, displayName: true, avatarUrl: true }, take: FACES }),
    prisma.user.count({ where: both }),
    // Without the board there is no laurel, and the rest is as it is.
    getRankedLeaderboard().then(
      (board) => inTopHundred(board, user.id),
      () => false
    ),
  ]);
  const { _count, createdAt, ...head } = user;
  return {
    ...head,
    createdAt: createdAt.toISOString(),
    badges,
    followersCount: _count.followers,
    followingCount: _count.following,
    viewerFollows: follow !== null,
    notifyOn: follow?.notifyOn ?? ("NONE" as const),
    mutualFollowers,
    mutualCount,
    topHundred,
  };
}

export type PersonCard = NonNullable<Awaited<ReturnType<typeof personCard>>>;
