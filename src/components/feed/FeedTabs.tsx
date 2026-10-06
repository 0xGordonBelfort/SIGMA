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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import {
  Check,
  ChevronDown,
  Coins,
  Compass,
  Globe,
  Loader2,
  Play,
  RotateCw,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { useHandOffLiveRoom } from "@/components/liveroom/useHandOffLiveRoom";
import {
  LiveSpaceCard,
  spaceToEngagementSubject,
  useOpenSpaceRoom,
  type LiveSpaceCardData,
} from "./LiveSpacesGrid";
import { CreatorTokenTimelineList } from "./CreatorTokenTimelineList";
import { CreatorsWorkspace } from "@/components/feed/creators/CreatorsWorkspace";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { useNavDrawer } from "@/components/nav/NavDrawerContext";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import { ThesisMarketsPanel } from "@/components/feed/ThesisMarketsPanel";
import { ThesisMarketGlyph } from "@/components/icons/ThesisMarketGlyph";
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
import {
  CreatorChatSheet,
  MarketChatSheet,
} from "@/components/prediction-markets/MarketChatAccess";
// ── THE DISCOVER CARDS' REPLY SURFACES ───────────────────────────────
// A Discover card is NOT a post — there is no /posts/[id] thread behind it,
// which is why its comment used to be hidden (token / market) or dead
// (space). Each subject DOES have exactly one real chat, and it lives inside
// that subject's own detail surface:
//   • token  → LaunchDetailModal, whose right column IS TokenChatHoldersPanel
//   • market → ExpandedMarketModal, whose bottom IS MarketChatNewsPanel
//   • space  → the v2 live room's Live Chat drawer (via useOpenSpaceRoom)
// Both modals are the REAL live components (no re-implementation) and are
// loaded on demand — they are large, and a timeline must not pay for a
// surface most sessions never open. Same lazy treatment StreamsView already
// gives LaunchDetailModal.
const LaunchDetailModal = dynamic(
  () =>
    import("@/components/launchpad/LaunchDetailModal").then(
      (m) => m.LaunchDetailModal
    ),
  { ssr: false }
);
const ExpandedMarketModal = dynamic(
  () =>
    import("@/components/prediction-markets/ExpandedMarketModal").then(
      (m) => m.ExpandedMarketModal
    ),
  { ssr: false }
);
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { demoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
import {
  MOCK_CLIPS,
  MOCK_FOR_YOU_POSTS,
  MOCK_LIVE_SPACES,
  MOCK_TRENDING_POSTS,
  getPersonaByHandle,
} from "@/lib/mock-content";
// TEMPORARY (Phase 2 rendering demo) — remove with the file once the
// DB-backed token/market repost path lands.
import { PHASE2_DEMO_QCARDS } from "@/components/feed/phase2DemoQCards";
import { DEMO_MODE } from "@/lib/demoMode";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;
/** The three SURFACES this page switches between (founder 2026-10-06):
 *
 *    Trenches        — "creators", the center docking station. FIRST, and
 *                      the default: the tokens are what the page is for.
 *    Feed            — one tab, two modes. "foryou" is the GLOBAL feed and
 *                      the mode it opens on; "following" is the same column
 *                      cut to accounts you follow, reached from the small
 *                      arrow on the tab itself.
 *    Thesis Markets  — the open markets, in the feed column.
 *
 *  The member names are the OLD ones on purpose: every fetch, cursor, seed
 *  and empty-state below is keyed to them, and renaming the union would have
 *  touched a hundred lines that have nothing to do with the relabel. */
type Tab = "creators" | "foryou" | "following" | "thesis";

/** The Feed tab owns two of those members. */
const FEED_TABS: Tab[] = ["foryou", "following"];

/** Client mirror of the server's ForYouFeedItem union
 *  (src/lib/feed/scoring.ts) — `post` is widened to PostCardData so
 *  the DEMO_MODE mock seeds (plain PostCardData fixtures) can share
 *  the same list. */
export type FeedItem =
  | { kind: "post"; post: PostCardData }
  | { kind: "token"; id: string; launch: FakeSigmaLaunch }
  | { kind: "market"; id: string; market: LivePredictionCardData }
  | { kind: "space"; id: string; space: LiveSpaceCardData };

/* ═══════════════════════════════════════════════════════════════════════
 * DEMO_MODE FEED SEED
 *
 * WHY IT EXISTS. This environment has zero Post rows, so the client seed IS
 * the whole feed. Measured before this block:
 *   • For You ran out after 8 fixture posts ("You're caught up." two scroll
 *     flicks in),
 *   • FOLLOWING WAS COMPLETELY EMPTY — /api/posts/following honestly returns
 *     `[]`, so the tab one click from the opening screen said "Your Following
 *     feed is empty.",
 *   • and NO discovery cue card ever rendered: the server injects one after
 *     every DISCOVERY_EVERY-th ORGANIC item and there are no organic items.
 *
 * GATING. Every constant below is `DEMO_MODE ? … : []` and every consumer
 * reads those constants, so with the flag OFF the two tabs compose exactly
 * what they always did — For You = `initialForYou` untouched, Following =
 * whatever the API returns, honest empty states included. No invented handle,
 * price or count survives the flag.
 *
 * ONE CAST. Every row is an EXISTING fixture: mock-content's PERSONAS /
 * MOCK_FOR_YOU_POSTS / MOCK_TRENDING_POSTS / MOCK_CLIPS / MOCK_LIVE_SPACES,
 * fakeLaunches' FAKE_SIGMA_LAUNCHES, the already-gated demoPredictionMarkets()
 * board and PHASE2_DEMO_QCARDS. Nothing here introduces a second cast.
 * ══════════════════════════════════════════════════════════════════════ */

/** One discovery cue card after every Nth organic post in the SEEDED feed.
 *  The server uses 7 (DISCOVERY_EVERY, src/lib/feed/scoring.ts) against an
 *  endless live timeline; the seed is finite and interleaved discovery is the
 *  headline feature of this surface, so the demo cadence is tighter. */
const DEMO_DISCOVERY_EVERY = 3;

/** Module-scope clock — read ONCE per module load, exactly like
 *  mock-content's own `isoMinutesAgo`, so a relative timestamp can't drift
 *  between two renders of the same page. */
const DEMO_CLOCK = Date.now();

/** MockClip.postedRel ("2h" / "12h" / "3d") → ISO createdAt. */
function relToIso(rel: string): string {
  const m = /^(\d+)\s*([mhd])$/.exec(rel.trim());
  const n = m ? Number(m[1]) : 1;
  const unit = m ? m[2] : "h";
  const minutes = unit === "m" ? n : unit === "h" ? n * 60 : n * 1440;
  return new Date(DEMO_CLOCK - minutes * 60_000).toISOString();
}

/** The nine MOCK_CLIPS re-shaped as timeline VIDEO posts — same clips the
 *  /clips reel and the Clips dock module play, same authors, same like
 *  counts. A clip that exists on the platform also exists in the timeline,
 *  which is both extra depth and extra media variety for free. Counts the
 *  fixture doesn't carry are derived from its own `likes`, never invented
 *  independently, so the reel and the timeline can't disagree. */
const DEMO_CLIP_POSTS: PostCardData[] = DEMO_MODE
  ? MOCK_CLIPS.map((clip) => {
      const persona = getPersonaByHandle(clip.authorUsername);
      return {
        id: `clip-post-${clip.id}`,
        body: clip.title,
        type: "VIDEO" as const,
        createdAt: relToIso(clip.postedRel),
        author: {
          id: persona?.id ?? `u_${clip.authorUsername}`,
          username: clip.authorUsername,
          displayName: persona?.displayName ?? clip.authorDisplayName,
          avatarUrl: persona?.avatarUrl ?? clip.authorAvatarUrl,
          badges: persona?.badges ?? clip.authorBadges ?? [],
        },
        media: [
          {
            id: `clip-media-${clip.id}`,
            url: clip.videoUrl,
            thumbnailUrl: clip.thumbnailUrl,
            kind: "video" as const,
            width: 1080,
            height: 1920,
            durationSec: clip.durationSec,
          },
        ],
        counts: {
          likes: clip.likes,
          comments: clip.comments ?? Math.round(clip.likes * 0.06),
          bookmarks: clip.bookmarks ?? Math.round(clip.likes * 0.11),
          reposts: clip.reposts ?? Math.round(clip.likes * 0.09),
        },
      };
    })
  : [];

/** The fixture timeline below any real items — the text/photo mix, the
 *  higher-engagement trending mix and the clip posts, merged and sorted
 *  newest-first so the three sources read as ONE feed instead of three
 *  stacked blocks. Spread first: `.sort()` must never touch the shared
 *  source arrays. */
const DEMO_TIMELINE_TAIL: PostCardData[] = DEMO_MODE
  ? [...MOCK_FOR_YOU_POSTS, ...MOCK_TRENDING_POSTS, ...DEMO_CLIP_POSTS].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    )
  : [];

/** Handles the demo viewer FOLLOWS — a deliberate SUBSET of the canonical
 *  eight. Following is therefore a narrower, chronological cut of the same
 *  world (≈half the posts, drawn from four of the eight personas) rather than
 *  a byte-identical copy of For You, which would read as a bug. */
const DEMO_FOLLOWED_HANDLES = new Set([
  "tobimakes",
  "kirawave",
  "ariascout",
  "ashbuilds",
]);

/** Following seed — every seeded post authored by someone the viewer follows,
 *  newest-first (this tab is chronological, not ranked). Includes their
 *  token/market quote-posts, so the Q-card rendering shows up here too. */
const DEMO_FOLLOWING_POSTS: PostCardData[] = DEMO_MODE
  ? dedupePosts(
      [...PHASE2_DEMO_QCARDS, ...DEMO_TIMELINE_TAIL].filter((p) =>
        DEMO_FOLLOWED_HANDLES.has(p.author.username)
      )
    ).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  : [];

/** Rotating discovery deck — token → market → space, the exact rotation
 *  buildDiscoveryCards() runs server-side (src/lib/feed/scoring.ts).
 *
 *  Sources: the fixture launches SKIPPING the first three (indices 0–2 are
 *  already quoted by the pinned Q-cards at the top of the feed — the same
 *  token twice in one scroll reads as a duplicate), the DEMO_MODE-gated
 *  prediction board, and the canonical live spaces. Ids carry the slot so two
 *  cycles over a short source list can never collide on a React key. */
function buildDemoDiscoveryDeck(
  count: number
): Exclude<FeedItem, { kind: "post" }>[] {
  if (!DEMO_MODE || count <= 0) return [];
  const launches = FAKE_SIGMA_LAUNCHES.slice(3);
  const markets = demoPredictionMarkets();
  const spaces = MOCK_LIVE_SPACES;
  const out: Exclude<FeedItem, { kind: "post" }>[] = [];
  // Bounded: an empty source contributes nothing to its slot, so the loop
  // needs a hard ceiling rather than trusting `out.length` to advance.
  for (let slot = 0; out.length < count && slot < count * 3 + 3; slot++) {
    const cycle = Math.floor(slot / 3);
    if (slot % 3 === 0) {
      const launch = launches.length
        ? launches[cycle % launches.length]
        : undefined;
      if (launch) {
        out.push({
          kind: "token",
          id: `demo-discovery-token-${launch.mint}-s${slot}`,
          launch,
        });
      }
    } else if (slot % 3 === 1) {
      const market = markets.length
        ? markets[cycle % markets.length]
        : undefined;
      if (market) {
        out.push({
          kind: "market",
          id: `demo-discovery-market-${market.id}-s${slot}`,
          market,
        });
      }
    } else {
      const space = spaces.length ? spaces[cycle % spaces.length] : undefined;
      if (space) {
        out.push({
          kind: "space",
          id: `demo-discovery-space-${space.id}-s${slot}`,
          space,
        });
      }
    }
  }
  return out;
}

/** Compose the seeded For You feed: pinned Q-cards → real items → fixture
 *  timeline, de-duped, with the discovery deck interleaved BELOW the pinned
 *  block (so the reposted-token / reposted-market showcase reads as one unit
 *  before the rhythm starts).
 *
 *  dedupeFeedItems runs over the WHOLE composition — /preview hands
 *  DEV_PREVIEW_QCARDS + MOCK_FOR_YOU_POSTS in as `initialForYou`, and those
 *  same rows are appended again here. */
function seedDemoForYou(initial: FeedItem[]): FeedItem[] {
  const pinned = PHASE2_DEMO_QCARDS.map((post) => ({
    kind: "post" as const,
    post,
  }));
  const composed = dedupeFeedItems([
    ...pinned,
    ...initial,
    ...DEMO_TIMELINE_TAIL.map((post) => ({ kind: "post" as const, post })),
  ]);
  const leadIn = Math.min(pinned.length, composed.length);
  let organic = 0;
  for (let i = leadIn; i < composed.length; i++) {
    if (composed[i].kind === "post") organic++;
  }
  const deck = buildDemoDiscoveryDeck(
    Math.floor(organic / DEMO_DISCOVERY_EVERY)
  );
  if (!deck.length) return composed;

  const out: FeedItem[] = composed.slice(0, leadIn);
  let seen = 0;
  let next = 0;
  for (let i = leadIn; i < composed.length; i++) {
    const item = composed[i];
    out.push(item);
    if (item.kind !== "post") continue;
    seen++;
    if (seen % DEMO_DISCOVERY_EVERY === 0 && next < deck.length) {
      out.push(deck[next++]);
    }
  }
  return out;
}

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
  // Trenches opens the page (founder 2026-10-06).
  const [tab, setTab] = useState<Tab>("creators");
  /** The Feed tab's own menu (Global ⇄ Following). */
  const [feedMenuOpen, setFeedMenuOpen] = useState(false);
  const onFeed = FEED_TABS.includes(tab);

  // Round 32 (item 7): the r30 per-page slot registration is GONE — the
  // trending dropdown + gold Σ boost are SHELL DEFAULTS now (TopBarContext
  // renders both whenever a page registers nothing). The default dropdown
  // writes the app-wide trending-category store, which the carousel below
  // reads directly, so the For You wiring this page used to thread by hand
  // now happens through the standard header for free.

  // Demo-mode seed: pad the initial For You feed with the mock
  // fixtures. Real DB items (when present) appear FIRST so the user
  // sees their own content first; mocks fill in below to make the
  // page feel populated. PHASE2_DEMO_QCARDS are pinned to the VERY
  // TOP so the token / prediction-market Q-card rendering is the
  // first thing visible on the For You tab, and discovery cue cards
  // are interleaved below that block on the DEMO_DISCOVERY_EVERY
  // cadence (the server's injector needs organic items and there are
  // none). Outside demo mode the feed is real items only — see the
  // gating note on the seed block above.
  //
  // LAZY initializer, not a plain const: the composition only ever feeds
  // useState's FIRST render, and seedDemoForYou now walks 26 posts and builds
  // the whole demo prediction board to pick its discovery cards. Computing
  // that on every re-render (tab switch, page load, delete) would be pure
  // waste.
  //
  // For You state — page-index cursor; mock seeds never participate
  // in pagination math (the server's nextCursor drives it).
  const [forYouItems, setForYouItems] = useState<FeedItem[]>(() =>
    DEMO_MODE ? seedDemoForYou(initialForYou) : initialForYou
  );
  const [forYouCursor, setForYouCursor] = useState<number | null>(
    initialForYouCursor
  );
  const [forYouDone, setForYouDone] = useState(initialForYouCursor === null);
  // Load failure (network / non-2xx). Kept separate from `done` so a
  // failed page NEVER latches the tab into its "caught up"/empty state.
  const [forYouFailed, setForYouFailed] = useState(false);

  // Following state — ISO feed-timestamp cursor from the server.
  // DEMO_MODE seeds it (DEMO_FOLLOWING_POSTS is `[]` with the flag off, so
  // this is the old `useState([])` verbatim outside demo builds). Without the
  // seed the tab is EMPTY on this database: /api/posts/following correctly
  // returns `[]` because there are no Post rows to follow.
  const [followingPosts, setFollowingPosts] = useState<PostCardData[]>(
    DEMO_FOLLOWING_POSTS
  );
  // A failed /following fetch used to fall through to the SAME path as an
  // empty response: nextCursor stayed null, followingDone latched true, and
  // the tab showed "you're all caught up" forever with no retry. Tracked so
  // the error is surfaced instead.
  const [followingFailed, setFollowingFailed] = useState(false);
  const [followingCursor, setFollowingCursor] = useState<string | null>(null);
  // Seeded ⇒ the list is complete as rendered, so the footer says
  // "You're caught up." instead of hanging on nothing. `false` with the flag
  // off (empty seed), exactly as before.
  const [followingDone, setFollowingDone] = useState(
    DEMO_FOLLOWING_POSTS.length > 0
  );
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
        if (replace) {
          // The initial load REPLACES — which on this empty database means an
          // `[]` response wiping the demo seed and restoring the blank tab.
          // Real posts still win and sit on top; the seed only ever fills in
          // below them. With the flag off DEMO_FOLLOWING_POSTS is `[]`, so
          // this is `next` unchanged.
          return dedupePosts([...next, ...DEMO_FOLLOWING_POSTS]);
        }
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
    let startY = 0;
    let dx = 0;
    let dy = 0;
    const order: Tab[] = ["creators", "foryou", "thesis"];
    function onStart(e: TouchEvent) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dx = 0;
      dy = 0;
    }
    function onMove(e: TouchEvent) {
      dx = e.touches[0].clientX - startX;
      dy = e.touches[0].clientY - startY;
    }
    function onEnd() {
      if (Math.abs(dx) < 60) return;
      // Axis lock. Thumb-scrolling a tall feed routinely drifts 60px+
      // sideways, and switching tabs on that throws away the reader's
      // position in the tab they were actually scrolling — so the gesture
      // only counts as a swipe when it travelled further across than down.
      if (Math.abs(dx) <= Math.abs(dy)) return;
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
    // `pt-14` reserves the mobile tab bar's height. The bar below is `fixed`
    // (out of flow) and AppShell suppresses its own MobileTopBar padding on
    // /feed, so without this the first feed row renders at top=0 — underneath
    // the bar's 0–56px band. `lg:pt-0` keeps desktop untouched.
    <div
      ref={swipeRef}
      className="pt-14 lg:pt-0 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col"
    >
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
            active={tab === "creators"}
            onClick={() => setTab("creators")}
            icon={<Coins size={13} />}
            label="Trenches"
            dense
          />
          <FeedTabButton
            active={onFeed}
            mode={tab === "following" ? "following" : "global"}
            open={feedMenuOpen}
            onOpenChange={setFeedMenuOpen}
            onPick={(m: FeedMode) =>
              setTab(m === "following" ? "following" : "foryou")
            }
            dense
          />
          <TabButton
            active={tab === "thesis"}
            onClick={() => setTab("thesis")}
            icon={<ThesisMarketGlyph size={13} />}
            label="Thesis"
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
          active={tab === "creators"}
          onClick={() => setTab("creators")}
          icon={<Coins size={14} />}
          label="Trenches"
        />
        <FeedTabButton
          active={onFeed}
          mode={tab === "following" ? "following" : "global"}
          open={feedMenuOpen}
          onOpenChange={setFeedMenuOpen}
          onPick={(m: FeedMode) =>
            setTab(m === "following" ? "following" : "foryou")
          }
        />
        <TabButton
          active={tab === "thesis"}
          onClick={() => setTab("thesis")}
          icon={<ThesisMarketGlyph size={14} />}
          label="Thesis Markets"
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
          inline scrollbarWidth). Inert on mobile.

          `lg:relative` is LOAD-BEARING, not decoration — it is the fix for
          the "blank gray scroll area below the feed" report. Tailwind's
          `sr-only` recipe is `position:absolute` with NO top/left, so those
          spans resolve their STATIC position against their containing
          block. Every ancestor from here up to <body> was `position:static`
          (this div → the dock reading column → <main> → the shell row →
          the shell wrapper), so the containing block was the INITIAL
          containing block — and an absolutely-positioned box anchored to
          the ICB is not clipped by any ancestor's overflow and DOES count
          toward the root scroller's overflow. The three
          `<span class="sr-only"> listeners</span>` inside LiveSpacesGrid
          (LiveSpacesGrid.tsx:262) therefore reported used `top` values of
          2890 / 4882 / 9303px, and documentElement.scrollHeight came out
          at exactly 9303 against a 1000px clientHeight: ~8.3k px of
          scrollable nothing, which is the empty gray the founder hit.
          Making this div a containing block re-anchors those spans inside
          the scroller, where its own overflow clips them. Measured on
          /preview?view=foryou at 1680×1000: scrollHeight 9303 → 1000.
          lg-scoped so mobile (where the page is SUPPOSED to scroll) is
          byte-identical. z-index stays auto, so no new stacking context. */}
      <div
        data-testid="feed-scroll-region"
        className="lg:relative lg:flex-1 lg:min-h-0 lg:overflow-y-auto no-scrollbar"
        style={{ scrollbarWidth: "none" }}
      >
      {tab === "thesis" ? (
        // ── THESIS MARKETS ── the open markets, in the feed column.
        <ThesisMarketsPanel />
      ) : tab === "creators" ? (
        // ── LIVE TOKENS TAB — THE CENTER DOCKING STATION ──
        // Founder 2026-08-27. This tab used to be the square cue-card
        // grid (<CreatorTokenTimelineList layout="grid" />); it is now a
        // secondary, panel-based docking station that lives ONLY in this
        // center column, between the left nav and the right-side Docking
        // Station. The right dock is untouched by it.
        //
        // Clicking a token row still populates the right-side dock's
        // semi-expanded trade ticket — deliberately the SAME useDockOrModal
        // path the grid used, so the two cannot drift (see
        // creators/useCenterDockOpen.tsx).
        //
        // Like the grid before it, the workspace owns its own fetch/poll,
        // its honest empty states and its retry, so no sentinel is
        // rendered on this tab. It also INHERITS this column's px-4
        // gutter, so there is nothing to cancel here.
        <CreatorsWorkspace viewerUserId={viewerUserId} />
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

          {tab === "following" &&
            followingFailed &&
            !followingLoading &&
            // DEMO_MODE only: a "couldn't load" strip sitting under a fully
            // populated seeded feed contradicts itself on screen (the demo
            // viewer is signed out, so this fetch 401s every time). The error
            // still shows whenever there is nothing to read. With the flag
            // off this whole clause is `!(false && …)` = true — the original
            // condition, Retry included.
            !(DEMO_MODE && followingPosts.length > 0) && (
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
  // Same hand-off as the creator-token list: the expanded trading view has no
  // Docking Station column, so a docked live room would re-host itself as a
  // modal over it. Collapse it to the bubble first — it keeps playing.
  //
  // ITS BOOLEAN RETURN IS DELIBERATELY IGNORED HERE. On the Creators GRID that
  // value decides between docking the semi-expanded ticket and routing to the
  // full trading view; a Discovery card is not that grid. It is a single
  // injected suggestion inside the For You timeline, and its contract is
  // "tapping this opens the token" — so it always routes, exactly as before.
  const handOffLiveRoom = useHandOffLiveRoom();
  // Founder 2026-08-10: Discover token cards open the semi-expanded ticket
  // first (dock on /feed, modal fallback); Expand goes to the full view.
  const { openTokenSemi, portal: tokenSemiPortal } = useOpenTokenSemi();
  // The live-space slot's engagement subject. Memoised on the space id so the
  // row below the card keeps ONE stable subject across re-renders (its
  // hydrate / realtime / viewport effects key off `market.slug`). Computed
  // unconditionally — hooks can't live inside the branch below.
  const spaceSubject = useMemo(
    () => (item.kind === "space" ? spaceToEngagementSubject(item.space) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [item.kind, item.kind === "space" ? item.space : null]
  );
  // The SAME room-open path the space card's body click uses — reused, not
  // re-invented, so comment lands in the room the card actually points at.
  const openSpaceRoom = useOpenSpaceRoom();
  // Comment → the subject's own chat, which lives inside its detail surface
  // (see the LaunchDetailModal / ExpandedMarketModal note at the imports).
  // One flag: only one branch of this card can be rendered at a time.
  const [chatOpen, setChatOpen] = useState(false);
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
            // the wrapper owns the click. tokenHref = the shared builder
            // for the new expanded trading view; there is no longer a
            // legacy in-page ?v2= branch behind it.
            onClick={(e) => {
              // {tokenSemiPortal}'s modal clicks (✕, backdrop) bubble back
              // through the React tree — without this guard dismissing the
              // ticket instantly reopened it (and re-fired handOffLiveRoom).
              if (!e.currentTarget.contains(e.target as Node)) return;
              // Cmd/Ctrl/Shift-click = the browser's open-in-new-tab muscle
              // memory. A div role=link has no href to honor it, so hand the
              // FULL trade view to a new tab and leave this one alone.
              if (e.metaKey || e.ctrlKey || e.shiftKey) {
                window.open(tokenHref(item.launch.mint), "_blank", "noopener");
                return;
              }
              handOffLiveRoom();
              openTokenSemi(item.launch);
            }}
            onAuxClick={(e) => {
              // Middle-click — same new-tab intent as the modifier guard.
              if (e.button !== 1) return;
              if (!e.currentTarget.contains(e.target as Node)) return;
              window.open(tokenHref(item.launch.mint), "_blank", "noopener");
            }}
            onKeyDown={(e) => {
              // Only act on Enter pressed ON the wrapper itself —
              // inner controls (the cue card's star button) stop
              // click propagation but their Enter KEYDOWN bubbles
              // here, and acting on it would toggle the favorite
              // AND navigate in the same keypress.
              if (e.key === "Enter" && e.target === e.currentTarget) {
                handOffLiveRoom();
                openTokenSemi(item.launch);
              }
            }}
            className="rounded-2xl border border-ink-700 cursor-pointer p-3"
          >
            <TimelineLaunchCard
              launch={item.launch}
              onOpen={() => {
                handOffLiveRoom();
                openTokenSemi(item.launch);
              }}
            />
            {tokenSemiPortal}
          </div>
          <div className="mt-1 px-3">
            {/* COMMENT — SURFACED (was `hideReply`). The founder's rule is
                that a comment either works or isn't drawn; this one works:
                it opens the token's detail modal, whose right column is the
                REAL TokenChatHoldersPanel (message list + composer), i.e.
                the only place a creator token is discussed. The COUNT stays
                at 0 on purpose — a `t-` subject persists nothing, and
                painting a reply that was never written is the exact lie
                this pass removed from the space card. */}
            <MarketEngagementRow
              market={launchToPredictionShape(item.launch)}
              onReply={() => setChatOpen(true)}
            />
          </div>
          {chatOpen &&
            (item.launch.phase === "presale" ? (
              // PRE-SALE (founder 2026-08-23): pre-sales have NO fully
              // expanded modal — the 💬 opens the SAME branched sheet the
              // pre-sale semi modal's chat drawer mounts (frat wall / the
              // p-<mint> comments room), so timeline and modal genuinely
              // read one room.
              //
              // p-, not c-. c-<mint> is the launch's TOKEN-GATED community
              // room: it 403'd every pre-sale buyer (their purchase is
              // escrowed, so they hold nothing) and ChatRoom silently degraded
              // to device-local chat, which is why "one room" was never true
              // here. See parseRoomKey in the rooms API.
              <CreatorChatSheet
                subject={{
                  creatorHandle: item.launch.creator ?? null,
                  creatorAvatarUrl: item.launch.mockHost?.avatarUrl ?? null,
                  commentsRoomKey: `p-${item.launch.mint}`,
                  commentsRoomName: "Comments",
                  sheetTitle: item.launch.name,
                }}
                onClose={() => setChatOpen(false)}
              />
            ) : (
              <LaunchDetailModal
                open
                launch={item.launch}
                onClose={() => setChatOpen(false)}
              />
            ))}
        </>
      ) : item.kind === "market" ? (
        <>
          <div className="rounded-2xl border border-ink-700 p-3">
            <TimelineMarketCard market={item.market} />
          </div>
          <div className="mt-1 px-3">
            {/* COMMENT — the branched chat access (founder 2026-08-23): the
                creator's FRAT (join wall / subscriber paywall) when one
                exists, else the market's comment room — the SAME body the
                semi-expanded market modal's chat drawer mounts, on the same
                `m-<id>` room, so the two surfaces stay in sync. Replaces the
                ExpandedMarketModal open (markets have no fully expanded
                view under the 2026-08-23 modal rules). REPLY counts still
                persist via POST /api/prediction-markets/<slug>/engagement. */}
            <MarketEngagementRow
              market={item.market}
              onReply={() => setChatOpen(true)}
            />
          </div>
          {chatOpen && (
            <MarketChatSheet
              market={item.market}
              onClose={() => setChatOpen(false)}
            />
          )}
        </>
      ) : (
        // ── LIVE SPACE ── Founder 2026-08-04, revised the same day.
        // Round 1 gave this slot the `overlay` shape (the LiveSpaceCardOverlay
        // grammar its token/market siblings above already use) and painted the
        // ♥/◆/⋮ plate onto the art. The revision: the ART carries ONLY creator
        // info, title and the tuned-in count — the engagement metrics belong
        // BELOW the card, in the normal timeline sequence.
        //
        // So this branch is now structurally IDENTICAL to the two above it:
        // cue card, then <MarketEngagementRow/> underneath in the same
        // `mt-1 px-3` band — ♥ · repost · comment · 📣 · ◆ · ⋮, the locked
        // order. `hideMetrics` is the seam that strips the on-art plate; the
        // live grid, the dock module and the launchpad drawer stay on the
        // DEFAULT below-the-art shape and are untouched.
        //
        // COMMENT = THE LIVE ROOM'S CHAT DRAWER (founder, 2026-08-04).
        // The row shows the full six here. Its comment used to paint a +1
        // and open nothing — a dead button with a fake count, because
        // FeedTabs passed no `onReply` and the `sp-` guard swallowed the
        // POST. It now opens the SAME v2 room the card body opens (one
        // shared `useOpenSpaceRoom`, so the room can never disagree with
        // the card about which space it is), asking it to land with the
        // Live Chat drawer up. That drawer IS a space's reply surface —
        // there is no second comment thread for a space, and inventing one
        // would be the fake this task exists to delete. The count stays 0
        // (see spaceToEngagementSubject: `sp-` persists nothing).
        <>
          <LiveSpaceCard space={item.space} layout="overlay" hideMetrics />
          {spaceSubject && (
            <div className="mt-1 px-3">
              <MarketEngagementRow
                market={spaceSubject}
                onReply={() =>
                  openSpaceRoom(item.space, { openChat: true })
                }
              />
            </div>
          )}
        </>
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
/** Which cut of the feed the Feed tab is showing. */
type FeedMode = "global" | "following";

/** The FEED tab: one button, two modes, and the arrow that switches them
 *  (founder 2026-10-06). Clicking the tab body selects the tab in its
 *  CURRENT mode; clicking the arrow opens the pair. Deliberately the same
 *  tile chrome as its neighbours — it is a tab that happens to carry a
 *  menu, not a dropdown pretending to be a tab. */
function FeedTabButton({
  active,
  mode,
  open,
  onOpenChange,
  onPick,
  dense = false,
}: {
  active: boolean;
  mode: FeedMode;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (mode: FeedMode) => void;
  dense?: boolean;
}) {
  const label = mode === "following" ? "Feed · Following" : "Feed · Global";
  return (
    <div className="relative">
      <div
        className={cn(
          "group relative flex w-full items-center justify-center gap-1 rounded-xl border text-center transition-all duration-150 ease-out",
          dense ? "h-full px-1" : "h-11 px-2",
          active
            ? "-translate-y-px border-green-400/70 bg-ink-800 shadow-[0_0_14px_-3px_rgba(74,222,128,0.55)]"
            : "border-ink-700/70 bg-ink-950 hover:-translate-y-px hover:border-green-400/40 hover:bg-ink-800"
        )}
      >
        <button
          type="button"
          onClick={() => onPick(mode)}
          aria-pressed={active}
          title={label}
          className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 focus-visible:outline-none"
        >
          <span
            aria-hidden
            className={cn(
              "shrink-0 transition-colors",
              active ? "text-green-400" : "text-ink-500 group-hover:text-green-300"
            )}
          >
            {mode === "following" ? (
              <UserCheck size={dense ? 13 : 14} />
            ) : (
              <Globe size={dense ? 13 : 14} />
            )}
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
            Feed
          </span>
        </button>
        <button
          type="button"
          onClick={() => onOpenChange(!open)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Switch feed between global and following"
          title="Global or Following"
          className={cn(
            "shrink-0 rounded-md p-0.5 transition-colors focus-visible:outline-none",
            active ? "text-ink-300 hover:text-white" : "text-ink-500 hover:text-ink-200"
          )}
        >
          <ChevronDown
            size={dense ? 12 : 13}
            className={cn("transition-transform", open && "rotate-180")}
          />
        </button>
      </div>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close feed menu"
            onClick={() => onOpenChange(false)}
            className="fixed inset-0 z-[90] cursor-default"
          />
          <div
            role="menu"
            className="absolute left-0 top-full z-[100] mt-1.5 w-44 overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl"
          >
            {(
              [
                { id: "global" as const, label: "Global", icon: <Globe size={12} /> },
                {
                  id: "following" as const,
                  label: "Following",
                  icon: <UserCheck size={12} />,
                },
              ]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                role="menuitemradio"
                aria-checked={active && mode === m.id}
                onClick={() => {
                  onPick(m.id);
                  onOpenChange(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] font-bold transition-colors",
                  active && mode === m.id
                    ? "bg-white/[0.06] text-white"
                    : "text-ink-300 hover:bg-white/[0.04] hover:text-white"
                )}
              >
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-green-400">
                  {m.icon}
                </span>
                {m.label}
                {active && mode === m.id && (
                  <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-green-400" />
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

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
/** Same contract as dedupeFeedItems, for the flat PostCardData list the
 *  Following tab renders: by id, FIRST OCCURRENCE WINS. Used both to compose
 *  the demo seed and to merge a real API page on top of it without ever
 *  emitting two PostCards with the same React key. */
function dedupePosts(posts: PostCardData[]): PostCardData[] {
  const seen = new Set<string>();
  const out: PostCardData[] = [];
  for (const p of posts) {
    if (!p?.id || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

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
