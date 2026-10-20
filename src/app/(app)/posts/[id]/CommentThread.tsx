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
}

export function CommentThread({
  postId,
  currentUser,
  initialComments,
  totalReplies,
}: CommentThreadProps) {
  const [comments, setComments] = useState<PostCardData[]>(initialComments);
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
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to comment");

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
          stream: null,
          quotedPost: null,
        };
        setComments((prev) => [...prev, newComment]);
      }
      setBody("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {/* Composer */}
      {currentUser && (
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
      {comments.length === 0 ? (
        <div className="px-6 py-12 text-center text-ink-400">
          {totalReplies === 0 ? "No replies yet. Be the first." : "No replies to show."}
        </div>
      ) : (
        <div>
          {comments.map((c) => (
            // viewerUserId is what namespaces the 60-minute heart-reward
            // cooldown key (sigma:heart:post:<viewerId>:<postId>). Every other
            // PostCard mount threads it; without it replies fell back to the
            // UNSCOPED key, so two accounts in one browser shared one window.
            <PostCard key={c.id} post={c} viewerUserId={currentUser?.id} />
          ))}
        </div>
      )}
    </div>
  );
}
