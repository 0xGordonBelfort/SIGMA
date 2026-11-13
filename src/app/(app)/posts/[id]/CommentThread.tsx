"use client";

// Composer + list of comments (replies) for a single post.
// Comments are stored as Posts with parentPostId set, so they render in
// PostCard with their own engagement metrics (you can like, repost, quote a
// comment).
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { PostCard, PostCardData } from "@/components/post/PostCard";

interface CommentThreadProps {
  postId: string;
  currentUser: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  } | null;
  initialComments: PostCardData[];
  /** The post's STORED reply total (its counts.comments — the number its
   *  card shows). The list is block-filtered and visibility-filtered, so an
   *  empty list with replies stored means none can be shown to this viewer,
   *  never that nobody replied. Only a known 0 says "No replies yet";
   *  absent (unknown), the empty list makes no claim either way. */
  totalReplies?: number;
  /** True when the server-rendered first page was full, so the thread may
   *  continue past it — shows "Load more replies". */
  initialHasMore?: boolean;
  /** Set when the post's "who can reply" setting excludes this viewer (the
   *  same rule the comments route enforces). The composer is replaced by a
   *  note instead of letting the send fail with a machine code. */
  replyRestriction?: "FOLLOWERS" | "MENTIONED" | null;
  /** The post author's handle, for the restriction note. */
  authorUsername?: string;
}

/** The comments route's refusal codes → readable copy (the clip sheet's
 *  sendFailureCopy, in this surface's words). Never the raw code. */
function replyFailureCopy(status: number, code: unknown): string {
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

/** A row from GET /api/posts/[id]/comments → the card shape. The route
 *  serves each reply with its media, counts and the viewer's own reaction. */
interface ThreadRow {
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
function rowToCard(r: ThreadRow): PostCardData {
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

export function CommentThread({
  postId,
  currentUser,
  initialComments,
  totalReplies,
  initialHasMore,
  replyRestriction,
  authorUsername,
}: CommentThreadProps) {
  const [comments, setComments] = useState<PostCardData[]>(initialComments);
  const [hasMore, setHasMore] = useState(!!initialHasMore);
  const [lastServerId, setLastServerId] = useState<string | null>(
    initialComments[initialComments.length - 1]?.id ?? null
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  /** Replies this viewer posted on this page. Held apart from the server
   *  pages so they stay at the END of the thread while older pages load
   *  above them, and so the reply count moves without a reload. */
  const [posted, setPosted] = useState<PostCardData[]>([]);
  const [postedHere, setPostedHere] = useState(0);

  async function loadMore() {
    if (loadingMore) return;
    // The keyset cursor is the last row the SERVER served, never a reply this
    // viewer just posted: that one is the newest in the thread, so using it
    // as the anchor would skip every older reply not loaded yet.
    const last = lastServerId;
    if (!last) return;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const res = await fetch(
        `/api/posts/${postId}/comments?cursor=${encodeURIComponent(last)}&limit=100`
      );
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as {
        comments?: ThreadRow[];
        nextCursor?: string | null;
      };
      const rows = (data.comments ?? []).map(rowToCard);
      if (rows.length > 0) setLastServerId(rows[rows.length - 1].id);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...rows.filter((c) => !seen.has(c.id))];
      });
      // A reply posted here that a later page now serves moves into place.
      const served = new Set(rows.map((c) => c.id));
      setPosted((prev) => prev.filter((c) => !served.has(c.id)));
      setHasMore(!!data.nextCursor);
    } catch {
      setLoadMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/posts/${postId}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(replyFailureCopy(res.status, data?.error));

      // Optimistically append — best effort, not full PostCardData (no counts yet)
      const c = data.comment;
      if (c) {
        const newComment: PostCardData = {
          id: c.id,
          body: c.body,
          type: c.type,
          createdAt: new Date(c.createdAt).toISOString(),
          author: { ...c.author, badges: [] },
          media: [],
          counts: { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
          viewer: { liked: false, bookmarked: false, reposted: false },
          parentPostId: postId,
          stream: null,
          quotedPost: null,
        };
        setPosted((prev) => [...prev, newComment]);
        setPostedHere((n) => n + 1);
      }
      setBody("");
    } catch (err) {
      setError(
        err instanceof TypeError
          ? "Not posted — couldn't reach the server. Check your connection."
          : (err as Error).message
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {/* Reply count — the stored total plus what this viewer just posted. */}
      {typeof totalReplies === "number" && totalReplies + postedHere > 0 && (
        <div className="px-4 py-2 border-b border-ink-600 text-xs font-semibold text-ink-400">
          {totalReplies + postedHere}{" "}
          {totalReplies + postedHere === 1 ? "reply" : "replies"}
        </div>
      )}

      {/* Composer — replaced by a note when the post's "who can reply"
          setting excludes this viewer. */}
      {currentUser && replyRestriction && (
        <div className="px-4 py-3 border-b border-ink-600 text-sm text-ink-400">
          {replyRestriction === "FOLLOWERS"
            ? `Only people ${authorUsername ? `@${authorUsername}` : "the author"} follows can reply.`
            : `Only people ${authorUsername ? `@${authorUsername}` : "the author"} mentioned can reply.`}
        </div>
      )}
      {currentUser && !replyRestriction && (
        <form
          onSubmit={submit}
          className="px-4 py-3 border-b border-ink-600 flex gap-3"
        >
          <Avatar
            src={currentUser.avatarUrl}
            alt={currentUser.username}
            size={40}
          />
          <div className="flex-1 min-w-0">
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Post your reply"
              rows={2}
              maxLength={500}
              className="w-full bg-transparent text-white text-base placeholder:text-ink-400 focus:outline-none resize-none"
            />
            <div className="flex items-center justify-between mt-1">
              <span className="text-xs text-ink-400">
                {body.length}/500
              </span>
              <Button
                size="sm"
                type="submit"
                disabled={!body.trim() || submitting}
              >
                {submitting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  "Reply"
                )}
              </Button>
            </div>
            {error && (
              <p className="mt-1 text-xs text-red-400">{error}</p>
            )}
          </div>
        </form>
      )}

      {/* Comments */}
      {comments.length + posted.length === 0 ? (
        <div className="px-6 py-12 text-center text-ink-400">
          {totalReplies === 0 ? "No replies yet. Be the first." : "No replies to show."}
        </div>
      ) : (
        <div>
          {[...comments, ...posted].map((c) => (
            // viewerUserId is what namespaces the 60-minute heart-reward
            // cooldown key (sigma:heart:post:<viewerId>:<postId>). Every other
            // PostCard mount threads it; without it replies fell back to the
            // UNSCOPED key, so two accounts in one browser shared one window.
            <PostCard key={c.id} post={c} viewerUserId={currentUser?.id} />
          ))}
          {hasMore && (
            <div className="px-4 py-4 text-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 rounded-full border border-ink-600 px-4 py-1.5 text-[13px] font-semibold text-white transition hover:bg-ink-800 disabled:opacity-60"
              >
                {loadingMore && <Loader2 size={14} className="animate-spin" />}
                {loadMoreFailed ? "Couldn't load — try again" : "Load more replies"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
