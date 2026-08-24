"use client";

// Mobile-only For You feed card. Sleek, immersive, edge-to-edge —
// modeled on Instagram / TikTok feed cards. Desktop continues to use
// the standard <PostCard /> via FeedTabs, this component is wrapped
// in `lg:hidden` and only ever renders on phones.
//
// Layout rules per spec:
//   - Image / video posts → media takes ~78vh of the viewport, edge-
//     to-edge with no side margins; small author chip overlays the
//     top-left and a slim caption sits below.
//   - Pure-text posts → centered, large type, generous whitespace,
//     ~70vh tall block so each post commands the viewport.
//   - Captions + usernames stay small and clean.
//
// Engagement is intentionally minimal here — heart toggle + comment
// link + bookmark. Long-press reaction picker still works because we
// reuse the existing <ReactionButton>.

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import {
  MessageCircle,
  Bookmark,
  BookmarkCheck,
  Repeat2,
  Share,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { ReactionButton } from "@/components/post/ReactionButton";
import type { PostCardData } from "@/components/post/PostCard";
import { cn } from "@/lib/utils";
import { RelativeTime } from "@/components/ui/RelativeTime";

export function MobileFeedCard({ post }: { post: PostCardData }) {
  const initial = post.viewer ?? {
    liked: false,
    bookmarked: !!post.bookmarked,
    reposted: false,
    reactionEmoji: null,
  };
  const initialCounts = post.counts ?? {
    likes: 0,
    comments: 0,
    bookmarks: 0,
    reposts: 0,
  };
  const [liked, setLiked] = useState(initial.liked);
  const [reactionEmoji, setReactionEmoji] = useState<string | null>(
    initial.reactionEmoji ?? (initial.liked ? "❤️" : null)
  );
  const [bookmarked, setBookmarked] = useState(initial.bookmarked);
  const [likeCount, setLikeCount] = useState(initialCounts.likes);

  // The first media item is what we render full-bleed; tap-through to
  // /posts/[id] for the full carousel.
  const primaryMedia = post.media?.[0];
  const hasMedia = !!primaryMedia;
  const isVideo = primaryMedia?.kind === "video";

  // A non-2xx response is a failure the same as a thrown fetch — without the
  // res.ok check a 401/404 leaves the optimistic state applied forever, so the
  // card claims a like the server never recorded.
  async function setReaction(emoji: string) {
    const wasLiked = liked;
    const prev = reactionEmoji;
    setLiked(true);
    setReactionEmoji(emoji);
    if (!wasLiked) setLikeCount((c) => c + 1);
    try {
      const res = await fetch(`/api/posts/${post.id}/like`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ emoji }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setLiked(wasLiked);
      if (!wasLiked) setLikeCount((c) => c - 1);
      setReactionEmoji(prev);
    }
  }
  async function clearReaction() {
    if (!liked) return;
    const prev = reactionEmoji;
    setLiked(false);
    setReactionEmoji(null);
    setLikeCount((c) => c - 1);
    try {
      const res = await fetch(`/api/posts/${post.id}/like`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
    } catch {
      setLiked(true);
      setReactionEmoji(prev);
      setLikeCount((c) => c + 1);
    }
  }
  async function toggleBookmark() {
    const next = !bookmarked;
    setBookmarked(next);
    try {
      const res = await fetch("/api/bookmarks", {
        method: next ? "POST" : "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ postId: post.id }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setBookmarked(!next);
    }
  }

  return (
    <article className="relative w-full bg-ink-900 border-b border-ink-800">
      {hasMedia ? (
        <MediaBlock
          post={post}
          media={primaryMedia}
          isVideo={isVideo}
        />
      ) : (
        <TextBlock post={post} />
      )}

      {/* Engagement strip — flush left edge, tight gap, small icons */}
      <div className="px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <ReactionButton
            liked={liked}
            reactionEmoji={reactionEmoji}
            count={likeCount}
            onSetReaction={(e) => void setReaction(e)}
            onClear={() => void clearReaction()}
          />
          <Link
            href={`/posts/${post.id}`}
            aria-label="Reply"
            className="flex items-center gap-1.5 text-ink-300 hover:text-blue-400 transition"
          >
            <MessageCircle size={20} />
            {initialCounts.comments > 0 && (
              <span className="text-xs">
                {formatCount(initialCounts.comments)}
              </span>
            )}
          </Link>
          <Link
            href={`/posts/${post.id}`}
            aria-label="Repost"
            className="flex items-center gap-1.5 text-ink-300 hover:text-green-400 transition"
          >
            <Repeat2 size={20} />
            {initialCounts.reposts > 0 && (
              <span className="text-xs">
                {formatCount(initialCounts.reposts)}
              </span>
            )}
          </Link>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={toggleBookmark}
            aria-label={bookmarked ? "Remove bookmark" : "Bookmark"}
            className={cn(
              "transition",
              bookmarked ? "text-white" : "text-ink-300 hover:text-white"
            )}
          >
            {bookmarked ? (
              <BookmarkCheck size={20} fill="currentColor" />
            ) : (
              <Bookmark size={20} />
            )}
          </button>
          <Link
            href={`/posts/${post.id}`}
            aria-label="Open post"
            className="text-ink-300 hover:text-white transition"
          >
            <Share size={20} />
          </Link>
        </div>
      </div>

      {/* Caption strip — small, clean. Author + body + timestamp. The
          author handle links to the profile; the post body links to
          the detail page so taps anywhere route to a sensible target. */}
      {!hasMedia ? null : <CaptionStrip post={post} />}
    </article>
  );
}

/* ─── Media block (image or video, ~78vh) ──────────────────────── */

function MediaBlock({
  post,
  media,
  isVideo,
}: {
  post: PostCardData;
  media: PostCardData["media"][number];
  isVideo: boolean;
}) {
  return (
    <div
      className="relative w-full bg-ink-950"
      style={{ height: "78vh" }}
    >
      {isVideo ? (
        <video
          src={media.url}
          poster={media.thumbnailUrl ?? undefined}
          controls
          playsInline
          className="absolute inset-0 w-full h-full object-cover bg-black"
        />
      ) : (
        <Image
          src={media.url}
          alt=""
          fill
          sizes="100vw"
          priority={false}
          className="object-cover"
        />
      )}

      {/* Top-left author chip — overlay so it floats over the media */}
      <div
        className="absolute top-0 inset-x-0 px-4 py-3 pointer-events-none"
        style={{
          background:
            "linear-gradient(to bottom, rgba(0,0,0,0.55), rgba(0,0,0,0))",
        }}
      >
        <Link
          href={`/profile/${post.author.username}`}
          className="pointer-events-auto inline-flex items-center gap-2"
        >
          <Avatar
            src={post.author.avatarUrl}
            alt={post.author.username}
            size={32}
          />
          <span className="inline-flex items-center gap-1 text-[13px] font-bold text-white drop-shadow">
            {post.author.displayName ?? post.author.username}
            {post.author.badges && post.author.badges.length > 0 && (
              <BadgeRow badges={post.author.badges} size={12} />
            )}
          </span>
        </Link>
      </div>

      {/* +N counter when there's more than one media — tells viewers
          to tap through for the full set. */}
      {(post.media?.length ?? 0) > 1 && (
        <span className="absolute top-3 right-3 text-[11px] text-white bg-black/60 border border-ink-400 px-2 py-0.5 rounded-full font-bold">
          +{(post.media?.length ?? 1) - 1}
        </span>
      )}
    </div>
  );
}

/* ─── Caption strip (under media) ──────────────────────────────── */

function CaptionStrip({ post }: { post: PostCardData }) {
  if (!post.body) {
    // Still surface @handle + timestamp even if no caption, so the
    // attribution doesn't disappear once the user scrolls past the
    // overlay.
    return (
      <div className="px-4 pb-4 -mt-1 text-[12px] text-ink-400">
        <Link
          href={`/profile/${post.author.username}`}
          className="font-bold text-white hover:underline"
        >
          @{post.author.username}
        </Link>{" "}
        · <RelativeTime date={post.createdAt} />
      </div>
    );
  }
  return (
    <div className="px-4 pb-4 -mt-1 text-[13px] text-ink-100 leading-relaxed">
      <Link
        href={`/profile/${post.author.username}`}
        className="font-bold text-white hover:underline mr-1.5"
      >
        @{post.author.username}
      </Link>
      <span className="break-words">{post.body}</span>
      <span className="block mt-1 text-[11px] text-ink-400">
        <RelativeTime date={post.createdAt} />
      </span>
    </div>
  );
}

/* ─── Text block (no media) ───────────────────────────────────── */

function TextBlock({ post }: { post: PostCardData }) {
  return (
    <div
      className="relative w-full flex flex-col bg-ink-900"
      style={{ minHeight: "70vh" }}
    >
      {/* Author chip at top — same compact style as the media overlay. */}
      <div className="px-4 pt-4">
        <Link
          href={`/profile/${post.author.username}`}
          className="inline-flex items-center gap-2"
        >
          <Avatar
            src={post.author.avatarUrl}
            alt={post.author.username}
            size={32}
          />
          <span className="inline-flex items-center gap-1 text-[13px] font-bold text-white">
            {post.author.displayName ?? post.author.username}
            {post.author.badges && post.author.badges.length > 0 && (
              <BadgeRow badges={post.author.badges} size={12} />
            )}
            <span className="text-ink-400 font-normal">
              · <RelativeTime date={post.createdAt} />
            </span>
          </span>
        </Link>
      </div>

      {/* Big centered text — the post IS the centerpiece. Smaller bodies
          get larger type since they don't need to wrap; longer bodies
          drop a notch so the line height stays readable. */}
      <div className="flex-1 flex items-center justify-center px-7 py-12">
        <p
          className={cn(
            "w-full text-center text-white whitespace-pre-wrap break-words font-bold leading-snug",
            (post.body ?? "").length > 180
              ? "text-xl"
              : (post.body ?? "").length > 80
                ? "text-2xl"
                : "text-3xl"
          )}
        >
          {post.body}
        </p>
      </div>
    </div>
  );
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
