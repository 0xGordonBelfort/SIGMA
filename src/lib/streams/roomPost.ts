// The post a live room has on the timeline, whose comments are the room's own on a phone
// (liveroom/phone/useRoomPost).

import "server-only";
import { prisma } from "@/lib/prisma";

/** Its host's own, with the room's card and no words: it is made when the room goes live, or before
 *  that when it is announced (api/streams). Null once they have deleted it. */
export async function postOfRoom(id: string): Promise<string | null> {
  const room = await prisma.stream.findUnique({ where: { id }, select: { creatorId: true } });
  if (!room) return null;
  const shares = await prisma.post.findMany({
    // Its author's posts have an index, and a room's do not.
    where: { authorId: room.creatorId, streamId: id, parentPostId: null },
    orderBy: { createdAt: "asc" },
    take: 5,
    select: { id: true, body: true },
  });
  return (shares.find((p) => !p.body) ?? shares[0])?.id ?? null;
}
