import "server-only";

// What somebody posted, a page at a time, for the phone's profile: their own
// posts and the ones they reposted, newest first, or their theses alone. The
// desktop's page has its own copy of the first (app/(app)/profile/[username]).
//
// ⚠️ ASK FIRST. Whether this reader may see these posts at all is
// `viewerMayOpenPost`, and the route asks it before it comes here. What somebody
// reposted was written by others, so here each of those answers to its own
// author's rules: no protected account's, and nobody's with a block between them
// and the reader.

import { blockedAuthorIdsFor, feedPostInclude, shapePosts, visibleAuthorWhere, type ShapedFeedPost } from "@/lib/posts";
import { prisma } from "@/lib/prisma";

const PAGE = 20;

export interface PostsPage {
  /** `at` is when it got on their page: a repost, when it was reposted. */
  posts: { at: string; post: ShapedFeedPost }[];
  /** Handed back as `before`, the page after this one. Null at the end. */
  next: string | null;
}

export async function readPosts({
  user,
  me,
  demo,
  before,
  thesesOnly,
}: {
  user: { id: string; username: string; displayName: string | null };
  me: { id: string };
  demo: boolean;
  before: Date | null;
  thesesOnly: boolean;
}): Promise<PostsPage> {
  const older = before ? { createdAt: { lt: before } } : {};
  const newest = { orderBy: { createdAt: "desc" as const }, take: PAGE + 1 };
  const own = await prisma.post.findMany({
    where: { authorId: user.id, parentPostId: null, ...older, ...(thesesOnly ? { thesis: { is: { assetClass: { not: null } } } } : {}) },
    include: feedPostInclude(me.id),
    ...newest,
  });
  const hidden = thesesOnly ? [] : await blockedAuthorIdsFor(me.id);
  const reposts = thesesOnly
    ? []
    : await prisma.repost.findMany({
        where: {
          userId: user.id,
          ...older,
          // One of their own is on the page as itself.
          post: { parentPostId: null, ...visibleAuthorWhere(me.id), authorId: { notIn: [user.id, ...hidden] } },
        },
        include: { post: { include: feedPostInclude(me.id) } },
        ...newest,
      });
  const all = [
    ...own.map((row) => ({ at: row.createdAt, row, again: false })),
    ...reposts.map((r) => ({ at: r.createdAt, row: r.post, again: true })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const page = all.slice(0, PAGE);
  const shaped = new Map((await shapePosts(page.map((e) => e.row), me, demo)).map((p) => [p.id, p]));
  const repostedBy = { id: user.id, username: user.username, displayName: user.displayName };
  return {
    posts: page.flatMap(({ at, row, again }) => {
      const post = shaped.get(row.id);
      return post ? [{ at: at.toISOString(), post: again ? { ...post, repostedBy } : post }] : [];
    }),
    next: all.length > PAGE ? page[page.length - 1].at.toISOString() : null,
  };
}
