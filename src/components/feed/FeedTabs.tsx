"use client";

// Tabs above the feed: For You / Following / Clips.
//
// Tab semantics:
//   • For You — the ranked feed. The server (/api/posts) serves a
//     typed `items` union: organic posts (with optional "X reposted"
//     attribution), plus discovery cards injected every few items
//     rotating token Q-card → prediction-market card → live-space
//     card. Page-index pagination over the ranked window (the
//     trending-route precedent). All items render in the standard
//     X-style PostCard column; discovery cards reuse the exact card
//     branches PostCard already renders for Q-cards.
//   • Following — chronological posts + reposts from followed
//     accounts via /api/posts/following (cursor pagination). Same
//     PostCard column; repost entries carry the attribution line.
//   • Clips — video/clip posts only (/api/posts?type=clips). Static
//     thumbnail cards (NO autoplay) with a play glyph; clicking one
//     opens the existing ClipViewerModal reel.
//
// (Trending tab removed — its route still serves the Docking Station
// trending module. The Live grid lives on /streams + the dock.)
//
// Keyboard- and swipe-friendly across all three tabs.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Compass, Loader2, Play, RotateCw } from "lucide-react";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { LiveSpaceCard, type LiveSpaceCardData } from "./LiveSpacesGrid";
import { ClipViewerModal } from "@/components/post/ClipViewerModal";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { useNavDrawer } from "@/components/nav/NavDrawerContext";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import type { TerminalColumns } from "@/lib/terminal/useTerminalColumns";
// Round 32 (item 7): the r30 slot registration (trending dropdown + gold Σ)
// moved to the SHELL as defaults — no per-page top-bar wiring here anymore.
import {
  TimelineLaunchCard,
  TimelineMarketCard,
} from "@/components/cuecards/TimelineCueCards";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "@/components/prediction-markets/LivePredictionCard";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { MOCK_FOR_YOU_POSTS, type MockClip } from "@/lib/mock-content";
// TEMPORARY (Phase 2 rendering demo) — remove with the file once the
// DB-backed token/market repost path lands.
import { PHASE2_DEMO_QCARDS } from "@/components/feed/phase2DemoQCards";
import { DEMO_MODE } from "@/lib/demoMode";
import { cn, formatRelative } from "@/lib/utils";

const PAGE_SIZE = 20;
type Tab = "foryou" | "following" | "clips";

/** Client mirror of the server's ForYouFeedItem union
 *  (src/lib/feed/scoring.ts) — `post` is widened to PostCardData so
 *  the DEMO_MODE mock seeds (plain PostCardData fixtures) can share
 *  the same list. */
export type FeedItem =
  | { kind: "post"; post: PostCardData }
  | { kind: "token"; id: string; launch: FakeSigmaLaunch }
  | { kind: "market"; id: string; market: LivePredictionCardData }
  | { kind: "space"; id: string; space: LiveSpaceCardData };

export function FeedTabs({
  initialForYou,
  initialForYouCursor = null,
  viewerUserId,
  railColumns,
}: {
  initialForYou: FeedItem[];
  /** Page-index cursor for the next For You page; null = exhausted. */
  initialForYouCursor?: number | null;
  viewerUserId?: string | null;
  /** Optional host-supplied board columns for the trending carousel. When
   *  ABSENT (every production call site) PageRailAlternator resolves its own
   *  value exactly as before. Used by the dev-only /preview route so the
   *  carousel renders populated without flipping NEXT_PUBLIC_DEMO_MODE. */
  railColumns?: TerminalColumns;
}) {
  const drawer = useNavDrawer();
  const [tab, setTab] = useState<Tab>("foryou");

  // Round 32 (item 7): the r30 per-page slot registration is GONE — the
  // trending dropdown + gold Σ boost are SHELL DEFAULTS now (TopBarContext
  // renders both whenever a page registers nothing). The default dropdown
  // writes the app-wide trending-category store, which the carousel below
  // reads directly, so the For You wiring this page used to thread by hand
  // now happens through the standard header for free.

  // Demo-mode seed: pad the initial For You feed with the mock
  // fixture. Real DB items (when present) appear FIRST so the user
  // sees their own content first; mocks fill in below to make the
  // page feel populated. PHASE2_DEMO_QCARDS are pinned to the VERY
  // TOP so the token / prediction-market Q-card rendering is the
  // first thing visible on the For You tab. Outside demo mode the
  // feed is real items only.
  const seededForYou: FeedItem[] = DEMO_MODE
    ? [
        ...PHASE2_DEMO_QCARDS.map((p) => ({ kind: "post" as const, post: p })),
        ...initialForYou,
        ...MOCK_FOR_YOU_POSTS.map((p) => ({ kind: "post" as const, post: p })),
      ]
    : initialForYou;

  // For You state — page-index cursor; mock seeds never participate
  // in pagination math (the server's nextCursor drives it).
  const [forYouItems, setForYouItems] = useState<FeedItem[]>(seededForYou);
  const [forYouCursor, setForYouCursor] = useState<number | null>(
    initialForYouCursor
  );
  const [forYouDone, setForYouDone] = useState(initialForYouCursor === null);
  // Load failure (network / non-2xx). Kept separate from `done` so a
  // failed page NEVER latches the tab into its "caught up"/empty state.
  const [forYouFailed, setForYouFailed] = useState(false);

  // Following state — ISO feed-timestamp cursor from the server.
  const [followingPosts, setFollowingPosts] = useState<PostCardData[]>([]);
  // A failed /following fetch used to fall through to the SAME path as an
  // empty response: nextCursor stayed null, followingDone latched true, and
  // the tab showed "you're all caught up" forever with no retry. Tracked so
  // the error is surfaced instead.
  const [followingFailed, setFollowingFailed] = useState(false);
  const [followingCursor, setFollowingCursor] = useState<string | null>(null);
  const [followingDone, setFollowingDone] = useState(false);
  const [followingLoaded, setFollowingLoaded] = useState(false);

  // Clips state — chronological cursor over video posts. Initial
  // population happens lazily on tab switch so the first paint of
  // /feed isn't hauling a second query.
  const [clipsPosts, setClipsPosts] = useState<PostCardData[]>([]);
  const [clipsCursor, setClipsCursor] = useState<string | null>(null);
  const [clipsDone, setClipsDone] = useState(false);
  const [clipsLoaded, setClipsLoaded] = useState(false);
  const [clipsFailed, setClipsFailed] = useState(false);
  // Which clip is expanded into the ClipViewerModal reel; null = none.
  const [expandedClipId, setExpandedClipId] = useState<string | null>(null);

  /** Open a clip — desktop gets the immersive ClipViewerModal reel
   *  (the modal renders lg+ only); mobile falls through to the post
   *  detail page so the tap never opens an invisible overlay. */
  function openClip(postId: string) {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches
    ) {
      setExpandedClipId(postId);
    } else {
      window.location.href = `/posts/${postId}`;
    }
  }

  // Per-tab loading flags. One shared flag let an in-flight For You
  // page fetch make the Following/Clips INITIAL load (fired only from
  // the tab-change effect below) bail on its guard with
  // `followingLoaded`/`clipsLoaded` still false — nothing retried and
  // the tab stayed permanently blank until switched away and back.
  const [forYouLoading, setForYouLoading] = useState(false);
  const [followingLoading, setFollowingLoading] = useState(false);
  const [clipsLoading, setClipsLoading] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tab === "following" && !followingLoaded) {
      loadFollowing(null, true);
    }
    if (tab === "clips" && !clipsLoaded) {
      loadClips(null, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Pinned delete handlers — PostCard is memoized, so these must be
  // referentially stable (functional setState, no deps).
  const handleForYouDeleted = useCallback(
    (deletedId: string) =>
      setForYouItems((cur) =>
        cur.filter((x) => x.kind !== "post" || x.post.id !== deletedId)
      ),
    []
  );
  const handleFollowingDeleted = useCallback(
    (deletedId: string) =>
      setFollowingPosts((cur) => cur.filter((x) => x.id !== deletedId)),
    []
  );

  async function loadForYou() {
    if (forYouCursor === null || forYouDone || forYouLoading) return;
    setForYouLoading(true);
    try {
      const res = await fetch(
        `/api/posts?page=${forYouCursor}&limit=${PAGE_SIZE}`
      );
      // A 5xx/401 body carries no `items` — treating it as an empty page
      // would latch `done` and end pagination silently. Surface it instead
      // and leave the cursor where it is so Retry re-requests the SAME page.
      if (!res.ok) {
        setForYouFailed(true);
        return;
      }
      const data = await res.json();
      const next: FeedItem[] = data.items ?? [];
      setForYouItems((prev) => {
        // The ranked window is recomputed per request — drop any post
        // that already rendered on an earlier page.
        const seen = new Set(
          prev.flatMap((x) => (x.kind === "post" ? [x.post.id] : [x.id]))
        );
        return [
          ...prev,
          ...next.filter((x) =>
            x.kind === "post" ? !seen.has(x.post.id) : !seen.has(x.id)
          ),
        ];
      });
      const nextCursor = (data.nextCursor as number | null) ?? null;
      setForYouCursor(nextCursor);
      if (nextCursor === null) setForYouDone(true);
      setForYouFailed(false);
    } catch {
      // Network / non-JSON — same treatment as a bad status (this fetch
      // used to reject unhandled and stop pagination with no feedback).
      setForYouFailed(true);
    } finally {
      setForYouLoading(false);
    }
  }

  async function loadFollowing(cursor: string | null, replace = false) {
    if (followingLoading) return;
    if (!replace && (cursor === null || followingDone)) return;
    setFollowingLoading(true);
    try {
      let next: PostCardData[] = [];
      let nextCursor: string | null = null;
      try {
        const url = cursor
          ? `/api/posts/following?cursor=${encodeURIComponent(cursor)}&limit=${PAGE_SIZE}`
          : `/api/posts/following?limit=${PAGE_SIZE}`;
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          next = data.posts ?? [];
          nextCursor = (data.nextCursor as string | null) ?? null;
          setFollowingFailed(false);
        } else {
          // Surface it and leave the cursor alone so Retry re-requests the
          // SAME page rather than silently ending pagination.
          setFollowingFailed(true);
          return;
        }
      } catch {
        setFollowingFailed(true);
        return;
      }
      setFollowingPosts((prev) => {
        if (replace) return next;
        // A post that surfaced as a repost entry on an earlier page can
        // re-arrive as an organic post later (the cursor walks the merged
        // feed timestamp, not post createdAt) — drop already-rendered ids,
        // mirroring loadForYou's dedupe.
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...next.filter((p) => !seen.has(p.id))];
      });
      if (nextCursor === null) {
        setFollowingDone(true);
        setFollowingCursor(null);
      } else {
        setFollowingCursor(nextCursor);
      }
      setFollowingLoaded(true);
    } finally {
      setFollowingLoading(false);
    }
  }

  async function loadClips(cursor: string | null, replace = false) {
    if (clipsLoading) return;
    if (!replace && (cursor === null || clipsDone)) return;
    setClipsLoading(true);
    try {
      const url = cursor
        ? `/api/posts?type=clips&cursor=${encodeURIComponent(cursor)}&limit=${PAGE_SIZE}`
        : `/api/posts?type=clips&limit=${PAGE_SIZE}`;
      const res = await fetch(url);
      // Same reasoning as loadForYou: an error body has no `posts`, and
      // treating it as an empty page latched clipsDone + clipsLoaded — the
      // tab then showed "No clips yet" permanently with no retry path.
      if (!res.ok) {
        setClipsFailed(true);
        return;
      }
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
      setClipsFailed(false);
    } catch {
      setClipsFailed(true);
    } finally {
      setClipsLoading(false);
    }
  }

  // IntersectionObserver — infinite scroll for all three tabs.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return;
        if (tab === "foryou") loadForYou();
        else if (tab === "following" && followingCursor !== null) {
          loadFollowing(followingCursor);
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
    followingCursor,
    followingDone,
    clipsCursor,
    clipsDone,
  ]);

  // Swipe-to-switch (touch) — cycle foryou → following → clips.
  useEffect(() => {
    const node = swipeRef.current;
    if (!node) return;
    let startX = 0;
    let dx = 0;
    const order: Tab[] = ["foryou", "following", "clips"];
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

  // The clip reel fed to ClipViewerModal — derived from the loaded
  // clip posts (first video media of each).
  const clipReel: MockClip[] = useMemo(
    () => clipsPosts.flatMap(toReelClip),
    [clipsPosts]
  );

  // The sentinel spinner shows the CURRENT tab's in-flight state only.
  const loading =
    tab === "foryou"
      ? forYouLoading
      : tab === "following"
        ? followingLoading
        : clipsLoading;
  const done =
    tab === "foryou"
      ? forYouDone
      : tab === "following"
        ? followingDone
        : clipsDone;
  const itemCount =
    tab === "foryou"
      ? forYouItems.length
      : tab === "following"
        ? followingPosts.length
        : clipsPosts.length;
  const initialEmpty =
    tab === "foryou"
      ? forYouItems.length === 0
      : tab === "following"
        ? followingLoaded && followingPosts.length === 0
        : clipsLoaded && clipsPosts.length === 0;

  return (
    // Round 33 (item 1): FIXED PANES on desktop — this root joins the
    // shell's height chain (AppShell caps the page at the viewport on
    // /feed), the tab strip + carousel pin as normal flex rows, and the
    // tab content below scrolls in its own internal region. Mobile keeps
    // the flowing page (all lg:-scoped).
    <div ref={swipeRef} className="lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      {/* Mobile fixed header — Sigma logo on the far left, the three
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
        <div className="flex-1 grid grid-cols-3">
          <TabButton active={tab === "foryou"} onClick={() => setTab("foryou")}>
            For you
          </TabButton>
          <TabButton
            active={tab === "following"}
            onClick={() => setTab("following")}
          >
            Following
          </TabButton>
          <TabButton active={tab === "clips"} onClick={() => setTab("clips")}>
            Clips
          </TabButton>
        </div>
      </div>

      {/* Desktop tab strip — same minimal underline treatment as the
          mobile row (the LeftSidebar owns page-level navigation; this
          strip switches the feed surfaces in place). */}
      <div className="hidden lg:grid grid-cols-3 border-b border-ink-600 -mx-4 lg:shrink-0">
        <TabButton active={tab === "foryou"} onClick={() => setTab("foryou")}>
          For you
        </TabButton>
        <TabButton
          active={tab === "following"}
          onClick={() => setTab("following")}
        >
          Following
        </TabButton>
        <TabButton active={tab === "clips"} onClick={() => setTab("clips")}>
          Clips
        </TabButton>
      </div>

      {/* Round 27: the Terminal's alternating Trending ⇄ Dex Boost carousel
          in the middle column — between the tab strip above and the feed
          below. Round 29 (ws6, user): FLUSH to the left-nav border and the
          dock border — a measured full-bleed (the `@container` utility is
          inert in this build, so container units can't do it in CSS): a
          ResizeObserver sizes the wrapper to <main>'s border box and
          offsets it out of BOTH the centered 680px dock-page cap and
          main's px-4. */}
      <div className="lg:shrink-0">
        <FullMainBleed>
          {/* No category prop — the carousel reads the app-wide trending
              store the shell bar's default dropdown writes (round 32).
              `columns` is undefined everywhere but the dev /preview route,
              where it hands the rail a fixture instead of live board data. */}
          <PageRailAlternator columns={railColumns} />
        </FullMainBleed>
      </div>

      {/* Round 33 (item 1): the ONLY scrolling region on the desktop
          feed — everything above (bar / tab strip / carousel) is pinned.
          Invisible scrollbar per the house pattern (no-scrollbar +
          inline scrollbarWidth). Inert on mobile. */}
      <div
        data-testid="feed-scroll-region"
        className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto no-scrollbar"
        style={{ scrollbarWidth: "none" }}
      >
      {tab === "clips" ? (
        // ── CLIPS TAB ──
        // Static thumbnail cards only — no autoplaying <video>
        // elements in the grid. Clicking a card opens the existing
        // ClipViewerModal reel at that clip.
        <div className="-mx-4 px-4">
          {initialEmpty && (
            <div className="px-6 py-16 text-center text-ink-400">
              No clips yet. Pull up shortly.
            </div>
          )}

          {/* 3-up on desktop: the `@[640px]:` container-query variant this
              grid used emits NO CSS (the container-queries plugin isn't
              registered in tailwind.config), so the grid was stuck at 2
              columns everywhere. Same viewport-breakpoint grammar the rest
              of the file uses (lg: = the desktop feed). */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 py-4">
            {clipsPosts.map((p) => (
              <ClipThumbCard
                key={p.id}
                post={p}
                onOpen={() => openClip(p.id)}
              />
            ))}
          </div>

          {clipsFailed && !clipsLoading && (
            <FeedLoadError
              label="Couldn't load clips."
              onRetry={() =>
                clipsPosts.length === 0
                  ? loadClips(null, true)
                  : loadClips(clipsCursor)
              }
            />
          )}

          <div
            ref={sentinelRef}
            className="h-12 flex items-center justify-center"
          >
            {loading && (
              <Loader2 size={18} className="animate-spin text-ink-400" />
            )}
            {done && itemCount > 0 && (
              <span className="text-xs text-ink-400">You're caught up.</span>
            )}
          </div>

          <ClipViewerModal
            open={expandedClipId !== null}
            onClose={() => setExpandedClipId(null)}
            clips={clipReel}
            initialClipId={expandedClipId ?? clipReel[0]?.id ?? ""}
          />
        </div>
      ) : (
        // ── FOR YOU + FOLLOWING ──
        // Both tabs render the standard X-style PostCard column on
        // every viewport. For You interleaves discovery cards through
        // the same cue-card branches PostCard renders for Q-cards.
        <div className="-mx-4">
          {initialEmpty && (
            <div className="px-6 py-16 text-center text-ink-400">
              {tab === "foryou"
                ? "Quiet on Sigma. Start the conversation."
                : "Your Following feed is empty. Follow accounts and their posts will land here."}
            </div>
          )}

          {tab === "foryou"
            ? forYouItems.map((item) =>
                item.kind === "post" ? (
                  <PostCard
                    key={item.post.id}
                    post={item.post}
                    viewerUserId={viewerUserId}
                    onDeleted={handleForYouDeleted}
                  />
                ) : (
                  <DiscoveryCard key={item.id} item={item} />
                )
              )
            : followingPosts.map((p) => (
                <PostCard
                  key={p.id}
                  post={p}
                  viewerUserId={viewerUserId}
                  onDeleted={handleFollowingDeleted}
                />
              ))}

          {tab === "foryou" && forYouFailed && !forYouLoading && (
            <FeedLoadError
              label="Couldn't load more posts."
              onRetry={() => loadForYou()}
            />
          )}

          {tab === "following" && followingFailed && !followingLoading && (
            <FeedLoadError
              label="Couldn't load your Following feed."
              onRetry={() => loadFollowing(followingCursor, followingPosts.length === 0)}
            />
          )}

          <div
            ref={sentinelRef}
            className="h-12 flex items-center justify-center"
          >
            {loading && (
              <Loader2 size={18} className="animate-spin text-ink-400" />
            )}
            {done && itemCount > 0 && (
              <span className="text-xs text-ink-400">You're caught up.</span>
            )}
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

/** Feed load failure + Retry — the dock modules' failed-state grammar
 *  (TrendingModule / LiveTokensModule: muted line + pill Retry button
 *  with the RotateCw glyph), sized for the feed column. Rendered instead
 *  of latching the tab into a false "caught up"/empty state. */
function FeedLoadError({
  label,
  onRetry,
}: {
  label: string;
  onRetry: () => void;
}) {
  return (
    <div className="px-6 py-10 text-center">
      <p className="text-sm text-ink-400">{label}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
      >
        <RotateCw size={10} />
        Retry
      </button>
    </div>
  );
}

/** Discovery card — the injected token / prediction-market /
 *  live-space items. Each branch reuses the EXACT live component +
 *  frame PostCard already renders for the matching Q-card, under a
 *  minimal muted "Discover" tag.
 *  Exported so the /cue-card-review dev tool mounts the REAL For You
 *  timeline bubble (not a re-implementation). */
export function DiscoveryCard({
  item,
}: {
  item: Exclude<FeedItem, { kind: "post" }>;
}) {
  const router = useRouter();
  return (
    <div className="border-b border-ink-600 px-4 py-3">
      <div className="mb-2 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-ink-400">
        <Compass size={11} /> Discover
      </div>
      {item.kind === "token" ? (
        <>
          <div
            role="link"
            tabIndex={0}
            aria-label={`Open ${item.launch.ticker} on the launchpad`}
            // Same navigation wrapper PostCard's quoted Q-card uses —
            // the timeline cue card renders no internal navigation, so
            // the wrapper owns the click. tokenHref = the shared V2
            // trade-view builder (real route on live data, in-page
            // ?v2= on the mock seam).
            onClick={() => router.push(tokenHref(item.launch.mint))}
            onKeyDown={(e) => {
              // Only act on Enter pressed ON the wrapper itself —
              // inner controls (the cue card's star button) stop
              // click propagation but their Enter KEYDOWN bubbles
              // here, and acting on it would toggle the favorite
              // AND navigate in the same keypress.
              if (e.key === "Enter" && e.target === e.currentTarget) {
                router.push(tokenHref(item.launch.mint));
              }
            }}
            className="rounded-2xl border border-ink-700 cursor-pointer p-3"
          >
            <TimelineLaunchCard launch={item.launch} />
          </div>
          <div className="mt-1 px-3">
            <MarketEngagementRow
              market={launchToPredictionShape(item.launch)}
              hideReply
            />
          </div>
        </>
      ) : item.kind === "market" ? (
        <>
          <div className="rounded-2xl border border-ink-700 p-3">
            <TimelineMarketCard market={item.market} />
          </div>
          <div className="mt-1 px-3">
            <MarketEngagementRow market={item.market} hideReply />
          </div>
        </>
      ) : (
        <LiveSpaceCard space={item.space} />
      )}
    </div>
  );
}

/** Static clip thumbnail — poster frame + play glyph, author +
 *  caption overlay. Never plays inline; the click target opens the
 *  ClipViewerModal reel. The <video> below is purely a poster
 *  surface (preload="metadata", no autoplay, pointer-events-none).
 *  Exported so the /cue-card-review dev tool mounts the REAL Clips-tab
 *  timeline thumbnail bubble. */
export function ClipThumbCard({
  post,
  onOpen,
}: {
  post: PostCardData;
  onOpen: () => void;
}) {
  const video = post.media.find((m) => m.kind === "video");
  if (!video) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={post.body ? `Play clip: ${post.body}` : "Play clip"}
      className="relative w-full rounded-2xl overflow-hidden border border-ink-600 hover:border-white transition aspect-[3/4] text-left group bg-ink-900"
    >
      <video
        src={video.url}
        poster={video.thumbnailUrl ?? undefined}
        preload="metadata"
        muted
        playsInline
        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
      />
      <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 via-black/30 to-transparent pointer-events-none" />
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="h-12 w-12 rounded-full bg-black/55 backdrop-blur border border-white/25 inline-flex items-center justify-center text-white transition group-hover:bg-black/80">
          <Play size={20} fill="currentColor" />
        </span>
      </span>
      <span className="absolute left-3 right-3 bottom-3 block">
        <span className="flex items-center gap-2 min-w-0">
          <Avatar
            src={post.author.avatarUrl}
            alt={post.author.username}
            size={24}
            className="ring-2 ring-black shrink-0"
          />
          <span className="text-[11px] text-ink-200 truncate">
            @{post.author.username}
          </span>
        </span>
        {post.body && (
          <span className="mt-1 block text-[13px] font-semibold text-white leading-snug line-clamp-2 drop-shadow">
            {post.body}
          </span>
        )}
      </span>
    </button>
  );
}

/** Map a video post into the MockClip shape ClipViewerModal consumes.
 *  Posts without video media yield nothing (defensive — the API
 *  already filters to posts with a video). */
function toReelClip(post: PostCardData): MockClip[] {
  const video = post.media.find((m) => m.kind === "video");
  if (!video) return [];
  return [
    {
      id: post.id,
      // These reel items ARE timeline Posts — thread the id through so
      // the viewer's quote/repost actions can hit the real APIs.
      postId: post.id,
      title: post.body ?? "",
      thumbnailUrl: video.thumbnailUrl ?? "",
      videoUrl: video.url,
      durationSec: 0,
      views: 0,
      likes: post.counts?.likes ?? 0,
      // Real counts + viewer state so the viewer rail shows the post's
      // actual engagement (not the mock-fixture demo numbers) and the
      // viewer's persisted toggles survive close/reopen.
      comments: post.counts?.comments ?? 0,
      reposts: post.counts?.reposts ?? 0,
      bookmarks: post.counts?.bookmarks ?? 0,
      viewer: {
        liked: post.viewer?.liked ?? false,
        reposted: post.viewer?.reposted ?? false,
        // Legacy fallback mirrors PostCard's initial state.
        bookmarked: post.viewer?.bookmarked ?? !!post.bookmarked,
      },
      authorUsername: post.author.username,
      authorDisplayName: post.author.displayName ?? post.author.username,
      authorAvatarUrl: post.author.avatarUrl ?? "",
      authorBadges: post.author.badges,
      postedRel: formatRelative(post.createdAt),
    },
  ];
}

/** Round 29 (ws6): sizes its child to <main>'s full border box (flush to
 *  the left-nav border and the dock border), escaping the dock pages'
 *  centered 680px cap + main's px-4. Measured (ResizeObserver) because the
 *  Tailwind `@container` utility is inert in this build, so container
 *  units can't express "the main column's width" in pure CSS. Renders
 *  unbled until the first client measure (SSR-safe).
 *  Round 32 (item 3): exported — the profile page wraps ITS carousel in
 *  the same treatment so both carousels bleed identically. */
export function FullMainBleed({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [bleed, setBleed] = useState<{ w: number; ml: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    const main = el?.closest("main");
    const host = el?.parentElement;
    if (!el || !main || !host) return;
    const compute = () => {
      const mr = main.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      setBleed({ w: Math.round(mr.width), ml: Math.round(mr.left - hr.left) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(main);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-testid="full-main-bleed"
      style={bleed ? { width: bleed.w, marginLeft: bleed.ml } : undefined}
    >
      {children}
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
