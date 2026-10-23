import { prisma } from "@/lib/prisma";

/** A block in EITHER direction between the viewer and any other participant
 *  of the conversation. A send is refused on it; so are pin / unpin and a
 *  reaction, since each one rings the other side's thread (review
 *  2026-10-23) — deleting your own message is not, it only takes back. */
export async function dmBlockedAgainstOthers(
  conversationId: string,
  viewerId: string
): Promise<boolean> {
  const others = await prisma.conversationParticipant.findMany({
    where: { conversationId, userId: { not: viewerId } },
    select: { userId: true },
  });
  if (others.length === 0) return false;
  const blocked = await prisma.block.findFirst({
    where: {
      OR: others.flatMap((o) => [
        { blockerId: viewerId, blockedId: o.userId },
        { blockerId: o.userId, blockedId: viewerId },
      ]),
    },
    select: { id: true },
  });
  return blocked != null;
}
