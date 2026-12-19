// List + send DM messages in a conversation
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dmBlockedAgainstOthers } from "@/lib/messages/dmBlocks";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { notifyConversationMessage } from "@/lib/notifications";
import { sendSignal, tickInboxes } from "@/lib/messages/dmSignal";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { DMAttachmentSchema } from "@/lib/dmAttachment";
import {
  dmActionAllowed,
  shapeDirectMessage,
  type DmMessageAction,
  type DmParentLike,
} from "@/lib/messages/shapeDm";

/** The sender fields every shaped message carries. */
const SENDER_SELECT = {
  select: { id: true, username: true, displayName: true, avatarUrl: true },
} as const;

/** Rows the reply quotes of a page need: the parents, looked up once per
 *  page (replyToId is a plain column, not an FK). A parent outside the
 *  thread can never be returned — the where pins the conversation. */
async function loadParents(conversationId: string, ids: string[]): Promise<Map<string, DmParentLike>> {
  const want = [...new Set(ids)];
  if (want.length === 0) return new Map();
  const rows = await prisma.directMessage.findMany({
    where: { conversationId, id: { in: want } },
    select: {
      id: true,
      body: true,
      attachment: true,
      deletedAt: true,
      sender: { select: { id: true, username: true, displayName: true } },
    },
  });
  return new Map(rows.map((r) => [r.id, r]));
}

/** A SIGNAL on dm:{id} — never content (the channel is public; see the
 *  comment on the send path below). */
async function tickThread(conversationId: string, payload: Record<string, string>) {
  await sendSignal(supabaseAdmin.channel(`dm:${conversationId}`), "message", payload);
}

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

  // Groups don't refuse sends on a block (dmBlocks.ts), so the BLOCKER's
  // view filters the people they blocked instead: they stay in the room,
  // but their messages never reach the person who blocked them.
  const conv = await prisma.conversation.findUnique({
    where: { id },
    select: { isGroup: true },
  });
  const hiddenSenders = conv?.isGroup
    ? (
        await prisma.block.findMany({
          where: { blockerId: user.id },
          select: { blockedId: true },
        })
      ).map((b) => b.blockedId)
    : [];

  const messages = await prisma.directMessage.findMany({
    where: {
      conversationId: id,
      ...(hiddenSenders.length > 0 ? { senderId: { notIn: hiddenSenders } } : {}),
  // An unparseable cursor becomes an Invalid Date and throws inside the Prisma
  // filter. Reject it rather than dropping the filter and serving page one
  // dressed as page N — the INVALID_CURSOR rule from posts/route.ts.
      ...(cursorAt ? { createdAt: { lt: cursorAt } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      sender: SENDER_SELECT,
      reactions: { select: { userId: true, emoji: true } },
    },
  });
  const parents = await loadParents(
    id,
    messages.flatMap((m) => (m.replyToId ? [m.replyToId] : []))
  );

  // Return in chronological order. A deleted row goes out blanked (body "",
  // attachment null, deleted: true) — shapeDirectMessage is the one place
  // that rule lives.
  return NextResponse.json({
    messages: messages.reverse().map((m) => shapeDirectMessage(m, user.id, parents)),
  });
}

const PostSchema = z
  .object({
    body: z.string().max(2000).optional(),
    attachment: DMAttachmentSchema.optional(),
    // Reply threading (beta item 2): the parent must be a live message of
    // THIS conversation, checked below — a client cannot quote across threads.
    replyToId: z.string().min(1).max(64).optional(),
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
  const gate = await rateLimit(`dm:${user.id}`, SOCIAL_LIMITS.dm);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { id } = await params;
  const allowed = await assertParticipant(id, user.id);
  if (!allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Blocks refuse sends in BOTH directions against the other participant.
  if (await dmBlockedAgainstOthers(id, user.id)) {
    return NextResponse.json({ error: "BLOCKED" }, { status: 403 });
  }
  // The recipients — every other participant — for the bells and the inbox
  // ticks below.
  const others = await prisma.conversationParticipant.findMany({
    where: { conversationId: id, userId: { not: user.id } },
    select: { userId: true },
  });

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

  // The reply target has to exist in this thread and not be deleted —
  // otherwise the quote would point at nothing from the first render.
  let parents = new Map<string, DmParentLike>();
  if (parsed.replyToId) {
    parents = await loadParents(id, [parsed.replyToId]);
    const parent = parents.get(parsed.replyToId);
    if (!parent || parent.deletedAt) {
      return NextResponse.json({ error: "REPLY_TARGET_NOT_FOUND" }, { status: 404 });
    }
  }

  const [message] = await prisma.$transaction([
    prisma.directMessage.create({
      data: {
        conversationId: id,
        senderId: user.id,
        body,
        attachment: (attachment ?? undefined) as Prisma.InputJsonValue | undefined,
        replyToId: parsed.replyToId ?? null,
      },
      include: {
        sender: SENDER_SELECT,
        reactions: { select: { userId: true, emoji: true } },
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

  const shaped = shapeDirectMessage(message, user.id, parents);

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
  await tickThread(id, {
    type: "new_message",
    messageId: message.id,
    timestamp: message.createdAt.toISOString(),
  });

  // Ring the bell for every recipient — set-wise and paged (one block query,
  // one insert per page, bounded realtime bursts), and COLLAPSED per thread:
  // a recipient who already has an unread bell for this conversation gets it
  // refreshed instead of a new row. A busy group used to open one DB round
  // trip set + one realtime post per member per message, inside this request.
  await notifyConversationMessage({
    conversationId: id,
    actorId: user.id,
    recipientIds: others.map((o) => o.userId),
  }).catch((e) => console.error("[dm] message notifications failed:", e));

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
  await tickInboxes([user.id, ...others.map((o) => o.userId)]);

  return NextResponse.json({ message: shaped });
}

// Pin / unpin / delete one message (beta item 2) — the room chat's PATCH
// grammar ({ action, messageId }), with DM permissions: any participant pins
// or unpins (a DM has no admin), only the sender deletes. Deleting also
// unpins. The row is never rewritten: deletedAt is set and the read path
// blanks it (shapeDirectMessage), so moderation history survives.
const PatchSchema = z.object({
  action: z.enum(["pin", "unpin", "delete"]),
  messageId: z.string().min(1).max(64),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = await rateLimit(`dm:${user.id}`, SOCIAL_LIMITS.dm);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { id } = await params;
  const allowed = await assertParticipant(id, user.id);
  if (!allowed) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  let data: z.infer<typeof PatchSchema>;
  try {
    data = PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const action: DmMessageAction = data.action;
  // A pin rings the other side; a block refuses it like a send. Deleting
  // your own message only takes back and stays allowed.
  if (action !== "delete" && (await dmBlockedAgainstOthers(id, user.id))) {
    return NextResponse.json({ error: "BLOCKED" }, { status: 403 });
  }

  const row = await prisma.directMessage.findFirst({
    where: { id: data.messageId, conversationId: id },
    select: { id: true, senderId: true, deletedAt: true, pinnedAt: true },
  });
  if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const verdict = dmActionAllowed({
    action,
    viewerId: user.id,
    senderId: row.senderId,
    deleted: row.deletedAt != null,
  });
  if (!verdict.ok) return NextResponse.json({ error: verdict.error }, { status: verdict.status });

  const now = new Date();
  const patch =
    action === "pin"
      ? { pinnedAt: now }
      : action === "unpin"
        ? { pinnedAt: null }
        : { deletedAt: now, pinnedAt: null };
  const updated = await prisma.directMessage.update({
    where: { id: row.id },
    data: patch,
    include: {
      sender: SENDER_SELECT,
      reactions: { select: { userId: true, emoji: true } },
    },
  });
  const parents = await loadParents(id, updated.replyToId ? [updated.replyToId] : []);
  const shaped = shapeDirectMessage(updated, user.id, parents);

  await tickThread(id, { type: "message_updated", messageId: row.id });

  return NextResponse.json({ message: shaped });
}
