// List + create comments on a post. Comments are modeled as Posts with parentPostId set.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { MENTION_RE } from "@/lib/notifications";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { createNotification, fanoutMentions } from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { resolvePostGates } from "@/lib/creatorSubs";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const comments = await prisma.post.findMany({
    where: { parentPostId: id },
    orderBy: { createdAt: "asc" },
    include: {
      author: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
    },
    take: 100,
  });

  // Subscriber-only redaction — replies are top-level-PUBLIC by
  // creation rule, but the fetch layer doesn't trust that: any
  // SUBSCRIBERS reply row (e.g. a future backfill) redacts here too.
  const viewer = await getCurrentUser();
  const { locked } = await resolvePostGates({
    viewerId: viewer?.id ?? null,
    posts: comments.map((c) => ({ id: c.id, authorId: c.authorId })),
  });
  return NextResponse.json({
    comments: comments.map((c) =>
      locked.has(c.id) ? { ...c, body: null, gated: true } : c
    ),
  });
}

const PostSchema = z.object({ body: z.string().min(1).max(500) });

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: string;
  try {
    ({ body } = PostSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Rate limit after auth + cheap validation, before the DB writes.
  const gate = rateLimit(`comment:${me.id}`, SOCIAL_LIMITS.comment);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Enforce the parent post's replyAudience setting before creating the
  // reply. Authors can always reply to themselves regardless of the gate.
  const parent = await prisma.post.findUnique({
    where: { id },
    select: { authorId: true, replyAudience: true, body: true },
  });
  if (!parent) {
    return NextResponse.json({ error: "PARENT_NOT_FOUND" }, { status: 404 });
  }
  if (parent.authorId !== me.id) {
    // Blocks refuse replies in BOTH directions between commenter and author.
    const blocked = await prisma.block.findFirst({
      where: {
        OR: [
          { blockerId: parent.authorId, blockedId: me.id },
          { blockerId: me.id, blockedId: parent.authorId },
        ],
      },
      select: { id: true },
    });
    if (blocked) {
      return NextResponse.json({ error: "BLOCKED" }, { status: 403 });
    }
    if (parent.replyAudience === "FOLLOWERS") {
      // Viewer must be followed by the post's author for "people you follow"
      // (the author follows them).
      const allowed = await prisma.follow.findUnique({
        where: {
          followerId_followingId: {
            followerId: parent.authorId,
            followingId: me.id,
          },
        },
        select: { followerId: true },
      });
      if (!allowed) {
        return NextResponse.json(
          { error: "REPLIES_RESTRICTED_TO_FOLLOWS" },
          { status: 403 }
        );
      }
    } else if (parent.replyAudience === "MENTIONED") {
      // "Only mentioned" now means what it says: anyone @-mentioned in the
      // post may reply. Uses the SAME parser the mention fan-out runs, so a
      // user notified as mentioned can never be refused a reply. (It used to
      // 403 everyone but the author, because mention parsing didn't exist.)
      const mentioned = new Set(
        [...(parent.body ?? "").matchAll(MENTION_RE)].map((m) =>
          m[1].toLowerCase()
        )
      );
      if (!mentioned.has(me.username.toLowerCase())) {
        return NextResponse.json(
          { error: "REPLIES_RESTRICTED_TO_MENTIONED" },
          { status: 403 }
        );
      }
    }
  }

  const comment = await prisma.post.create({
    data: {
      authorId: me.id,
      body,
      type: "TEXT",
      parentPostId: id,
    },
    include: {
      author: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
    },
  });

  // Notify the parent post's author that someone replied to them.
  createNotification({
    recipientId: parent.authorId,
    actorId: me.id,
    type: "REPLY",
    postId: comment.id,
  }).catch(() => {});

  // @-mention fanout — everyone named in the reply gets a MENTION bell
  // (pref-gated inside createNotification). The parent author is
  // excluded: they were just rung with the richer REPLY above.
  fanoutMentions({
    actorId: me.id,
    postId: comment.id,
    body,
    excludeIds: [parent.authorId],
  }).catch(() => {});

  return NextResponse.json({ comment });
}
