// Why a repost / quote of a POST was refused, in the user's terms. Mirrors
// the branches of POST /api/posts/[id]/repost and the quotedPostId path of
// POST /api/posts, which answer the same refusals the same way:
//
//   403 BLOCKED    — a block in either direction between the viewer and the
//                    post's author. Retrying can never succeed, so the copy
//                    never says "try again".
//   404 NOT_FOUND  — the post is gone, OR it belongs to a protected account
//                    the viewer may not read. The server keeps those two
//                    indistinguishable on purpose; so does the copy.
//
// Used by PostCard's ⇄, the clip viewer's ⇄ and Quote clip, and
// CreatePostModal's quote submit. A token Q-card (quotedLaunchMint) has its
// own mapper in useTokenQuote — no block applies to it.

export type RepostSubject = "post" | "clip";

export const REPOST_BLOCKED_MESSAGE = "You can't repost this post.";
export const QUOTE_BLOCKED_MESSAGE = "You can't quote this post.";

const gone = (subject: RepostSubject) =>
  `That ${subject} is no longer available.`;

/** A refused ⇄ (POST) or un-repost (DELETE, `undo`). */
export function repostFailureMessage(
  status: number,
  code?: unknown,
  { undo = false, subject = "post" }: { undo?: boolean; subject?: RepostSubject } = {}
): string {
  if (code === "BLOCKED")
    return subject === "post" ? REPOST_BLOCKED_MESSAGE : `You can't repost this ${subject}.`;
  if (status === 404) return gone(subject);
  if (status === 401) return undo ? "Sign in to undo a repost." : "Sign in to repost.";
  if (status === 429) return "Slow down — try again in a moment.";
  return undo ? "Couldn't undo the repost — try again." : "Couldn't repost — try again.";
}

/** A refused quote (POST /api/posts with quotedPostId). */
export function quoteFailureMessage(
  status: number,
  code?: unknown,
  { subject = "post" }: { subject?: RepostSubject } = {}
): string {
  if (code === "BLOCKED")
    return subject === "post" ? QUOTE_BLOCKED_MESSAGE : `You can't quote this ${subject}.`;
  if (status === 404) return gone(subject);
  if (status === 401) return "Sign in to quote.";
  if (status === 429) return "Slow down — try again in a moment.";
  if (code === "INVALID_BODY") return "That quote couldn't be sent — check the caption.";
  return "Couldn't post the quote — try again.";
}
