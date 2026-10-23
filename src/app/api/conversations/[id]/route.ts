// Get conversation metadata (participants) — verifies viewer is a participant
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;
  const conv = await prisma.conversation.findUnique({
    where: { id },
    include: {
      participants: {
        include: {
          user: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      },
    },
  });
  if (!conv) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  if (!conv.participants.some((p) => p.userId === user.id)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Mark the thread read, and clear any DM bell notifications for it so the
  // badge count reflects reality once you've opened the conversation.
  // ?peek=1 is a roster re-read (a members_changed tick in a thread that may
  // sit in a background tab) — it is not the viewer opening the thread, so
  // it marks nothing read and clears no bell (review 2026-10-23).
  const peek = new URL(req.url).searchParams.get("peek") === "1";
  if (!peek) await Promise.all([
    prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: id, userId: user.id } },
      data: { lastReadAt: new Date() },
    }),
    prisma.notification.updateMany({
      where: {
        recipientId: user.id,
        conversationId: id,
        type: "MESSAGE",
        read: false,
      },
      data: { read: true },
    }),
  ]);

  const others = conv.participants
    .filter((p) => p.userId !== user.id)
    .map((p) => p.user);

  return NextResponse.json({
    conversation: {
      id: conv.id,
      isGroup: conv.isGroup,
      title: conv.title,
      others,
      // Back-compat single "other" for 1:1 consumers.
      other: others[0] ?? null,
    },
  });
}
