// List the current user's conversations + create (or fetch existing) 1:1
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { parseDMAttachment, attachmentPreviewText } from "@/lib/dmAttachment";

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

  // Collect "other" user ids to fetch their badges in one batch
  const otherIds = convos
    .map((c) => c.participants.find((p) => p.userId !== user.id)?.userId)
    .filter((x): x is string => !!x);
  const badgeMap = await getBadgesForUsers(otherIds);

  const shaped = convos.map((c) => {
    const other = c.participants.find((p) => p.userId !== user.id)?.user;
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
      other: other
        ? { ...other, badges: badgeMap.get(other.id) ?? [] }
        : null,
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

const CreateSchema = z.object({
  userId: z.string().min(1),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let userId: string;
  try {
    ({ userId } = CreateSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  if (userId === user.id) {
    return NextResponse.json({ error: "Cannot DM yourself" }, { status: 400 });
  }

  const other = await prisma.user.findUnique({ where: { id: userId } });
  if (!other) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

  // Blocks refuse new conversations in BOTH directions.
  const blocked = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: user.id, blockedId: other.id },
        { blockerId: other.id, blockedId: user.id },
      ],
    },
    select: { id: true },
  });
  if (blocked) return NextResponse.json({ error: "BLOCKED" }, { status: 403 });

  const key = pairKey(user.id, other.id);
  const conv = await prisma.conversation.upsert({
    where: { pairKey: key },
    update: {},
    create: {
      pairKey: key,
      participants: {
        create: [{ userId: user.id }, { userId: other.id }],
      },
    },
  });

  return NextResponse.json({ conversation: { id: conv.id } });
}
