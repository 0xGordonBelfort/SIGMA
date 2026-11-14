// Leave a GROUP conversation.
//
// Anyone can add anyone to a group (participants/route.ts — the schema has
// no owner/role), and every message rings each member's bell, so a user
// dropped into a spam or harassment group needs a way out that isn't
// "block every member". This is it: the viewer's own participant row is
// removed, their unread bells for the thread are cleared, and the room gets
// the same members_changed signal an add sends.
//
// 1:1 threads can't be left — they are deduped by pairKey and a block is the
// tool there. Leaving is self-only; removing OTHER people needs an
// owner/admin model the schema doesn't have yet.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { sendSignal, tickInboxes } from "@/lib/messages/dmSignal";

export async function DELETE(
  _req: Request,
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
    select: { isGroup: true, participants: { select: { userId: true } } },
  });
  if (!conv || !conv.participants.some((p) => p.userId === user.id)) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (!conv.isGroup) {
    return NextResponse.json({ error: "NOT_A_GROUP" }, { status: 400 });
  }

  await prisma.$transaction([
    prisma.conversationParticipant.delete({
      where: { conversationId_userId: { conversationId: id, userId: user.id } },
    }),
    // Bells that would link to a thread the user can no longer open.
    prisma.notification.updateMany({
      where: { recipientId: user.id, conversationId: id, read: false },
      data: { read: true },
    }),
  ]);

  // Signals only (public channels — see participants/route.ts).
  await sendSignal(supabaseAdmin.channel(`dm:${id}`), "message", {
    type: "members_changed",
    timestamp: new Date().toISOString(),
  });
  await tickInboxes(conv.participants.map((p) => p.userId));

  return NextResponse.json({ ok: true });
}
