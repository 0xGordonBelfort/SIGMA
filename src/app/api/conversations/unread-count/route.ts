// GET /api/conversations/unread-count — how many of the viewer's DM threads
// have an unread newest message (from the other person, newer than the viewer's
// read cursor). Drives the Messages nav badge, mirroring the notifications one.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const parts = await prisma.conversationParticipant.findMany({
    where: { userId: user.id },
    select: {
      lastReadAt: true,
      conversation: {
        select: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { senderId: true, createdAt: true },
          },
        },
      },
    },
  });

  let count = 0;
  for (const p of parts) {
    const last = p.conversation.messages[0];
    if (
      last &&
      last.senderId !== user.id &&
      (!p.lastReadAt || last.createdAt > p.lastReadAt)
    ) {
      count++;
    }
  }

  return NextResponse.json({ count });
}
