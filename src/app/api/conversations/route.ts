// List the current user's conversations + create (or fetch existing) 1:1
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { parseDMAttachment, attachmentPreviewText } from "@/lib/dmAttachment";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

function pairKey(a: string, b: string) {
  return [a, b].sort().join(":");
}

/** Inbox page size. Older threads page in by keyset cursor. */
const INBOX_PAGE = 50;

/** Keyset cursor "<updatedAt ISO>|<id>" — stable under ties on updatedAt. */
function parseCursor(raw: string | null): { at: Date; id: string } | null | "invalid" {
  if (!raw) return null;
  const sep = raw.lastIndexOf("|");
  if (sep <= 0) return "invalid";
  const at = new Date(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  if (Number.isNaN(at.getTime()) || !id) return "invalid";
  return { at, id };
}

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Paging + server-side search. The inbox used to be the newest 50 with no
  // cursor, and "Search Direct Messages" only filtered those 50 — anything
  // older could neither be opened nor found.
  const url = new URL(req.url);
  const cursor = parseCursor(url.searchParams.get("cursor"));
  if (cursor === "invalid") {
    return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
  }
  // '@alice' searches like 'alice' — the users search strips the sigil the
  // same way; handles are stored without it.
  const q = (url.searchParams.get("q") ?? "")
    .trim()
    .replace(/^[@$]+/, "")
    .trim()
    .slice(0, 40);

  // The group thread GET hides messages from people the viewer has blocked
  // (groups don't refuse a blocked sender — dmBlocks.ts); the inbox preview
  // and unread dot must follow the same rule or they leak that text.
  const blockedIds = (
    await prisma.block.findMany({
      where: { blockerId: user.id },
      select: { blockedId: true },
    })
  ).map((b) => b.blockedId);

  const where: Prisma.ConversationWhereInput = {
    AND: [
      { participants: { some: { userId: user.id } } },
      ...(cursor
        ? [
            {
              OR: [
                { updatedAt: { lt: cursor.at } },
                { updatedAt: cursor.at, id: { lt: cursor.id } },
              ],
            },
          ]
        : []),
      ...(q
        ? [
            {
              OR: [
                { title: { contains: q, mode: "insensitive" as const } },
                {
                  participants: {
                    some: {
                      userId: { not: user.id },
                      user: {
                        OR: [
                          { username: { contains: q, mode: "insensitive" as const } },
                          { displayName: { contains: q, mode: "insensitive" as const } },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          ]
        : []),
    ],
  };

  const page = await prisma.conversation.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: INBOX_PAGE + 1,
    include: {
      participants: {
        include: {
          user: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      },
      // The newest LIVE message: a deleted one must never be previewed
      // (the thread blanks it; the inbox used to show its full text) nor
      // light the unread dot.
      messages: {
        where: {
          deletedAt: null,
          ...(blockedIds.length
            ? {
                OR: [
                  { conversation: { isGroup: false } },
                  { senderId: { notIn: blockedIds } },
                ],
              }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  const hasMore = page.length > INBOX_PAGE;
  const convos = hasMore ? page.slice(0, INBOX_PAGE) : page;
  const tail = convos[convos.length - 1];
  const nextCursor =
    hasMore && tail ? `${tail.updatedAt.toISOString()}|${tail.id}` : null;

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

  return NextResponse.json({ conversations: shaped, viewerId: user.id, nextCursor });
}

// Accepts either a single `userId` (1:1) or `userIds` (group, 2+ others), with
// an optional group `title`.
const CreateSchema = z
  .object({
    userId: z.string().min(1).optional(),
    // Same bound as one participants-route batch (ADD_BATCH_MAX): groups
    // have no size cap (groupAdd.ts), only a per-request one. 20 here made
    // a 21+ pick fail with retry copy that could never succeed.
    userIds: z.array(z.string().min(1)).max(200).optional(),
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
  // 200 people into it — so without this cap one account can flood every
  // non-blocking user's inbox. Same limiter + 429 body as the other social
  // writes.
  const gate = await rateLimit(`convo:create:${user.id}`, SOCIAL_LIMITS.convoCreate);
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
    try {
      const conv = await prisma.conversation.upsert({
        where: { pairKey: key },
        update: {},
        create: {
          pairKey: key,
          participants: { create: [{ userId: user.id }, { userId: targetIds[0] }] },
        },
      });
      return NextResponse.json({ conversation: { id: conv.id } });
    } catch (err) {
      // The nested create keeps Prisma off a native ON CONFLICT upsert, so
      // two simultaneous first messages (or a double tap) race and the
      // loser hits the pairKey unique. The thread exists — return it.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        const existing = await prisma.conversation.findUnique({
          where: { pairKey: key },
          select: { id: true },
        });
        if (existing) {
          return NextResponse.json({ conversation: { id: existing.id } });
        }
      }
      throw err;
    }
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
