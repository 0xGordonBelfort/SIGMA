// What a reply is made of and why one is refused: the post page's thread on a
// desktop (posts/[id]/CommentThread) and on a phone (post/phone) both read it
// here. Client-safe.

import type { PostCardData } from "@/components/post/PostCard";
import type { ReplyRestriction } from "@/lib/replyAudience";

/** The comments route's refusal codes → readable copy (the clip sheet's
 *  sendFailureCopy, in this surface's words). Never the raw code. */
export function replyFailureCopy(status: number, code: unknown): string {
  if (status === 401) return "Not posted — sign in to reply.";
  if (status === 429 || code === "RATE_LIMITED")
    return "Not posted — you're replying too fast. Try again in a moment.";
  if (code === "BLOCKED") return "Not posted — you can't reply to this post.";
  if (code === "REPLIES_RESTRICTED_TO_FOLLOWS")
    return "Not posted — only people the author follows can reply.";
  if (code === "REPLIES_RESTRICTED_TO_MENTIONED")
    return "Not posted — only people the author mentioned can reply.";
  if (status === 404 || code === "PARENT_NOT_FOUND")
    return "Not posted — this post is no longer available.";
  if (code === "INVALID_BODY")
    return "Not posted — replies are 1 to 500 characters.";
  return "Not posted — something went wrong. Try again.";
}

/** A reply that never reached the server. */
export const REPLY_UNSENT = "Not posted — couldn't reach the server. Check your connection.";

/** The longest a reply may be (the route's own limit). */
export const REPLY_MAX = 500;

/** Said where the reply box would be, to somebody the author's "who can reply"
 *  setting leaves out. */
export function replyRestrictionNote(restriction: ReplyRestriction, authorUsername?: string): string {
  const who = authorUsername ? `@${authorUsername}` : "the author";
  return restriction === "FOLLOWERS"
    ? `Only people ${who} follows can reply.`
    : `Only people ${who} mentioned can reply.`;
}

/** A row from GET /api/posts/[id]/comments → the card shape. The route
 *  serves each reply with its media, counts and the viewer's own reaction. */
export interface ThreadRow {
  id: string;
  body: string | null;
  type: PostCardData["type"];
  createdAt: string;
  parentPostId?: string | null;
  gated?: boolean;
  author: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  media?: PostCardData["media"];
  likes?: { emoji: string }[];
  _count?: { likes: number; replies: number; reposts: number; bookmarks: number };
  replyAudience?: PostCardData["replyAudience"];
  contentDisclosure?: PostCardData["contentDisclosure"];
  promotionalLabel?: boolean;
  editedAt?: string | null;
}

export function rowToCard(r: ThreadRow): PostCardData {
  const mine = r.likes?.[0];
  return {
    id: r.id,
    body: r.body,
    type: r.type,
    createdAt: new Date(r.createdAt).toISOString(),
    author: { ...r.author, badges: [] },
    media: r.media ?? [],
    counts: {
      likes: r._count?.likes ?? 0,
      comments: r._count?.replies ?? 0,
      bookmarks: r._count?.bookmarks ?? 0,
      reposts: r._count?.reposts ?? 0,
    },
    viewer: {
      liked: !!mine,
      bookmarked: false,
      reposted: false,
      reactionEmoji: mine?.emoji ?? null,
    },
    parentPostId: r.parentPostId ?? null,
    replyAudience: r.replyAudience,
    contentDisclosure: r.contentDisclosure,
    promotionalLabel: r.promotionalLabel,
    editedAt: r.editedAt ?? null,
    gated: !!r.gated,
    stream: null,
    quotedPost: null,
  };
}
