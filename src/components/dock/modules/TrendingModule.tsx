"use client";

// TrendingModule — dock module: compact trending-post rows. Fetches
// /api/posts/trending (the route outlives the feed's Trending tab).
//
// Deliberately NOT PostCard — the full card (media grid, engagement
// bar, Q-cards) is too heavy for a 520px dock column. This is a
// purpose-built compact row: avatar + author line + 2-line body +
// engagement counts, in the feed's muted typography. Clicking a row
// opens the post page.
//
// Engagement counts render only when the payload carries `counts` —
// /api/posts/trending doesn't return them yet (it ranks by bookmark
// count server-side without exposing it), so real rows fall back to
// the timestamp + media chip until the route grows a counts field.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Heart,
  ImageIcon,
  MessageCircle,
  Repeat2,
  RotateCw,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { formatRelative } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { MOCK_TRENDING_POSTS } from "@/lib/mock-content";
import type { PostCardData } from "@/components/post/PostCard";

const MAX_ROWS = 8;

export function TrendingModule() {
  const demo = useDemoMode();
  const [posts, setPosts] = useState<PostCardData[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/posts/trending?cursor=0&limit=${MAX_ROWS}`);
      if (!res.ok) throw new Error("BAD_STATUS");
      const data = (await res.json()) as { posts?: PostCardData[] };
      setPosts(data.posts ?? []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (posts === null && failed) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          Couldn&apos;t load trending posts.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
        >
          <RotateCw size={10} />
          Retry
        </button>
      </div>
    );
  }

  if (posts === null) {
    return (
      <ul className="px-1.5 py-1.5 space-y-0.5 animate-pulse" aria-hidden>
        {Array.from({ length: 4 }).map((_, i) => (
          <li key={i} className="flex gap-2.5 px-2 py-2">
            <div className="h-7 w-7 rounded-lg bg-ink-800 shrink-0" />
            <div className="flex-1 space-y-1.5 pt-0.5">
              <div className="h-2.5 w-28 rounded-full bg-ink-800" />
              <div className="h-2 w-full rounded-full bg-ink-800" />
              <div className="h-2 w-2/3 rounded-full bg-ink-800" />
            </div>
          </li>
        ))}
      </ul>
    );
  }

  // Demo-switch seed — same composition FeedTabs used for its Trending
  // tab: real posts FIRST, mock fixtures appended behind them.
  const display = (
    demo ? [...posts, ...MOCK_TRENDING_POSTS] : posts
  ).slice(0, MAX_ROWS);

  if (display.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-[11px] text-ink-400">
        Nothing trending right now.
      </p>
    );
  }

  return (
    <ul className="px-1.5 py-1.5 space-y-0.5">
      {display.map((p) => (
        <li key={p.id}>
          <Link
            href={`/posts/${p.id}`}
            className="flex gap-2.5 px-2 py-2 rounded-lg hover:bg-white/5 transition"
          >
            <Avatar
              src={p.author.avatarUrl}
              alt={p.author.username}
              size={28}
              className="shrink-0 mt-0.5"
            />
            <span className="flex-1 min-w-0">
              <span className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-[12px] font-bold text-white truncate">
                  {p.author.displayName ?? p.author.username}
                </span>
                <span className="text-[10px] text-ink-400 truncate">
                  @{p.author.username}
                </span>
                <span className="text-[10px] text-ink-500 shrink-0">
                  · {formatRelative(p.createdAt)}
                </span>
              </span>
              {p.body && (
                <span className="block text-[11px] text-ink-300 leading-snug line-clamp-2">
                  {p.body}
                </span>
              )}
              {(p.counts || p.media.length > 0) && (
                <span className="mt-1 flex items-center gap-3 text-[10px] text-ink-500 tabular-nums">
                  {p.counts && (
                    <>
                      <span className="inline-flex items-center gap-1">
                        <Heart size={10} />
                        {formatCount(p.counts.likes)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageCircle size={10} />
                        {formatCount(p.counts.comments)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Repeat2 size={10} />
                        {formatCount(p.counts.reposts)}
                      </span>
                    </>
                  )}
                  {p.media.length > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <ImageIcon size={10} />
                      {p.media.length}
                    </span>
                  )}
                </span>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function formatCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
