// List + create posts
// GET /api/posts?cursor=<isoDate>&limit=20  -> infinite-scroll feed
// POST /api/posts                            -> create
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { shapePosts } from "@/lib/posts";
import { createNotification, fanoutNewPost } from "@/lib/notifications";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 20));
  const me = await getCurrentUser();

  // Top-level posts only — replies are served by /api/posts/[id]/comments.
  const where = cursor
    ? { parentPostId: null, createdAt: { lt: new Date(cursor) } }
    : { parentPostId: null };
  const posts = await prisma.post.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
      bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
      likes: me ? { where: { userId: me.id }, take: 1 } : false,
      reposts: me ? { where: { userId: me.id }, take: 1 } : false,
      _count: {
        select: {
          likes: true,
          bookmarks: true,
          reposts: true,
          replies: true,
        },
      },
    },
  });

  const shaped = await shapePosts(posts, me);
  return NextResponse.json({ posts: shaped });
}

const CreateSchema = z.object({
  body: z.string().max(500).nullable().optional(),
  quotedPostId: z.string().nullable().optional(),
  // Mint of a launch this post quotes — renders as a token Q-card on
  // the timeline (resolved against FakeSigmaLaunch in the shaper).
  quotedLaunchMint: z.string().nullable().optional(),
  // When set, the post is a "live space share" — feed renders it as a card
  // with the live-space metadata. Author can pair quote text with the share.
  streamId: z.string().nullable().optional(),
  media: z
    .array(
      z.object({
        url: z.string().url(),
        kind: z.enum(["image", "video"]),
        thumbnailUrl: z.string().url().optional(),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        durationSec: z.number().int().nonnegative().optional(),
      })
    )
    .max(4)
    .default([]),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const body = CreateSchema.parse(await req.json());
  // Quote posts may have empty body + no media (the quoted post itself is
  // content). Stream-share posts are similarly content-bearing on their own.
  const isQuote = !!body.quotedPostId || !!body.quotedLaunchMint;
  const isStreamShare = !!body.streamId;
  if (!isQuote && !isStreamShare && !body.body && body.media.length === 0) {
    return NextResponse.json(
      { error: "Post must have text or media." },
      { status: 400 }
    );
  }

  const hasVideo = body.media.some((m) => m.kind === "video");
  const hasImage = body.media.some((m) => m.kind === "image");
  let type: "TEXT" | "PHOTO" | "VIDEO" | "MIXED" = "TEXT";
  if (hasVideo && hasImage) type = "MIXED";
  else if (hasVideo) type = "VIDEO";
  else if (hasImage) type = "PHOTO";

  const post = await prisma.post.create({
    data: {
      authorId: user.id,
      body: body.body ?? null,
      type,
      quotedPostId: body.quotedPostId ?? null,
      quotedLaunchMint: body.quotedLaunchMint ?? null,
      streamId: body.streamId ?? null,
      media: {
        create: body.media.map((m, i) => ({
          url: m.url,
          kind: m.kind,
          thumbnailUrl: m.thumbnailUrl ?? null,
          width: m.width ?? null,
          height: m.height ?? null,
          durationSec: m.durationSec ?? null,
          position: i,
        })),
      },
    },
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
    },
  });

  // Quote post → notify the quoted author.
  if (post.quotedPostId) {
    const quoted = await prisma.post.findUnique({
      where: { id: post.quotedPostId },
      select: { authorId: true },
    });
    if (quoted) {
      createNotification({
        recipientId: quoted.authorId,
        actorId: user.id,
        type: "QUOTE",
        postId: post.id,
      }).catch(() => {});
    }
  }

  // Reminder fanout — for top-level (non-reply) posts, notify followers who
  // have notifyOn != NONE on this author.
  fanoutNewPost({
    authorId: user.id,
    postId: post.id,
    isReply: false,
  }).catch(() => {});

  return NextResponse.json({ post });
}
