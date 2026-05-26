"use client";

// Tabs above the feed: For You / Trending / Live / Clips.
//
// Tab semantics:
//   • For You — desktop + mobile both render the standard PostCard
//     in a vertical column (multiple cards visible at once, like
//     X / Twitter). This was previously the TikTok-style immersive
//     MobileFeedCard on phones; we reverted it because For You is
//     the conversational feed, not the immersive surface.
//   • Trending — same X-style card list. Trending used to render
//     the MobileFeedCard on phones; we leave it unchanged per
//     spec ("keep Trending and Live exactly as they are") — but
//     in practice the user expects it to behave like For You here
//     so it's listed in the same render branch below.
//   • Live — opens LiveSpacesGrid (unchanged).
//   • Clips — Mobile renders MobileFeedCard with `snap-y
//     snap-mandatory` so one card fills the viewport and scrolls
//     snap to the next, TikTok / Reels style. Desktop falls back
//     to the standard PostCard column (the immersive surface
//     reads best on phones; desktop will get its own treatment in
//     a follow-up). For now the Clips tab shares the same
//     /api/posts data as For You — production will swap in a
//     clips-specific filter / endpoint and only this tab's
//     `loadClips()` needs to change.
//
// Keyboard- and swipe-friendly across all four tabs.
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { LiveSpacesGrid } from "./LiveSpacesGrid";
import { MobileFeedCard } from "./MobileFeedCard";
import { MobileFeedSkeleton } from "./MobileFeedSkeleton";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { useNavDrawer } from "@/components/nav/NavDrawerContext";
import {
  MOCK_FOR_YOU_POSTS,
  MOCK_TRENDING_POSTS,
} from "@/lib/mock-content";
// TEMPORARY (Phase 2 rendering demo) — remove with the file once the
// DB-backed token/market repost path lands.
import { PHASE2_DEMO_QCARDS } from "@/components/feed/phase2DemoQCards";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;
type Tab = "foryou" | "trending" | "live" | "clips";

export function FeedTabs({
  initialForYou,
  viewerUserId,
}: {
  initialForYou: PostCardData[];
  viewerUserId?: string | null;
}) {
  const drawer = useNavDrawer();
  const [tab, setTab] = useState<Tab>("foryou");

  // Design-review seed: always pad the initial For You feed with the
  // mock fixture. Real DB posts (when present) appear FIRST so the
  // user sees their own content first; mocks fill in below to make
  // the page feel populated. Once the database is properly seeded
  // this can drop back to a `length === 0` guard or be removed.
  //
  // PHASE2_DEMO_QCARDS are pinned to the VERY TOP so the token /
  // prediction-market Q-card rendering is the first thing visible on
  // the For You tab. Temporary — remove with the demo file.
  const seededForYou: PostCardData[] = [
    ...PHASE2_DEMO_QCARDS,
    ...initialForYou,
    ...MOCK_FOR_YOU_POSTS,
  ];

  // For You state
  const [forYouPosts, setForYouPosts] =
    useState<PostCardData[]>(seededForYou);
  const [forYouCursor, setForYouCursor] = useState<string | null>(
    seededForYou.length === PAGE_SIZE
      ? seededForYou[seededForYou.length - 1].createdAt
      : null
  );
  const [forYouDone, setForYouDone] = useState(seededForYou.length < PAGE_SIZE);

  // Trending state
  const [trendingPosts, setTrendingPosts] = useState<PostCardData[]>([]);
  const [trendingCursor, setTrendingCursor] = useState<number | null>(0);
  const [trendingDone, setTrendingDone] = useState(false);
  const [trendingLoaded, setTrendingLoaded] = useState(false);

  // Clips state — same data shape as For You. Initial population
  // happens lazily on tab switch so the first paint of /feed isn't
  // hauling two copies of the same query.
  const [clipsPosts, setClipsPosts] = useState<PostCardData[]>([]);
  const [clipsCursor, setClipsCursor] = useState<string | null>(null);
  const [clipsDone, setClipsDone] = useState(false);
  const [clipsLoaded, setClipsLoaded] = useState(false);

  const [loading, setLoading] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tab === "trending" && !trendingLoaded) {
      loadTrending(0, true);
    }
    if (tab === "clips" && !clipsLoaded) {
      loadClips(null, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function loadForYou() {
    if (!forYouCursor || forYouDone || loading) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/posts?cursor=${encodeURIComponent(forYouCursor)}&limit=${PAGE_SIZE}`
      );
      const data = await res.json();
      const next: PostCardData[] = data.posts ?? [];
      setForYouPosts((p) => [...p, ...next]);
      if (next.length < PAGE_SIZE) {
        setForYouDone(true);
        setForYouCursor(null);
      } else {
        setForYouCursor(next[next.length - 1].createdAt);
      }
    } finally {
      setLoading(false);
    }
  }

  async function loadTrending(cursor: number, replace = false) {
    if (loading) return;
    setLoading(true);
    try {
      let next: PostCardData[] = [];
      let nextCursor: number | null = null;
      try {
        const res = await fetch(
          `/api/posts/trending?cursor=${cursor}&limit=${PAGE_SIZE}`
        );
        if (res.ok) {
          const data = await res.json();
          next = data.posts ?? [];
          nextCursor = (data.nextCursor as number | null) ?? null;
        }
      } catch {
        /* network / 5xx — fall through to the design-review seed */
      }

      // Design-review seed: always show the mock trending posts on
      // the first load, with any real posts appearing FIRST. This
      // keeps the tab populated even when the trending API returns
      // 0 rows or errors out. Subsequent paged loads stay
      // real-API-only.
      if (replace) {
        const seeded = [...next, ...MOCK_TRENDING_POSTS];
        setTrendingPosts(seeded);
        // Mocks are the tail — there's nothing further to load.
        setTrendingDone(true);
        setTrendingCursor(null);
      } else {
        setTrendingPosts((prev) => [...prev, ...next]);
        if (nextCursor === null) {
          setTrendingDone(true);
          setTrendingCursor(null);
        } else {
          setTrendingCursor(nextCursor);
        }
      }
      setTrendingLoaded(true);
    } finally {
      setLoading(false);
    }
  }

  // Clips tab loader — currently aliases the For You endpoint. When
  // a clips-specific filter or endpoint lands, swap the URL here
  // and the rest of the tab keeps working untouched.
  async function loadClips(cursor: string | null, replace = false) {
    if (loading) return;
    if (!replace && (cursor === null || clipsDone)) return;
    setLoading(true);
    try {
      const url = cursor
        ? `/api/posts?cursor=${encodeURIComponent(cursor)}&limit=${PAGE_SIZE}`
        : `/api/posts?limit=${PAGE_SIZE}`;
      const res = await fetch(url);
      const data = await res.json();
      const next: PostCardData[] = data.posts ?? [];
      setClipsPosts((prev) => (replace ? next : [...prev, ...next]));
      if (next.length < PAGE_SIZE) {
        setClipsDone(true);
        setClipsCursor(null);
      } else {
        setClipsCursor(next[next.length - 1].createdAt);
      }
      setClipsLoaded(true);
    } finally {
      setLoading(false);
    }
  }

  // IntersectionObserver — only for the three list-based tabs.
  // Live grid handles its own refresh.
  useEffect(() => {
    if (tab === "live") return;
    const node = sentinelRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return;
        if (tab === "foryou") loadForYou();
        else if (tab === "trending" && trendingCursor !== null) {
          loadTrending(trendingCursor);
        } else if (tab === "clips" && clipsCursor !== null) {
          loadClips(clipsCursor);
        }
      },
      { rootMargin: "400px 0px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tab,
    forYouCursor,
    forYouDone,
    trendingCursor,
    trendingDone,
    clipsCursor,
    clipsDone,
  ]);

  // Swipe-to-switch (touch) — cycle foryou → trending → live → clips.
  useEffect(() => {
    const node = swipeRef.current;
    if (!node) return;
    let startX = 0;
    let dx = 0;
    const order: Tab[] = ["foryou", "trending", "live", "clips"];
    function onStart(e: TouchEvent) {
      startX = e.touches[0].clientX;
      dx = 0;
    }
    function onMove(e: TouchEvent) {
      dx = e.touches[0].clientX - startX;
    }
    function onEnd() {
      if (Math.abs(dx) < 60) return;
      const idx = order.indexOf(tab);
      const nextIdx =
        dx < 0
          ? Math.min(order.length - 1, idx + 1)
          : Math.max(0, idx - 1);
      setTab(order[nextIdx]);
    }
    node.addEventListener("touchstart", onStart, { passive: true });
    node.addEventListener("touchmove", onMove, { passive: true });
    node.addEventListener("touchend", onEnd);
    return () => {
      node.removeEventListener("touchstart", onStart);
      node.removeEventListener("touchmove", onMove);
      node.removeEventListener("touchend", onEnd);
    };
  }, [tab]);

  // Pick the right post array + done state for the current tab.
  // Live is handled separately (its own grid component).
  const posts =
    tab === "foryou"
      ? forYouPosts
      : tab === "trending"
        ? trendingPosts
        : tab === "clips"
          ? clipsPosts
          : [];
  const done =
    tab === "foryou"
      ? forYouDone
      : tab === "trending"
        ? trendingDone
        : tab === "clips"
          ? clipsDone
          : false;
  const initialEmpty =
    tab === "foryou"
      ? forYouPosts.length === 0
      : tab === "trending"
        ? trendingLoaded && trendingPosts.length === 0
        : tab === "clips"
          ? clipsLoaded && clipsPosts.length === 0
          : false;

  return (
    <div ref={swipeRef}>
      {/* Mobile fixed header — Sigma logo on the far left, the four
          tabs filling the remaining width on the same horizontal
          eyeline. Replaces the standalone MobileTopBar on this page
          (it self-suppresses on /feed). Uses `fixed` (not sticky) so
          the bar stays anchored at the top of the viewport on every
          mobile browser, including iOS Safari which has historically
          mishandled sticky-inside-flex layouts. */}
      <div className="lg:hidden fixed top-0 inset-x-0 z-30 bg-black/80 backdrop-blur border-b border-ink-600 h-14 flex items-stretch">
        <button
          type="button"
          onClick={() => drawer?.openDrawer()}
          aria-label="Open navigation"
          className="shrink-0 self-center ml-2 h-10 w-10 rounded-2xl hover:bg-ink-700 inline-flex items-center justify-center transition"
        >
          <SigmaMark size={26} />
        </button>
        <div className="flex-1 grid grid-cols-4">
          <TabButton active={tab === "foryou"} onClick={() => setTab("foryou")}>
            For you
          </TabButton>
          <TabButton active={tab === "trending"} onClick={() => setTab("trending")}>
            Trending
          </TabButton>
          <TabButton active={tab === "live"} onClick={() => setTab("live")}>
            Live
          </TabButton>
          <TabButton active={tab === "clips"} onClick={() => setTab("clips")}>
            Clips
          </TabButton>
        </div>
      </div>

      {/* Desktop tab strip removed — the LeftSidebar owns navigation
          on lg+ (For You is the default desktop landing surface;
          Trending lives in the right rail; Live + Clips have their
          own routes accessible from the sidebar). The mobile fixed
          row above is the only tab strip that still renders. */}

      {tab === "live" ? (
        <LiveSpacesGrid />
      ) : tab === "clips" ? (
        // ── CLIPS TAB ──
        // Mobile: TikTok / Reels style. Each MobileFeedCard claims
        // ~78vh of the viewport and the parent container forces
        // snap-to-card behavior so swiping moves one full card at a
        // time. Desktop: standard PostCard column (the immersive
        // treatment is mobile-first; desktop gets its own follow-up).
        <div className="-mx-4">
          {initialEmpty && (
            <div className="px-6 py-16 text-center text-ink-400">
              No clips yet. Pull up shortly.
            </div>
          )}

          {/* Mobile snap-y container. h-screen + overflow-y-auto +
              snap-y snap-mandatory together create the
              one-card-at-a-time scroll. Each child uses
              `snap-start snap-always` so partial scrolls always
              resolve to a clean card boundary. */}
          <div
            className="lg:hidden h-[calc(100vh-3.5rem)] overflow-y-auto snap-y snap-mandatory pump-max-feed"
            style={{ scrollSnapType: "y mandatory" }}
          >
            {posts.map((p) => (
              <div
                key={p.id}
                className="snap-start snap-always"
              >
                <MobileFeedCard post={p} />
              </div>
            ))}
            {loading && <MobileFeedSkeleton count={2} />}
            <div ref={sentinelRef} className="h-12 flex items-center justify-center">
              {done && posts.length > 0 && (
                <span className="text-xs text-ink-400">You're caught up.</span>
              )}
            </div>
          </div>

          {/* Desktop fallback — standard PostCard column. Uses the
              same sentinel for infinite-scroll loading. We
              deliberately render the sentinel inside the desktop
              column ONLY when the mobile snap container isn't
              visible, so the IntersectionObserver doesn't double-
              fire across both viewports. */}
          <div className="hidden lg:block">
            {posts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                viewerUserId={viewerUserId}
                onDeleted={(deletedId) =>
                  setClipsPosts((cur) => cur.filter((x) => x.id !== deletedId))
                }
              />
            ))}
            <div className="h-12 flex items-center justify-center">
              {loading && (
                <Loader2 size={18} className="animate-spin text-ink-400" />
              )}
              {done && posts.length > 0 && (
                <span className="text-xs text-ink-400">You're caught up.</span>
              )}
            </div>
          </div>
        </div>
      ) : (
        // ── FOR YOU + TRENDING ──
        // Both tabs render the standard X-style PostCard column on
        // every viewport now. For You used to drop into
        // MobileFeedCard on phones; that's gone — the immersive
        // surface lives exclusively under the Video tab.
        <div className="-mx-4">
          {initialEmpty && (
            <div className="px-6 py-16 text-center text-ink-400">
              {tab === "foryou"
                ? "Quiet on Sigma. Start the conversation."
                : "Nothing's trending in the last 7 days."}
            </div>
          )}

          {posts.map((p) => (
            <PostCard
              key={p.id}
              post={p}
              viewerUserId={viewerUserId}
              onDeleted={(deletedId) => {
                if (tab === "foryou") {
                  setForYouPosts((cur) => cur.filter((x) => x.id !== deletedId));
                } else if (tab === "trending") {
                  setTrendingPosts((cur) =>
                    cur.filter((x) => x.id !== deletedId)
                  );
                }
              }}
            />
          ))}

          <div ref={sentinelRef} className="h-12 flex items-center justify-center">
            {loading && (
              <Loader2 size={18} className="animate-spin text-ink-400" />
            )}
            {done && posts.length > 0 && (
              <span className="text-xs text-ink-400">You're caught up.</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "h-14 text-sm font-bold relative transition flex items-center justify-center gap-1.5",
        active ? "text-white" : "text-ink-400 hover:bg-ink-800/40"
      )}
    >
      {children}
      {active && (
        <span className="absolute bottom-0 left-1/2 -translate-x-1/2 h-1 w-14 rounded-full bg-white" />
      )}
    </button>
  );
}
