"use client";

// Infinite-scroll For-You feed.
// Uses cursor pagination (createdAt) and an IntersectionObserver sentinel.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { LiquidityRepostCard } from "@/components/launchpad/LiquidityRepostCard";
import { useLiquidityReposts } from "@/lib/liquidityReposts";

const PAGE_SIZE = 20;

export function ForYouFeed({
  initialPosts,
  viewerUserId,
}: {
  initialPosts: PostCardData[];
  viewerUserId?: string | null;
}) {
  const [posts, setPosts] = useState<PostCardData[]>(initialPosts);
  const [cursor, setCursor] = useState<string | null>(
    initialPosts.length === PAGE_SIZE
      ? initialPosts[initialPosts.length - 1].createdAt
      : null
  );
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(initialPosts.length < PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement>(null);
  // Pool reposts from the Liquidity page surface as PNL-style Q-cards at the
  // top of the feed (client-side, newest first).
  const liquidityReposts = useLiquidityReposts();

  const loadMore = useCallback(async () => {
    if (!cursor || loading || done) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/posts?cursor=${encodeURIComponent(cursor)}&limit=${PAGE_SIZE}`
      );
      const data = await res.json();
      const next: PostCardData[] = data.posts ?? [];
      setPosts((p) => [...p, ...next]);
      if (next.length < PAGE_SIZE) {
        setDone(true);
        setCursor(null);
      } else {
        setCursor(next[next.length - 1].createdAt);
      }
    } finally {
      setLoading(false);
    }
  }, [cursor, loading, done]);

  // IntersectionObserver — fire loadMore when sentinel enters viewport
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMore();
      },
      { rootMargin: "400px 0px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [loadMore]);

  return (
    <div className="-mx-4">
      {liquidityReposts.map((r) => (
        <LiquidityRepostCard key={r.id} repost={r} />
      ))}

      {posts.length === 0 && liquidityReposts.length === 0 && (
        <div className="px-6 py-16 text-center text-ink-400">
          Quiet on Sigma. Start the conversation.
        </div>
      )}

      {posts.map((p) => (
        <PostCard
          key={p.id}
          post={p}
          viewerUserId={viewerUserId}
          onDeleted={(deletedId) =>
            setPosts((cur) => cur.filter((x) => x.id !== deletedId))
          }
        />
      ))}

      <div ref={sentinelRef} className="h-12 flex items-center justify-center">
        {loading && <Loader2 size={18} className="animate-spin text-ink-400" />}
        {done && posts.length > 0 && (
          <span className="text-xs text-ink-400">You're caught up.</span>
        )}
      </div>
    </div>
  );
}
