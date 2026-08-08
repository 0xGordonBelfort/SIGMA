// List the current user's conversations + create (or fetch existing) 1:1
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { parseDMAttachment, attachmentPreviewText } from "@/lib/dmAttachment";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

function pairKey(a: string, b: string) {
  return [a, b].sort().join(":");
}

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const convos = await prisma.conversation.findMany({
    where: { participants: { some: { userId: user.id } } },
    orderBy: { updatedAt: "desc" },
    take: 50,
    include: {
      participants: {
        include: {
          user: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });

  // Collect every non-viewer participant id (groups have several) for one
  // batched badge fetch.
  const otherIds = [
    ...new Set(
      convos.flatMap((c) =>
        c.participants.filter((p) => p.userId !== user.id).map((p) => p.userId)
      )
    ),
  ];
  const badgeMap = await getBadgesForUsers(otherIds);

  const shaped = convos.map((c) => {
    const others = c.participants
      .filter((p) => p.userId !== user.id)
      .map((p) => ({ ...p.user, badges: badgeMap.get(p.userId) ?? [] }));
    const last = c.messages[0];
    const myParticipant = c.participants.find((p) => p.userId === user.id);
    // Unread only when the newest message is from the OTHER person and is
    // newer than my read cursor (or I've never opened the thread). Your own
    // sent message must never mark your own thread unread.
    const unread =
      !!last &&
      last.senderId !== user.id &&
      (!myParticipant?.lastReadAt || last.createdAt > myParticipant.lastReadAt);
    return {
      id: c.id,
      isGroup: c.isGroup,
      title: c.title,
      others,
      lastMessage: last
        ? {
            body:
              last.body && last.body.trim()
                ? last.body
                : (() => {
                    const att = parseDMAttachment(last.attachment);
                    return att ? attachmentPreviewText(att) : last.body;
                  })(),
            createdAt: last.createdAt.toISOString(),
            fromMe: last.senderId === user.id,
          }
        : null,
      updatedAt: c.updatedAt.toISOString(),
      unread,
    };
  });

  return NextResponse.json({ conversations: shaped, viewerId: user.id });
}

// Accepts either a single `userId` (1:1) or `userIds` (group, 2+ others), with
// an optional group `title`.
const CreateSchema = z
  .object({
    userId: z.string().min(1).optional(),
    userIds: z.array(z.string().min(1)).max(20).optional(),
    title: z.string().trim().max(80).optional(),
  })
  .refine((d) => !!d.userId || (d.userIds?.length ?? 0) > 0, {
    message: "userId or userIds required",
  });

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Rate limit right after auth, ahead of the recipient/block reads. A group
  // create is never deduped — every call mints a fresh thread and drops up to
  // 20 people into it — so without this cap one account can flood every
  // non-blocking user's inbox. Same limiter + 429 body as the other social
  // writes.
  const gate = rateLimit(`convo:create:${user.id}`, SOCIAL_LIMITS.convoCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof CreateSchema>;
  try {
    data = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Normalize the recipients: dedupe and drop the sender.
  const raw = data.userId ? [data.userId] : (data.userIds ?? []);
  const targetIds = [...new Set(raw)].filter((id) => id !== user.id);
  if (targetIds.length === 0) {
    return NextResponse.json({ error: "NO_RECIPIENTS" }, { status: 400 });
  }

  // Every recipient must exist.
  const targets = await prisma.user.findMany({
    where: { id: { in: targetIds } },
    select: { id: true },
  });
  if (targets.length !== targetIds.length) {
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  }

  // Blocks refuse a new conversation in either direction against ANY recipient.
  const blocked = await prisma.block.findFirst({
    where: {
      OR: targetIds.flatMap((id) => [
        { blockerId: user.id, blockedId: id },
        { blockerId: id, blockedId: user.id },
      ]),
    },
    select: { id: true },
  });
  if (blocked) return NextResponse.json({ error: "BLOCKED" }, { status: 403 });

  // 1:1 → dedup by pairKey so re-messaging reuses the thread. Group (2+) →
  // always a fresh conversation (never deduped; pairKey stays null).
  if (targetIds.length === 1) {
    const key = pairKey(user.id, targetIds[0]);
    const conv = await prisma.conversation.upsert({
      where: { pairKey: key },
      update: {},
      create: {
        pairKey: key,
        participants: { create: [{ userId: user.id }, { userId: targetIds[0] }] },
      },
    });
    return NextResponse.json({ conversation: { id: conv.id } });
  }

  const conv = await prisma.conversation.create({
    data: {
      isGroup: true,
      title: data.title || null,
      participants: {
        create: [
          { userId: user.id },
          ...targetIds.map((id) => ({ userId: id })),
        ],
      },
    },
  });
  return NextResponse.json({ conversation: { id: conv.id } });
}
