// reelClipShape — the wire row every Clips reel is built from, and the ONE
// shaper that turns it into the MockClip VM the reel speaks.
//
// Three surfaces render the same reel (ClipReel in
// src/components/post/ClipViewerModal.tsx): the /clips route shapes on the
// server, the nav Clips modal and the dock's Clips module shape in the
// browser from GET /api/clips. They used to carry two copies of this shaper
// and the copies drifted — /clips lost postId (every heart there lit up and
// persisted nothing) and both started every count at 0 with the viewer's
// own earlier like/repost/bookmark showing as off. Both now read the same
// row (src/lib/clips/reelClips.ts builds it) through this function.
//
// Client-safe on purpose: no prisma, no server-only import.

import type { MockClip } from "@/lib/mock-content";

/** One reel row as src/lib/clips/reelClips.ts serves it — the /clips page
 *  reads it directly and GET /api/clips returns it as JSON. */
export interface ReelClipRow {
  id: string;
  title: string;
  description: string | null;
  videoUrl: string;
  thumbnailUrl: string | null;
  durationSec: number | null;
  views: number;
  /** ISO timestamp. */
  createdAt: string;
  /** Render lifecycle (PENDING → RENDERING → READY | FAILED); null = plain
   *  upload. Until READY the videoUrl is the un-encoded master. */
  renderStatus: string | null;
  /** Backing timeline Post — the clip's engagement target (heart / repost /
   *  bookmark / quote all run through the Post routes against it). Null for
   *  clips created before the backing-post rollout (and seeded rows) until
   *  scripts/backfill-clip-posts.ts runs: those clips are read-only. */
  postId: string | null;
  author: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  /** Public aggregates on the backing Post; null when there is none.
   *  `replies` is its comment thread (what the clip comment sheet lists). */
  counts: {
    likes: number;
    reposts: number;
    bookmarks: number;
    replies: number;
  } | null;
  /** The signed-in viewer's OWN rows on the backing Post; null when signed
   *  out or when there is no backing Post. `liked` is the viewer's ❤️ only
   *  — another reaction emoji (👎, 😡 …) leaves the reel's heart unlit. */
  viewer: { liked: boolean; reposted: boolean; bookmarked: boolean } | null;
}

/** Demo-reel fixture ids are "c_<n>" (MOCK_CLIPS, demoReelClips). A real
 *  Clip id is a cuid, which never contains an underscore, so the two cannot
 *  collide — the same discriminator PostCard's FIXTURE_POST_ID_PREFIXES and
 *  Clip Studio's isDemoContentId use. */
export function isFixtureClipId(id: string): boolean {
  return /^c_\d+$/.test(id);
}

function relTime(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.floor(h / 24);
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

/** Row → MockClip. `demo` is the viewer's switch (only the stock-poster
 *  seam reads it). */
export function shapeReelClip(row: ReelClipRow, demo: boolean): MockClip {
  return {
    id: row.id,
    postId: row.postId ?? undefined,
    title: row.title,
    // A real clip with no thumbnail used to fall back to a RANDOM Lorem
    // Picsum stock photo, presented as that clip's own poster frame. Demo
    // seam only — with the viewer's switch off the player renders its own
    // poster from the video instead of showing unrelated stock imagery.
    thumbnailUrl:
      row.thumbnailUrl ??
      (demo ? `https://picsum.photos/seed/clip-${row.id}/640/360` : null),
    videoUrl: row.videoUrl,
    durationSec: row.durationSec ?? 0,
    views: row.views,
    // Real counts off the backing Post. A Post-less clip leaves reposts /
    // bookmarks undefined — the rail renders it read-only, never a number.
    likes: row.counts?.likes ?? 0,
    reposts: row.counts?.reposts,
    bookmarks: row.counts?.bookmarks,
    // The backing Post's real reply count — the comment sheet lists that
    // same thread (GET /api/posts/[id]/comments) and posts into it. A
    // Post-less clip leaves it undefined, so the rail shows the "Comment"
    // label rather than a 0 it cannot vouch for.
    comments: row.counts?.replies,
    viewer: row.viewer ?? undefined,
    authorUsername: row.author.username,
    authorDisplayName: row.author.displayName ?? row.author.username,
    authorAvatarUrl: row.author.avatarUrl ?? "",
    postedRel: relTime(row.createdAt),
    renderStatus: row.renderStatus,
  };
}
