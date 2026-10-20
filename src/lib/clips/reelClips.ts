// reelClips — the ONE server read behind every Clips reel.
//
// The /clips route (server-rendered) and GET /api/clips (the nav Clips modal
// and the dock's Clips module) render the same reel, and they used to keep
// two copies of this query. The copies drifted: /clips stopped selecting
// postId, so every heart / repost / bookmark there lit up and wrote nothing,
// and neither copy selected the backing Post's counts or the viewer's own
// engagement, so counts started at 0 and an earlier like showed as off (and
// took two taps to undo). One select, one flattening, both callers; the
// VM shaping that follows is src/lib/clips/reelClipShape.ts.
//
// ── THE VIEWER CAN ONLY NARROW THE REEL ──
// The reel is a discovery surface, so it takes the strict protected-account
// reading — `author.isPrivate = false`, applied to the Clip's own author
// because a clip's postId is nullable and a post-side filter cannot reach it.
// A signed-in viewer additionally loses every author on either side of a
// Block with them — the same two-way `blockedAuthorIdsFor` rule GET
// /api/posts?type=clips applies, so the feed's Clips tab and this reel never
// disagree and the reel is no way around a block. Beyond that, `viewerId`
// only selects THAT viewer's own Like / Repost / Bookmark rows on each clip's
// backing Post. Nothing about the viewer ever widens what is listed, and
// counts are public aggregates, so an anonymous read (viewerId null) is safe.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { blockedAuthorIdsFor } from "@/lib/posts";
import type { ReelClipRow } from "@/lib/clips/reelClipShape";

const REEL_SIZE = 30;

function reelClipSelect(viewerId: string | null) {
  // At most one row each, and only the viewer's — presence is all the rail
  // needs for a repost / bookmark (the same take-1 rule feedPostInclude uses
  // for the feeds).
  const mine = viewerId
    ? { where: { userId: viewerId }, take: 1, select: { id: true } }
    : (false as const);
  // A Like row is ONE reaction per viewer per post, any of the like route's
  // emojis — so its emoji comes along: the reel's rail is a heart, and only
  // a ❤️ may light it (PostCard shows the same row's actual emoji).
  const myReaction = viewerId
    ? { where: { userId: viewerId }, take: 1, select: { emoji: true } }
    : (false as const);
  return {
    id: true,
    title: true,
    description: true,
    videoUrl: true,
    thumbnailUrl: true,
    durationSec: true,
    views: true,
    createdAt: true,
    // Render lifecycle (PENDING → RENDERING → READY | FAILED; null = plain
    // upload) — until READY, videoUrl is still the un-encoded master, so the
    // reel badges the clip as still rendering.
    renderStatus: true,
    // Backing Post — the engagement target the rail writes against.
    postId: true,
    author: { select: { username: true, displayName: true, avatarUrl: true } },
    post: {
      select: {
        // `replies` is the Post's comment thread — the clip comment sheet
        // lists it through GET /api/posts/[id]/comments, so the rail's
        // Comment count is the same real number PostCard shows.
        _count: {
          select: { likes: true, reposts: true, bookmarks: true, replies: true },
        },
        likes: myReaction,
        reposts: mine,
        bookmarks: mine,
      },
    },
  } satisfies Prisma.ClipSelect;
}

const has = (rows: unknown): boolean => Array.isArray(rows) && rows.length > 0;

/** The heart is lit only by the viewer's own ❤️ — a 👎 or 😡 reaction on
 *  the backing Post is a reaction, not a like, and must not read as one (a
 *  tap on a falsely lit heart would DELETE that reaction). */
const HEART = "❤️";
const heartedBy = (rows: unknown): boolean =>
  Array.isArray(rows) &&
  (rows[0] as { emoji?: unknown } | undefined)?.emoji === HEART;

/** The reel: public authors' clips, most-viewed first, each with its
 *  backing Post's counts and `viewerId`'s own engagement on it. */
export async function readReelClips(
  viewerId: string | null
): Promise<ReelClipRow[]> {
  // Two-way: authors the viewer blocked AND authors who blocked the viewer.
  // Only ever narrows the list (Clip.authorId is non-null, so `notIn` drops
  // no unrelated rows).
  const blocked = viewerId ? await blockedAuthorIdsFor(viewerId) : [];
  const rows = await prisma.clip.findMany({
    where: {
      author: { isPrivate: false },
      ...(blocked.length ? { authorId: { notIn: blocked } } : {}),
    },
    // Explicit select — a bare findMany would ship every scalar, including
    // editPayload render jobs (up to 64KB per clip), and hard-couple the
    // reel to schema/DB column parity (the /clips page 500'd once when a
    // sibling branch's `db push` dropped the render columns, 2026-07-16).
    select: reelClipSelect(viewerId),
    orderBy: [{ views: "desc" }, { createdAt: "desc" }],
    take: REEL_SIZE,
  });
  return rows.map((c) => ({
    id: c.id,
    title: c.title,
    description: c.description,
    videoUrl: c.videoUrl,
    thumbnailUrl: c.thumbnailUrl,
    durationSec: c.durationSec,
    views: c.views,
    createdAt: c.createdAt.toISOString(),
    renderStatus: c.renderStatus,
    // Only a clip whose Post row actually came back is engageable.
    postId: c.post ? c.postId : null,
    author: c.author,
    counts: c.post
      ? {
          // Every reaction, not ❤️ alone — the like route's POST / DELETE
          // answer the same all-reactions count and the rail reconciles to
          // it, so a heart-only number here would jump on the first tap.
          likes: c.post._count.likes,
          reposts: c.post._count.reposts,
          bookmarks: c.post._count.bookmarks,
          replies: c.post._count.replies,
        }
      : null,
    viewer:
      c.post && viewerId
        ? {
            liked: heartedBy(c.post.likes),
            reposted: has(c.post.reposts),
            bookmarked: has(c.post.bookmarks),
          }
        : null,
  }));
}
