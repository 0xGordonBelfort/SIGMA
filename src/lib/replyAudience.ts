import "server-only";

// Whether a post's "who can reply" setting leaves this viewer out: the same
// rule POST /api/posts/[id]/comments enforces (the author always may; FOLLOWERS
// = people the author follows; MENTIONED = handles @-named in the post, parsed
// with the fan-out's own MENTION_RE). Resolved before anybody writes, so the
// reply box is not offered to somebody the route would refuse.

import { MENTION_RE } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";

export type ReplyRestriction = "FOLLOWERS" | "MENTIONED";

export async function replyRestrictionFor(
  post: { authorId: string; replyAudience: string | null; body: string | null },
  me: { id: string; username: string } | null
): Promise<ReplyRestriction | null> {
  if (!me || me.id === post.authorId) return null;
  if (post.replyAudience === "FOLLOWERS") {
    const followedByAuthor = await prisma.follow
      .findUnique({
        where: {
          followerId_followingId: { followerId: post.authorId, followingId: me.id },
        },
        select: { followerId: true },
      })
      .catch(() => null);
    return followedByAuthor ? null : "FOLLOWERS";
  }
  if (post.replyAudience === "MENTIONED") {
    const mentioned = new Set([...(post.body ?? "").matchAll(MENTION_RE)].map((m) => m[1].toLowerCase()));
    return mentioned.has(me.username.toLowerCase()) ? null : "MENTIONED";
  }
  return null;
}
