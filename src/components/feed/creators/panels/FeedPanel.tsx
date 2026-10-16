"use client";

// FeedPanel — the social column inside a center-dock panel.
//
// ⚠️ NOT MOUNTED ANY MORE (2026-10-09). The centre column's top-level choices
// are Memes / Stocks / NFTs now (founder 2026-10-09), and the page-level Feed
// tab went with the same pass — so nothing renders this component. It is left
// on disk rather than deleted because the decision that stranded it was a
// RELABEL of the tab row, not a judgement on this panel: the three endpoints
// below are real, the honest empty states are right, and re-mounting it costs
// one line in WorkspacePanel's switch if the founder wants the social column
// back in a panel. If that has not happened by the next sweep, delete it —
// a file nothing mounts is a file nobody maintains.
//
// It renders the REAL PostCard, not a panel-sized retelling of one
// (founder rule: reuse the live component, never ship a simplified
// re-implementation). A panel is narrower than the reading column, which
// PostCard already handles — it is the same component the sub-lg feed
// renders at phone widths.
//
// Chips map to the three real endpoints; there is no /api/feed.
//   Trending  -> /api/posts/trending  { posts }
//   For You   -> /api/posts           { items } (union — posts extracted)
//   Following -> /api/posts/following { posts }  (401 when signed out)

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import { PanelEmpty, PanelNotice } from "./PanelShared";

type Load = {
  posts: PostCardData[];
  loading: boolean;
  failed: boolean;
  loaded: boolean;
  /** Signed-out on a feed that requires auth — a different story to tell. */
  unauthorized: boolean;
};

const EMPTY: Load = {
  posts: [],
  loading: true,
  failed: false,
  loaded: false,
  unauthorized: false,
};

const ENDPOINTS: Record<string, string> = {
  trending: "/api/posts/trending?limit=20",
  foryou: "/api/posts?limit=20",
  following: "/api/posts/following?limit=20",
};

export function FeedPanel({
  chip,
  viewerUserId,
}: {
  chip: string;
  viewerUserId?: string | null;
}) {
  const [state, setState] = useState<Load>(EMPTY);
  // Guards a slow response for chip A from landing after the user has
  // already switched to chip B.
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const res = await fetch(ENDPOINTS[chip] ?? ENDPOINTS.trending, {
        cache: "no-store",
      });
      if (res.status === 401) {
        if (mine !== seq.current) return;
        setState({
          posts: [],
          loading: false,
          failed: false,
          loaded: true,
          unauthorized: true,
        });
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        posts?: PostCardData[];
        items?: Array<{ kind: string; post?: PostCardData }>;
        error?: string;
      };
      if (data.error) throw new Error(data.error);
      if (mine !== seq.current) return;
      // For You returns the discovery UNION; only its post rows belong in a
      // feed panel (token/market/space cards have their own panels).
      const posts = Array.isArray(data.posts)
        ? data.posts
        : (data.items ?? [])
            .filter((i) => i.kind === "post" && i.post)
            .map((i) => i.post as PostCardData);
      setState({
        posts,
        loading: false,
        failed: false,
        loaded: true,
        unauthorized: false,
      });
    } catch (err) {
      console.error("[creators workspace] feed load failed:", err);
      if (mine !== seq.current) return;
      setState((s) => ({ ...s, loading: false, failed: true, loaded: true }));
    }
  }, [chip]);

  useEffect(() => {
    void load();
  }, [load]);

  const { posts, loading, failed, loaded, unauthorized } = state;

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (unauthorized) {
    return (
      <PanelEmpty
        title="Sign in to see Following"
        body="This feed is built from the accounts you follow."
      />
    );
  }

  if (posts.length === 0) {
    return (
      <PanelEmpty
        title={failed ? "Couldn't load the feed" : "Nothing here yet"}
        body={failed ? "The feed didn't answer." : undefined}
        action={
          failed
            ? { label: "Retry", icon: <RotateCw size={13} />, onClick: () => void load() }
            : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col pb-2">
      {failed && (
        <div className="px-1.5 pt-1.5">
          <PanelNotice onRetry={() => void load()}>Couldn&rsquo;t refresh.</PanelNotice>
        </div>
      )}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} viewerUserId={viewerUserId} />
      ))}
    </div>
  );
}
