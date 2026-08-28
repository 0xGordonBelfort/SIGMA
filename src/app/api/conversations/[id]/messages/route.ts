// List + send DM messages in a conversation
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { createNotification } from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { DMAttachmentSchema, parseDMAttachment } from "@/lib/dmAttachment";

async function assertParticipant(conversationId: string, userId: string) {
  const p = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
  return !!p;
}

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
  const allowed = await assertParticipant(id, user.id);
  if (!allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  const cursorAt = cursor ? new Date(cursor) : null;
  if (cursorAt && Number.isNaN(cursorAt.getTime())) {
    return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
  }
  // Clamp before Prisma sees it: `?limit=abc` reaches `take` as NaN (a
  // client-triggerable 500) and a negative one is read by Prisma as "from the
  // end", silently serving the last page as if it were the first. Same idiom
  // as posts/route.ts, where this was fixed and then never propagated.
  const rawLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Math.min(
    100,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50)
  );

  const messages = await prisma.directMessage.findMany({
    where: {
      conversationId: id,
  // An unparseable cursor becomes an Invalid Date and throws inside the Prisma
  // filter. Reject it rather than dropping the filter and serving page one
  // dressed as page N — the INVALID_CURSOR rule from posts/route.ts.
      ...(cursorAt ? { createdAt: { lt: cursorAt } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      sender: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
  });

  // Return in chronological order
  return NextResponse.json({
    messages: messages.reverse().map((m) => ({
      id: m.id,
      body: m.body,
      attachment: parseDMAttachment(m.attachment),
      createdAt: m.createdAt.toISOString(),
      sender: m.sender,
    })),
  });
}

const PostSchema = z
  .object({
    body: z.string().max(2000).optional(),
    attachment: DMAttachmentSchema.optional(),
  })
  // A message must carry text and/or an attachment.
  .refine((d) => (d.body?.trim().length ?? 0) > 0 || !!d.attachment, {
    message: "Empty message",
  });

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Rate limit right after auth — every accepted send writes a message, a
  // Notification row per recipient, and two realtime broadcasts, so the cap
  // has to sit ahead of the participant/block reads a flood would otherwise
  // fan out. Same limiter + 429 body as the other social writes.
  const gate = rateLimit(`dm:${user.id}`, SOCIAL_LIMITS.dm);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { id } = await params;
  const allowed = await assertParticipant(id, user.id);
  if (!allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Blocks refuse sends in BOTH directions against the other participant.
  const others = await prisma.conversationParticipant.findMany({
    where: { conversationId: id, userId: { not: user.id } },
    select: { userId: true },
  });
  if (others.length > 0) {
    const blocked = await prisma.block.findFirst({
      where: {
        OR: others.flatMap((o) => [
          { blockerId: user.id, blockedId: o.userId },
          { blockerId: o.userId, blockedId: user.id },
        ]),
      },
      select: { id: true },
    });
    if (blocked) return NextResponse.json({ error: "BLOCKED" }, { status: 403 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let parsed: z.infer<typeof PostSchema>;
  try {
    parsed = PostSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const body = parsed.body?.trim() ?? "";
  const attachment = parsed.attachment ?? null;

  const [message] = await prisma.$transaction([
    prisma.directMessage.create({
      data: {
        conversationId: id,
        senderId: user.id,
        body,
        attachment: (attachment ?? undefined) as Prisma.InputJsonValue | undefined,
      },
      include: {
        sender: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
      },
    }),
    prisma.conversation.update({
      where: { id },
      data: { updatedAt: new Date() },
    }),
    // Advance the sender's own read cursor so their thread never shows as
    // unread to themselves right after sending.
    prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: id, userId: user.id } },
      data: { lastReadAt: new Date() },
    }),
  ]);

  const shaped = {
    id: message.id,
    body: message.body,
    attachment,
    createdAt: message.createdAt.toISOString(),
    sender: message.sender,
  };

  // SIGNAL ONLY — never the message itself.
  //
  // `dm:{id}` is a default-PUBLIC Supabase Realtime channel (no channel in
  // this app passes `{ config: { private: true } }`, and doing so requires
  // RLS policies on realtime.messages that do not exist yet — see
  // docs/realtime-channel-privacy.md). This used to put the message BODY and
  // ATTACHMENT on that channel, so anyone who learned a conversation id could
  // subscribe and read the conversation in real time.
  //
  // The wire now carries only a "something arrived" tick. The client fetches
  // the content over GET /api/conversations/[id]/messages, which requires the
  // session cookie and asserts participation. Nothing here identifies the
  // sender or the recipients either — an eavesdropper on the topic learns
  // that a message exists and when, and nothing else.
  await supabaseAdmin
    .channel(`dm:${id}`)
    .send({
      type: "broadcast",
      event: "message",
      payload: {
        type: "new_message",
        messageId: message.id,
        timestamp: message.createdAt.toISOString(),
      },
    })
    .catch(() => {});

  // Ring the bell for every recipient — createNotification creates the row AND
  // realtime-bumps their notifications badge (which now covers DMs). The same
  // per-user broadcast is what makes the inbox list update live. No longer a
  // silent DM.
  await Promise.all(
    others.map((o) =>
      createNotification({
        recipientId: o.userId,
        actorId: user.id,
        type: "MESSAGE",
        conversationId: id,
      })
    )
  ).catch(() => {});

  // Nudge every participant's inbox (incl. the sender) so the conversation
  // list reorders + unread state updates live, without a reload.
  //
  // SIGNAL ONLY, for the same reason as `dm:{id}` above — `inbox:{userId}` is
  // also a default-PUBLIC channel, and its topic is keyed by a knowable user
  // id. Carrying the conversation id here handed anyone who knew a user's id a
  // live feed of which threads they were active in, and the ids needed to
  // subscribe to those `dm:{id}` topics. The tick alone is enough: the client
  // (ConversationList) ignores the payload and refetches the inbox over the
  // cookie-authed GET, so nothing on the wire needs to identify the thread.
  await Promise.all(
    [user.id, ...others.map((o) => o.userId)].map((uid) =>
      supabaseAdmin
        .channel(`inbox:${uid}`)
        .send({ type: "broadcast", event: "update", payload: {} })
        .catch(() => {})
    )
  );

  return NextResponse.json({ message: shaped });
}
