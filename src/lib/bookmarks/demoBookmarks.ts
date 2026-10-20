// /bookmarks — the demo switch's fixture layer.
//
// Bookmarks are rows in the frozen Bookmark table, so on a demo build the page
// is always the empty state ("You haven't bookmarked any posts yet") no matter
// how populated the rest of the app looks. This module hands the page a small
// saved-posts shelf drawn from the CANONICAL feed fixtures in
// src/lib/mock-content.ts — the same posts, the same eight personas, the same
// engagement counts the For You and Trending surfaces already show.
//
// Takes a REQUIRED `demo` (the viewer's switch) and returns [] when it is
// false, so with the switch off the page renders the honest empty state
// exactly as it does today.
//
// ── WHY THE IDS ARE REWRITTEN ────────────────────────────────────────────
// PostCard treats a post as a local-only fixture (no engagement POSTs) when
// its id starts with "__fake_" or "p_fy_" — see the isFixturePost seam in
// PostCard.tsx. MOCK_FOR_YOU_POSTS ids already match ("p_fy_…"); the Trending
// picks do NOT ("p_tr_…"), and would fire /api/posts/p_tr_3/like, 404, and
// visibly roll the heart back. So the trending picks are re-issued under a
// "__fake_bm_" id, which the same guard catches. Nothing else about the post
// changes.

import { MOCK_FOR_YOU_POSTS, MOCK_TRENDING_POSTS } from "@/lib/mock-content";
import type { PostCardData } from "@/components/post/PostCard";

/** Ids of the For You posts the demo viewer has saved, in save order
 *  (newest first — the ordering the real query returns). */
const SAVED_FOR_YOU = ["p_fy_3", "p_fy_8", "p_fy_5", "p_fy_1", "p_fy_6"];

/** Trending posts the demo viewer has saved. Re-issued under "__fake_bm_"
 *  ids (see the header note) so their hearts/bookmarks stay local-only. */
const SAVED_TRENDING = ["p_tr_1", "p_tr_3"];

function asBookmarked(p: PostCardData, id: string): PostCardData {
  return {
    ...p,
    id,
    bookmarked: true,
    viewer: {
      liked: p.viewer?.liked ?? false,
      reposted: p.viewer?.reposted ?? false,
      reactionEmoji: p.viewer?.reactionEmoji ?? null,
      // It's in the viewer's bookmarks, so the bookmark control must read
      // as ON — a saved post whose save button looks un-saved is the kind
      // of detail that reads as broken on a projector.
      bookmarked: true,
    },
  };
}

/**
 * The demo viewer's saved posts, newest save first. EMPTY unless `demo`.
 *
 * Every author is one of the eight canonical personas, because the posts are
 * the canonical posts — nothing is authored here.
 */
export function demoBookmarkedPosts(demo: boolean): PostCardData[] {
  if (!demo) return [];

  const fromForYou = SAVED_FOR_YOU.flatMap((id) => {
    const p = MOCK_FOR_YOU_POSTS.find((x) => x.id === id);
    return p ? [asBookmarked(p, p.id)] : [];
  });

  const fromTrending = SAVED_TRENDING.flatMap((id) => {
    const p = MOCK_TRENDING_POSTS.find((x) => x.id === id);
    return p ? [asBookmarked(p, `__fake_bm_${p.id}`)] : [];
  });

  // Interleave so the shelf isn't "all of one feed then all of the other".
  return [
    fromForYou[0],
    fromTrending[0],
    fromForYou[1],
    fromForYou[2],
    fromTrending[1],
    fromForYou[3],
    fromForYou[4],
  ].filter((p): p is PostCardData => !!p);
}
