// Community membership removal — one transaction body, shared by Leave
// (DELETE /api/communities/[mint]/join) and by the room moderation PATCH's
// Kick and Ban (src/app/api/rooms/[roomKey]/messages), so a moderator removing
// someone and someone leaving are the same write with the same count rule.
//
// memberCount is kept correct with an ATOMIC -1 on the Community row, applied
// ONLY when a membership row was actually removed (deleteMany count > 0), so a
// removal of a non-member is a no-op and the count can't drift or go
// negative. Postgres row-locks the Community row for the delta, so concurrent
// joins / leaves / kicks compose without drift.
//
// Removing a membership is app behaviour, the same as Leave — the person can
// Join again (unless a RoomBan refuses them at the join route).

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Remove `userId`'s membership of `communityId` inside the caller's
 *  transaction. `removed` = a row was actually deleted. */
export async function removeCommunityMembership(
  tx: Prisma.TransactionClient,
  communityId: string,
  userId: string
): Promise<{ removed: boolean; memberCount: number }> {
  const del = await tx.communityMembership.deleteMany({
    where: { communityId, userId },
  });
  if (del.count === 0) {
    const c = await tx.community.findUnique({
      where: { id: communityId },
      select: { memberCount: true },
    });
    return { removed: false, memberCount: c?.memberCount ?? 0 };
  }
  const c = await tx.community.update({
    where: { id: communityId },
    data: { memberCount: { decrement: 1 } },
    select: { memberCount: true },
  });
  return { removed: true, memberCount: c.memberCount };
}

/** Leave: the removal in its own transaction. */
export function leaveCommunity(
  communityId: string,
  userId: string
): Promise<{ removed: boolean; memberCount: number }> {
  return prisma.$transaction((tx) =>
    removeCommunityMembership(tx, communityId, userId)
  );
}
