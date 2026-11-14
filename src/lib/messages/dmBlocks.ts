import { prisma } from "@/lib/prisma";

/** A block in EITHER direction between the viewer and the other participant
 *  of a 1:1 conversation. A send is refused on it; so are pin / unpin and a
 *  reaction, since each one rings the other side's thread (review
 *  2026-10-23) — deleting your own message is not, it only takes back.
 *
 *  GROUPS ARE EXEMPT. In a group, one block between any two members used to
 *  silence BOTH of them in the whole room: a troll could mute anyone by
 *  provoking a block, and blocking a spammer silenced yourself. A block
 *  instead stops the blocked party from reaching the blocker personally —
 *  the bell (notifications' block gate) — while the group itself stays
 *  usable. Joining is still block-checked (create + participants routes),
 *  and anyone can leave (DELETE /api/conversations/[id]/participants/me). */
export async function dmBlockedAgainstOthers(
  conversationId: string,
  viewerId: string
): Promise<boolean> {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { isGroup: true },
  });
  if (!conv || conv.isGroup) return false;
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
