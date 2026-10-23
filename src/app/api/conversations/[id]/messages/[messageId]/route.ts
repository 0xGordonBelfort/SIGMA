// One direct message, shaped — what a client fetches on a message_updated
// tick (pin / unpin / delete / reaction). The realtime channel carries only
// the id; the content comes from here, behind the session cookie and the
// participant check, like the page route.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { shapeDirectMessage, type DmParentLike } from "@/lib/messages/shapeDm";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; messageId: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id, messageId } = await params;
  const member = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId: user.id } },
    select: { userId: true },
  });
  if (!member) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const row = await prisma.directMessage.findFirst({
    where: { id: messageId, conversationId: id },
    include: {
      sender: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      reactions: { select: { userId: true, emoji: true } },
    },
  });
  if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const parents = new Map<string, DmParentLike>();
  if (row.replyToId) {
    const parent = await prisma.directMessage.findFirst({
      where: { id: row.replyToId, conversationId: id },
      select: {
        id: true,
        body: true,
        attachment: true,
        deletedAt: true,
        sender: { select: { id: true, username: true, displayName: true } },
      },
    });
    if (parent) parents.set(parent.id, parent);
  }
  return NextResponse.json({ message: shapeDirectMessage(row, user.id, parents) });
}
