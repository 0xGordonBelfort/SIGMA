// List + create comments on a post. Comments are modeled as Posts with parentPostId set.
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { MENTION_RE } from "@/lib/notifications";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { createNotification, fanoutMentions, fanoutNewPost } from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { resolvePostGates } from "@/lib/creatorSubs";
import { replyRestrictionFor } from "@/lib/replyAudience";
import {
  blockedAuthorIdsFor,
  viewerMayOpenPost,
  viewerMaySeePostsOf,
  visibleAuthorWhere,
} from "@/lib/posts";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  // Cursor pagination. Without it a thread past the page size silently
  // truncated: the extra replies existed in the DB and counted toward the
  // reply count on the card, but nothing could ever render them.
  //
  // Unlike the timestamp cursors elsewhere (/api/posts/following et al.)
  // this one is the id of the last reply served, resolved to that row's
  // (createdAt, id) and applied as an explicit keyset below. Replies are
  // ordered ASCENDING, so a `createdAt > cursor` window would drop every
  // reply sharing the boundary row's millisecond — exactly the truncation
  // this is fixing, just moved to the page seam. The `id` tiebreak in the
  // orderBy is what makes that keyset exact.
  //
  // Not Prisma's native `cursor` + `skip: 1`: that skip assumes the cursor
  // row is the first row of the filtered result, and it stops being one the
  // moment the viewer blocks its author (block a reply's author, then Load
  // more) — the skip then silently drops the next VISIBLE reply instead.
  // The keyset excludes the anchor by position, whatever the filter says.
  // The thread is part of the post: a viewer who may not open the post
  // (a protected author they don't follow, or a Block either way) gets the
  // same 404 the permalink and GET /api/posts/[id] give — never its replies.
  const parent = await prisma.post.findUnique({
    where: { id },
    select: { authorId: true, replyAudience: true, body: true },
  });
  const viewer = await getCurrentUser().catch(() => null);
  if (!parent || !(await viewerMayOpenPost(parent.authorId, viewer?.id ?? null))) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  const rawLimit = Number(url.searchParams.get("limit") ?? 100);
  const limit = Math.min(
    100,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 100)
  );

  // A cursor naming a row outside this thread would anchor the keyset at a
  // foreign timestamp and serve an arbitrary slice, so reject it up front
  // rather than returning a plausible-looking wrong page.
  let anchor: { id: string; createdAt: Date } | null = null;
  if (cursor) {
    const row = await prisma.post.findUnique({
      where: { id: cursor },
      select: { id: true, parentPostId: true, createdAt: true },
    });
    if (!row || row.parentPostId !== id) {
      return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
    }
    anchor = { id: row.id, createdAt: row.createdAt };
  }

  // ── A REPLY IS THE PROTECTED AUTHOR'S CONTENT TOO ──
  // This served every reply on a thread to anyone, signed out included, while
  // the profile Replies tab hides those same rows from that viewer and
  // GET /api/posts/[id] answers 404 for them. Same rule as the feeds, applied
  // as a query filter; the viewer is resolved before the fetch so a signed-in
  // reader still sees their own replies. The `where` declares no OR of its
  // own, so the spread is safe (see visibleAuthorWhere's contract).
  // Resolved once and reused by the subscriber redaction below — this used to
  // be read after the fetch, which is why the gate could not use it.

  // ── NOR A REPLY FROM SOMEONE ON THE OTHER SIDE OF A BLOCK ──
  // The feeds already drop authors in a Block relation with the viewer, in
  // either direction (blockedAuthorIdsFor); the thread served them anyway.
  // Same helper, same `authorId: { notIn }` the feeds AND next to
  // visibleAuthorWhere — a top-level key, so the helper's OR stays the only
  // OR at this level (the keyset's OR is nested inside AND). Signed-out
  // readers have no blocks and skip the lookup. Reply COUNTS stay the stored
  // totals (`_count.replies` on every card, this thread's parent included):
  // a viewer with blocks can see fewer rows than the count says, by design —
  // the count is not recomputed per viewer.
  const blockedAuthorIds = viewer ? await blockedAuthorIdsFor(viewer.id) : [];
  const rows = await prisma.post.findMany({
    where: {
      parentPostId: id,
      ...visibleAuthorWhere(viewer?.id ?? null),
      ...(blockedAuthorIds.length
        ? { authorId: { notIn: blockedAuthorIds } }
        : {}),
      ...(anchor
        ? {
            AND: [
              {
                OR: [
                  { createdAt: { gt: anchor.createdAt } },
                  { createdAt: anchor.createdAt, id: { gt: anchor.id } },
                ],
              },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      author: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      // Each reply is a Post with its own working like route, so the
      // thread carries what a reply's heart needs (its count and the
      // viewer's own reaction) and what the permalink's "Load more" needs
      // to render a full card (media + the other counts).
      media: { orderBy: { position: "asc" } },
      likes: viewer
        ? { where: { userId: viewer.id }, take: 1, select: { emoji: true } }
        : false,
      _count: {
        select: { likes: true, bookmarks: true, reposts: true, replies: true },
      },
    },
    // Over-fetch by one to learn whether another page exists without a
    // second count query.
    take: limit + 1,
  });

  const comments = rows.slice(0, limit);
  const last = comments[comments.length - 1];
  const nextCursor = rows.length > limit && last ? last.id : null;

  // Subscriber-only redaction — replies are top-level-PUBLIC by
  // creation rule, but the fetch layer doesn't trust that: any
  // SUBSCRIBERS reply row (e.g. a future backfill) redacts here too.
  const { locked } = await resolvePostGates({
    viewerId: viewer?.id ?? null,
    posts: comments.map((c) => ({ id: c.id, authorId: c.authorId })),
  });
  return NextResponse.json({
    comments: comments.map((c) =>
      // A locked reply leaks nothing content-wise: body AND media go.
      locked.has(c.id) ? { ...c, body: null, media: [], gated: true } : c
    ),
    nextCursor,
    // With the first page: whether the author's "who can reply" setting leaves
    // this reader out, for a thread that opens without the page's own read.
    ...(cursor ? {} : { replyRestriction: await replyRestrictionFor(parent, viewer) }),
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
  const gate = await rateLimit(`comment:${me.id}`, SOCIAL_LIMITS.comment);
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
  // ── AND YOU MAY NOT REPLY INTO A THREAD YOU MAY NOT READ ──
  // Existence was the only check, so a stranger could write into a protected
  // account's thread and ring its author — and the 200-vs-404 split doubled as
  // an existence oracle for post ids GET /api/posts/[id] refuses. Same guard
  // and the same not-found shape POST /api/posts uses for quote creation, so a
  // refusal stays indistinguishable from a deleted row.
  if (!(await viewerMaySeePostsOf(parent.authorId, me.id))) {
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

  // Notifications must outlive the response: un-awaited, a serverless
  // function frozen after the response drops them silently (follow/route.ts
  // documents the same bug). The single REPLY bell is awaited; the mention
  // and follower fan-outs run in after(), which keeps the invocation alive
  // without holding the reply's response. None of them can fail the reply.
  //
  // Notify the parent post's author that someone replied to them.
  await createNotification({
    recipientId: parent.authorId,
    actorId: me.id,
    type: "REPLY",
    postId: comment.id,
  }).catch(() => {});

  // Captured as consts: `me` / `body` are `let`s, which a closure cannot
  // see narrowed.
  const actorId = me.id;
  const replyBody = body;
  const parentAuthorId = parent.authorId;
  const replyId = comment.id;
  after(async () => {
    // @-mention fanout — everyone named in the reply gets a MENTION bell
    // (pref-gated inside createNotification). The parent author is
    // excluded: they were just rung with the richer REPLY above.
    await fanoutMentions({
      actorId,
      postId: replyId,
      body: replyBody,
      excludeIds: [parentAuthorId],
    }).catch(() => {});

    // Followers who chose "Posts and replies" for this author hear about the
    // reply too (fanoutNewPost's isReply audience is POSTS_AND_REPLIES only).
    await fanoutNewPost({
      authorId: actorId,
      postId: replyId,
      isReply: true,
      excludeIds: [parentAuthorId],
    }).catch(() => {});
  });

  return NextResponse.json({ comment });
}
