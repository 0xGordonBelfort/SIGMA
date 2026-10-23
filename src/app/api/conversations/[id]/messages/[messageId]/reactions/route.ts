// Toggle an emoji reaction on a direct message (beta item 2). One row per
// (message, user, emoji); a second POST of the same emoji removes it. The
// emoji must be one the picker offers (DM_REACTION_EMOJIS) — a free-text
// emoji column would otherwise take any string.
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dmBlockedAgainstOthers } from "@/lib/messages/dmBlocks";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { DM_REACTION_EMOJIS, summarizeReactions } from "@/lib/messages/shapeDm";

const BodySchema = z.object({
  emoji: z.string().refine((e) => DM_REACTION_EMOJIS.includes(e), "UNKNOWN_EMOJI"),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; messageId: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  // The feed's like limiter: a reaction is a like-shaped write.
  const gate = rateLimit(`dm:react:${user.id}`, SOCIAL_LIMITS.like);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { id, messageId } = await params;
  const member = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId: id, userId: user.id } },
    select: { userId: true },
  });
  if (!member) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  // A reaction rings the other side; a block refuses it like a send.
  if (await dmBlockedAgainstOthers(id, user.id)) {
    return NextResponse.json({ error: "BLOCKED" }, { status: 403 });
  }

  let data: z.infer<typeof BodySchema>;
  try {
    data = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const row = await prisma.directMessage.findFirst({
    where: { id: messageId, conversationId: id },
    select: { id: true, deletedAt: true },
  });
  if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (row.deletedAt) return NextResponse.json({ error: "DELETED" }, { status: 409 });

  const existing = await prisma.directMessageReaction.findUnique({
    where: { messageId_userId_emoji: { messageId: row.id, userId: user.id, emoji: data.emoji } },
    select: { id: true },
  });
  if (existing) {
    // A double tap races two deletes: the second finds nothing — fine.
    await prisma.directMessageReaction
      .deleteMany({ where: { id: existing.id } });
  } else {
    try {
      await prisma.directMessageReaction.create({
        data: { messageId: row.id, userId: user.id, emoji: data.emoji },
      });
    } catch (err) {
      // A double tap races two creates: the unique key refuses the second
      // (P2002); the reaction exists, which is what the tap asked for.
      const dup = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!dup) throw err;
    }
  }
  const rows = await prisma.directMessageReaction.findMany({
    where: { messageId: row.id },
    select: { userId: true, emoji: true },
  });
  const reactions = summarizeReactions(rows, user.id);
  // The truth after the write, not the guess before it.
  const mine = rows.some((r) => r.userId === user.id && r.emoji === data.emoji);

  // Signal only — the id; readers fetch the message over the authed GET.
  await supabaseAdmin
    .channel(`dm:${id}`)
    .send({
      type: "broadcast",
      event: "message",
      payload: { type: "message_updated", messageId: row.id },
    })
    .catch(() => {});

  return NextResponse.json({ reactions, mine });
}
