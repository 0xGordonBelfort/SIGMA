import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  blockedAuthorIdsFor,
  shapePosts,
  viewerMayOpenPost,
  viewerMaySeePostsOf,
  visibleAuthorWhere,
} from "@/lib/posts";
import { getDemoMode } from "@/lib/demoModeServer";
import { replyRestrictionFor } from "@/lib/replyAudience";
import { PostView } from "./PostView";

export const dynamic = "force-dynamic";

/** Replies rendered server-side; the thread's "Load more" walks the rest
 *  through GET /api/posts/[id]/comments. */
const SSR_REPLIES = 200;

export default async function PostDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [me, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);

  // The main post + its replies (with counts + viewer state). Neither query
  // reads the other's result, so they go out together rather than as two
  // sequential round trips — a miss just leaves the reply list unused.
  const [postRow, commentRows] = await Promise.all([
    prisma.post.findUnique({
      where: { id },
      include: {
        author: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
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
    }),
    // The page gates the TOP post with viewerMaySeePostsOf; the thread needs
    // the same rule, or a protected account's replies render to a viewer the
    // by-id route would refuse. Query-shaped twin, same as the comments API.
    // And the comments API's Block filter too: replies from anyone in a Block
    // relation with the viewer (either direction) are left out of the SSR
    // thread, while the reply count stays the stored total (see GET
    // /api/posts/[id]/comments). The block lookup chains onto this branch
    // only, so the top-post read still goes out alongside it.
    (me ? blockedAuthorIdsFor(me.id) : Promise.resolve<string[]>([])).then(
      (blockedAuthorIds) =>
        prisma.post.findMany({
          where: {
            parentPostId: id,
            ...visibleAuthorWhere(me?.id ?? null),
            ...(blockedAuthorIds.length
              ? { authorId: { notIn: blockedAuthorIds } }
              : {}),
          },
          orderBy: { createdAt: "asc" },
          take: SSR_REPLIES,
          include: {
            author: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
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
        })
    ),
  ]);
  if (!postRow) notFound();

  // Protected-account gate — the human-visible half of the same rule
  // GET /api/posts/[id] applies. Closing the JSON route while leaving
  // the permalink page open would gate nothing: this page is server-
  // rendered, so the post body ships inside the HTML. The whole page
  // 404s rather than showing a locked card, because unlike the profile
  // page there is no public header here worth keeping.
  // …and blocks: a viewer in a Block relation with the author (either way)
  // gets the same 404 — seeing a blocked person's post defeats the block.
  if (!(await viewerMayOpenPost(postRow.authorId, me?.id ?? null))) {
    notFound();
  }

  // One shapePosts pass covers the post + every reply, so the batched
  // stream/quoted-post/badge/reaction lookups inside run once, not twice.
  // Replies are shaped too so each shows its own engagement counts.
  const [shapedTop, ...shapedComments] = await shapePosts(
    [postRow, ...commentRows],
    me,
    demo
  );

  // Who may reply: resolved here so the composer is not offered to a viewer
  // the route would refuse with a machine code.
  const replyRestriction = await replyRestrictionFor(postRow, me);

  return (
    <PostView
      post={shapedTop}
      currentUser={
        me
          ? {
              id: me.id,
              username: me.username,
              displayName: me.displayName,
              avatarUrl: me.avatarUrl,
            }
          : null
      }
      replies={shapedComments}
      // A full first page means the thread may continue past it.
      hasMore={commentRows.length === SSR_REPLIES}
      replyRestriction={replyRestriction}
    />
  );
}
