"use client";

// Tabs above the feed: For You / Following / Creators.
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
//   • Creators — the newest-first creator-token conveyor
//     (CreatorTokenTimelineList → /api/launchpad/newest). It owns its
//     OWN fetch, poll, empty state, error+Retry and footer, so this
//     file wires no cursor/sentinel for it. Replaced the old Clips
//     grid (/api/posts?type=clips + ClipViewerModal) — that surface
//     still lives at /clips and in the Clips dock module.
//     ClipThumbCard below is KEPT because /cue-card-review imports it.
//
// (Trending tab removed — its route still serves the Docking Station
// trending module. The Live grid lives on /streams + the dock.)
//
// Keyboard- and swipe-friendly across all three tabs.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Coins,
  Compass,
  Loader2,
  Play,
  RotateCw,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { LiveSpaceCard, type LiveSpaceCardData } from "./LiveSpacesGrid";
import { CreatorTokenTimelineList } from "./CreatorTokenTimelineList";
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
import { MOCK_FOR_YOU_POSTS } from "@/lib/mock-content";
// TEMPORARY (Phase 2 rendering demo) — remove with the file once the
// DB-backed token/market repost path lands.
import { PHASE2_DEMO_QCARDS } from "@/components/feed/phase2DemoQCards";
import { DEMO_MODE } from "@/lib/demoMode";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;
type Tab = "foryou" | "following" | "creators";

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
    ? dedupeFeedItems([
        ...PHASE2_DEMO_QCARDS.map((p) => ({ kind: "post" as const, post: p })),
        ...initialForYou,
        ...MOCK_FOR_YOU_POSTS.map((p) => ({ kind: "post" as const, post: p })),
      ])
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

  // NO Creators-tab state here on purpose. The old Clips tab kept
  // clipsPosts/clipsCursor/clipsDone/clipsLoaded/clipsFailed/clipsLoading
  // plus a loadClips(/api/posts?type=clips) fetch; all of it is gone with
  // the grid. CreatorTokenTimelineList owns its own fetch, poll, empty
  // state, error+Retry and "You're caught up." footer, so leaving any of
  // that behind would just be a dead second fetch on every tab switch.

  // Per-tab loading flags. One shared flag let an in-flight For You
  // page fetch make the Following INITIAL load (fired only from the
  // tab-change effect below) bail on its guard with `followingLoaded`
  // still false — nothing retried and the tab stayed permanently blank
  // until switched away and back.
  const [forYouLoading, setForYouLoading] = useState(false);
  const [followingLoading, setFollowingLoading] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tab === "following" && !followingLoaded) {
      loadFollowing(null, true);
    }
    // The Creators tab needs no lazy kick — mounting
    // CreatorTokenTimelineList IS its activation, and it fetches on mount.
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

  // IntersectionObserver — infinite scroll for the two PostCard tabs.
  // The Creators tab renders NO sentinel (its list has no pagination
  // yet), so on that tab `sentinelRef.current` is null and this effect
  // no-ops on the guard below.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return;
        if (tab === "foryou") loadForYou();
        else if (tab === "following" && followingCursor !== null) {
          loadFollowing(followingCursor);
        }
      },
      { rootMargin: "400px 0px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, forYouCursor, forYouDone, followingCursor, followingDone]);

  // Swipe-to-switch (touch) — cycle foryou → following → creators.
  useEffect(() => {
    const node = swipeRef.current;
    if (!node) return;
    let startX = 0;
    let dx = 0;
    const order: Tab[] = ["foryou", "following", "creators"];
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

  // The sentinel spinner shows the CURRENT tab's in-flight state only.
  // Two-way now: the Creators tab renders none of this chrome (its list
  // owns its own spinner / caught-up line / empty state).
  const loading = tab === "foryou" ? forYouLoading : followingLoading;
  const done = tab === "foryou" ? forYouDone : followingDone;
  const itemCount =
    tab === "foryou" ? forYouItems.length : followingPosts.length;
  const initialEmpty =
    tab === "foryou"
      ? forYouItems.length === 0
      : followingLoaded && followingPosts.length === 0;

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
        <div className="flex-1 grid grid-cols-3 gap-1.5 px-2 py-1.5">
          <TabButton
            active={tab === "foryou"}
            onClick={() => setTab("foryou")}
            icon={<Sparkles size={13} />}
            label="For you"
            dense
          />
          <TabButton
            active={tab === "following"}
            onClick={() => setTab("following")}
            icon={<UserCheck size={13} />}
            label="Following"
            dense
          />
          <TabButton
            active={tab === "creators"}
            onClick={() => setTab("creators")}
            icon={<Coins size={13} />}
            label="Creators"
            dense
          />
        </div>
      </div>

      {/* Desktop tab strip — profile-page TILES (the StatTile recipe from
          ProfileHeader: rounded-xl bg-ink-950 + ink-700/70 hairline →
          green-tinted border + ink-800 fill + 1px lift on hover). The
          LeftSidebar owns page-level navigation; this strip switches the
          feed surfaces in place. */}
      <div className="hidden lg:grid grid-cols-3 gap-2 px-4 py-2 border-b border-ink-600 -mx-4 lg:shrink-0">
        <TabButton
          active={tab === "foryou"}
          onClick={() => setTab("foryou")}
          icon={<Sparkles size={14} />}
          label="For you"
        />
        <TabButton
          active={tab === "following"}
          onClick={() => setTab("following")}
          icon={<UserCheck size={14} />}
          label="Following"
        />
        <TabButton
          active={tab === "creators"}
          onClick={() => setTab("creators")}
          icon={<Coins size={14} />}
          label="Creators"
        />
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
      {tab === "creators" ? (
        // ── CREATORS TAB ──
        // The newest-first creator-token conveyor. It brings its own
        // `-mx-4` bleed + per-row px-4 (identical to the PostCard column
        // below), so do NOT wrap it in another -mx-4. It also owns its
        // fetch/poll, its honest empty state (DEMO_MODE is off — no
        // launches means it SAYS so), its error+Retry and its footer, so
        // no sentinel is rendered on this tab.
        <CreatorTokenTimelineList />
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
 *  NO LONGER MOUNTED BY THIS FILE — the For You Clips tab it belonged to
 *  is now the Creators tab. Kept and still exported because
 *  /cue-card-review (catalog.tsx) imports it to mount the REAL thumbnail
 *  bubble; delete it only together with that catalog entry. */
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

/* toReelClip (PostCardData → MockClip for ClipViewerModal) lived here and
 * is GONE with the Clips tab — this file no longer mounts the reel. The
 * live reel path is ClipReel/useFetchedClips on /clips and in the Clips
 * dock module; ClipViewerModal itself is untouched. */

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

/** One feed tab as a PROFILE-PAGE TILE — the exact StatTile recipe from
 *  ProfileHeader (rounded-xl · border-ink-700/70 · bg-ink-950 · hover
 *  border-green-400/40 + bg-ink-800 + -translate-y-px · active:scale-[0.98]
 *  · focus-visible ring-2 ring-white with a black offset), wearing a glyph
 *  and a label instead of a value and a caption.
 *
 *  ACTIVE SIGNAL — the old strip said "active" with white text + a white
 *  underline pill (h-1 w-14) hanging off the bottom border. Inside a tile
 *  there is no strip edge to hang it from, so the same pill moved INSIDE
 *  the tile and picked up the system's on-colour, stacked with three more
 *  cues so it can never be mistaken for a hover:
 *    · border-green-400/70 (hover only reaches /40)
 *    · bg-ink-800 fill + a green outer glow
 *    · the glyph flips to green-400 and the label to white/extrabold
 *    · the underline pill, green-400, inside the bottom edge
 *  Inactive tiles stay recessed (bg-ink-950, ink-400 text), so the three
 *  tiles never read as identical. */
function TabButton({
  active,
  onClick,
  icon,
  label,
  dense = false,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  /** Mobile bar density — smaller type, fills the 44px row. */
  dense?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={label}
      className={cn(
        "group relative inline-flex items-center justify-center gap-1.5 rounded-xl border text-center transition-all duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
        dense ? "h-full px-1" : "h-11 px-2",
        active
          ? "-translate-y-px border-green-400/70 bg-ink-800 shadow-[0_0_14px_-3px_rgba(74,222,128,0.55)]"
          : "border-ink-700/70 bg-ink-950 hover:-translate-y-px hover:border-green-400/40 hover:bg-ink-800"
      )}
    >
      <span
        aria-hidden
        className={cn(
          "shrink-0 transition-colors",
          active
            ? "text-green-400"
            : "text-ink-500 group-hover:text-green-300"
        )}
      >
        {icon}
      </span>
      <span
        className={cn(
          "truncate transition-colors",
          dense ? "text-[11px]" : "text-[13px]",
          active
            ? "font-extrabold text-white"
            : "font-bold text-ink-400 group-hover:text-ink-200"
        )}
      >
        {label}
      </span>
      {active && (
        <span
          aria-hidden
          className={cn(
            "absolute left-1/2 h-[3px] w-8 -translate-x-1/2 rounded-full bg-green-400",
            dense ? "bottom-[3px]" : "bottom-1"
          )}
        />
      )}
    </button>
  );
}

/** De-duplicate composed feed items by post id, FIRST OCCURRENCE WINS.
 *
 *  The seeded branch above concatenates three sources, and a caller can
 *  legitimately have already included one of them: /preview's
 *  ForYouPreviewClient builds its own list as DEV_PREVIEW_QCARDS +
 *  MOCK_FOR_YOU_POSTS and hands it in as `initialForYou`, so with DEMO_MODE
 *  on, MOCK_FOR_YOU_POSTS arrived twice and React logged
 *  "Encountered two children with the same key" for p_fy_2…p_fy_8 — which it
 *  warns "may cause children to be duplicated and/or omitted". On screen that
 *  is the same post appearing twice in a demo.
 *
 *  Deduping HERE rather than in the preview harness means no present or
 *  future caller can reintroduce it, and it also protects the real feed if a
 *  server item ever collides with a seed id. First-occurrence-wins preserves
 *  the deliberate ordering (Q-cards pinned to the top).
 */
function dedupeFeedItems(items: FeedItem[]): FeedItem[] {
  const seen = new Set<string>();
  const out: FeedItem[] = [];
  for (const item of items) {
    const id = item.kind === "post" ? item.post?.id : undefined;
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(item);
  }
  return out;
}
