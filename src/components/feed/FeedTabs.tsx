"use client";

// Tabs above the feed: Trenches / Feed (Global ⇄ Following) / Thesis Markets.
//
// ⚠️ The history notes below describe the 2026-10-09 removal of the Feed tab.
// The Feed tile was RESTORED on 2026-10-11 (see the `Tab` union) with its
// For You / Following machinery; read "gone" below as "was removed then".
//
// Tab semantics:
//   • Trenches — the CENTRE DOCKING STATION (CreatorsWorkspace). Its own
//     top-level choices are Memes / Stocks / NFTs, each with its own
//     sub-filter rail; it owns its fetch, poll, empty states and retry, so
//     this file wires no cursor or sentinel for it. FIRST and the default:
//     the tokens are what the page is for.
//   • Thesis Markets — the open prediction markets, in the feed column.
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THE SOCIAL FEED TAB IS GONE (2026-10-09), AND SO IS ITS MACHINERY
// ─────────────────────────────────────────────────────────────────────────────
// This page used to carry a third tile — "Feed", one tab with two modes
// (Global ⇄ Following) behind a small arrow — and roughly five hundred lines
// serving it: the /api/posts page-index pagination, the /api/posts/following
// cursor walk, the IntersectionObserver sentinel, the "you're caught up"
// footer, the two load-failure strips, and the whole DEMO_MODE seed that
// composed PHASE2_DEMO_QCARDS + the mock timeline + an interleaved discovery
// deck. The founder's 2026-10-09 pass takes the Feed tab off this page, so
// ALL of that went with it rather than staying behind an unreachable tab —
// code no control can reach is worse than no code, because it reads as live.
//
// FOUR THINGS SURVIVED, and each has a reason:
//   FeedItem      the server's /api/posts union mirror. /preview and
//                 /cue-card-review both type against it.
//   DiscoveryCard the token / market / space injection bubble. /cue-card-review
//                 mounts the REAL component (never a re-implementation), and
//                 the ranked feed still builds these items server-side.
//   ClipThumbCard the clip poster tile, kept for the same catalog.
//   FullMainBleed the measured full-bleed wrapper, used by the profile page,
//                 DemoPersonaProfile and two /preview clients.
// THE PROPS SURVIVED TOO — `initialForYou` / `initialForYouCursor` are still
// accepted and are deliberately NOT destructured below, so /feed/page.tsx and
// the preview clients keep compiling untouched while nothing here pretends to
// read them. Removing them from the type is a separate, server-side change.
//
// (Trending tab removed earlier — its route still serves the Docking Station
// trending module. The Live grid lives on /streams + the dock.)
//
// Keyboard- and swipe-friendly across both tabs.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  UserCheck,
} from "lucide-react";
import { PostCard, type PostCardData } from "@/components/post/PostCard";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { roomNow, usePhoneRoom, type OpenRoom } from "@/components/liveroom/phone/openRoom";
import { addRoomEntry, backInRoom, onRoomEntry } from "@/components/liveroom/phone/roomBack";
import { roomPage } from "@/components/liveroom/phone/roomLazy";
import { useHandOffLiveRoom } from "@/components/liveroom/useHandOffLiveRoom";
import {
  LiveSpaceCard,
  spaceToEngagementSubject,
  useOpenSpaceRoom,
  type LiveSpaceCardData,
} from "./LiveSpacesGrid";
import { CreatorTokenTimelineList } from "./CreatorTokenTimelineList";
import { CreatorsWorkspace } from "@/components/feed/creators/CreatorsWorkspace";
import { HomeBalanceHeader } from "@/components/feed/home/HomeBalanceHeader";
import { FollowedAhead, FollowedRow } from "@/components/liveroom/phone/FollowedLive";
import { HomeBoard } from "@/components/feed/home/HomeBoard";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { TrendingBanners } from "@/components/feed/home/TrendingBanners";
import { phoneLayoutNow, usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { MakeHomeSamples } from "@/components/feed/MakeTimelineSamples";
import { Home } from "@/components/feed/phone/Home";
import { homeAgain, leaveHome } from "@/components/feed/phone/homeAgain";
import type { HomeSamples } from "@/components/feed/phone/homeSamples";
import { DEX_HOME_EVENT, HOME_PAGE_EVENT, HOME_TABS, homeShown, homeTabOf, type HomeTab } from "@/components/nav/dexView";
import { Avatar } from "@/components/ui/Avatar";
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
const LiveRoom = roomPage.Component;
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
// FAKE_SIGMA_LAUNCHES, demoPredictionMarkets, the five mock-content exports,
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { demoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
import {
  DEMO_FOLLOWED_HANDLES,
  MOCK_CLIPS,
  MOCK_FOR_YOU_POSTS,
  MOCK_LIVE_SPACES,
  MOCK_TRENDING_POSTS,
  getPersonaByHandle,
} from "@/lib/mock-content";
import { demoQCards } from "@/components/feed/phase2DemoQCards";
// The viewer's demo switch (beta header toggle) gates the WHOLE demo seed —
// pinned Q-cards, the fixture timeline, the Discover deck and Following.
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { cn } from "@/lib/utils";

/** The TWO SURFACES this page switches between (founder 2026-10-09, which
 *  removed the third):
 *
 *    Trenches        — "creators", the centre docking station. FIRST, and
 *                      the default: the tokens are what the page is for.
 *    Thesis Markets  — the open markets, in the feed column.
 *
 *  `creators` is the OLD member name on purpose: it is the stored default,
 *  the swipe-order entry and the branch key, and renaming it would have
 *  touched lines that have nothing to do with the relabel. The tile has read
 *  "Trenches" since 2026-10-06.
 *
 *  The `foryou` and `following` members went with the Feed tab. Three grid
 *  columns went down to two with them — the two `grid-cols-3`/`grid-cols-2`
 *  counts below are HARDCODED and do not read this union, so a tab added or
 *  removed here must be counted there by hand or the strip renders a phantom
 *  third column. */
// ⚠️ "foryou" AND "following" ARE ONE TAB, TWO MODES — not two tabs. The
// Feed tile lights for either (see FEED_TABS below), and the arrow on it
// switches between them. Restored 2026-10-11: the design pass removed the
// Feed tile and ~850 lines of machinery with it, and the founder wants it
// back with its Global/Following dropdown.
type Tab = "creators" | HomeTab | "thesis";

/** This page's address with `tab` open, on a phone. */
function addressOf(tab: Tab): URL {
  const url = new URL(window.location.href);
  if (homeTabOf(tab)) url.searchParams.set("tab", tab);
  else url.searchParams.delete("tab");
  return url;
}

/** The two modes the single Feed tile covers. `FEED_TABS.includes(tab)` is
 *  how one tile stays lit across both. */
const FEED_TABS: Tab[] = ["foryou", "following"];

/** The Feed tab's own menu vocabulary. NOT interchangeable with `Tab`:
 *  "global" maps to the tab member "foryou". */
type FeedMode = "global" | "following";

/** Page size for both feed fetchers. ⚠️ MUST MATCH /feed/page.tsx's own
 *  PAGE_SIZE — the server SSRs page 0 at that size and the client asks for
 *  page 1 next; a mismatch overlaps or skips rows. */
const PAGE_SIZE = 20;

/** One discovery cue card after every Nth organic post in the SEEDED feed.
 *  The server uses 7 (DISCOVERY_EVERY, src/lib/feed/scoring.ts) against an
 *  endless live timeline; the seed is finite and interleaved discovery is the
 *  headline feature of this surface, so the demo cadence is tighter. */
const DEMO_DISCOVERY_EVERY = 3;

/** Module-scope clock — read ONCE per module load, exactly like
 *  mock-content's own `isoMinutesAgo`, so a relative timestamp can't drift
 *  between two renders of the same page. */
// ⚠️ A STATIC BASE, NOT Date.now() — audit findings.ts:733 files the old
// module-scope `Date.now()` as a hydration-divergence hazard: the module
// evaluates once during SSR and again on the client at a different wall-clock
// moment, so a render straddling a unit boundary (59m -> 1h) emits mismatched
// timestamp text. The sibling fixture module avoids it the same way
// (phase2DemoQCards.ts:38-45, static ISO literals). Restored 2026-10-11 with
// the fix, so bringing the seed back does not bring the bug back.
const DEMO_CLOCK = Date.parse("2026-05-21T12:00:00.000Z");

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
 *  independently, so the reel and the timeline can't disagree.
 *  `[]` unless `demo` (the viewer's switch). */
function demoClipPosts(demo: boolean): PostCardData[] {
  if (!demo) return [];
  return MOCK_CLIPS.map((clip) => {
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
  });
}

/** The fixture timeline below any real items — the text/photo mix, the
 *  higher-engagement trending mix and the clip posts, merged and sorted
 *  newest-first so the three sources read as ONE feed instead of three
 *  stacked blocks. Spread first: `.sort()` must never touch the shared
 *  source arrays. `[]` unless `demo`. */
function demoTimelineTail(demo: boolean): PostCardData[] {
  if (!demo) return [];
  return [
    ...MOCK_FOR_YOU_POSTS,
    ...MOCK_TRENDING_POSTS,
    ...demoClipPosts(demo),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** Following seed — every seeded post authored by someone the viewer follows,
 *  newest-first (this tab is chronological, not ranked). Includes their
 *  token/market quote-posts, so the Q-card rendering shows up here too.
 *  `[]` unless `demo`. */
function demoFollowingPosts(demo: boolean): PostCardData[] {
  if (!demo) return [];
  return dedupePosts(
    [...demoQCards(demo), ...demoTimelineTail(demo)].filter((p) =>
      DEMO_FOLLOWED_HANDLES.has(p.author.username)
    )
  ).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** Rotating discovery deck — token → market → space, the exact rotation
 *  buildDiscoveryCards() runs server-side (src/lib/feed/scoring.ts).
 *
 *  Sources: the fixture launches SKIPPING the first three (indices 0–2 are
 *  already quoted by the pinned Q-cards at the top of the feed — the same
 *  token twice in one scroll reads as a duplicate), the demo prediction
 *  board, and the canonical live spaces. Ids carry the slot so two cycles
 *  over a short source list can never collide on a React key.
 *
 *  `demo` is the viewer's demo switch, and it gates EVERY slot: with it off
 *  the deck is empty, so a viewer with demo content off never meets a
 *  fixture token, market or live space in the feed. */
function buildDemoDiscoveryDeck(
  count: number,
  demo: boolean
): Exclude<FeedItem, { kind: "post" }>[] {
  if (!demo || count <= 0) return [];
  const launches = FAKE_SIGMA_LAUNCHES.slice(3);
  const markets = demoPredictionMarkets(demo);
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
 *  same rows are appended again here. `demoOn` (the viewer's demo switch)
 *  gates every fixture source: with it off this is `initial`, de-duped. */
function seedDemoForYou(initial: FeedItem[], demoOn: boolean): FeedItem[] {
  const pinned = demoQCards(demoOn).map((post) => ({
    kind: "post" as const,
    post,
  }));
  const composed = dedupeFeedItems([
    ...pinned,
    ...initial,
    ...demoTimelineTail(demoOn).map((post) => ({ kind: "post" as const, post })),
  ]);
  const leadIn = Math.min(pinned.length, composed.length);
  let organic = 0;
  for (let i = leadIn; i < composed.length; i++) {
    if (composed[i].kind === "post") organic++;
  }
  const deck = buildDemoDiscoveryDeck(
    Math.floor(organic / DEMO_DISCOVERY_EVERY),
    demoOn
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

/** Same contract as dedupeFeedItems, for the flat PostCardData list the
 *  Following tab renders: by id, FIRST OCCURRENCE WINS. Used both to compose
/** Drop any FeedItem whose post id already appeared: by id, FIRST
 *  OCCURRENCE WINS. Used to compose the demo seed and to merge a real API
 *  page on top of it without ever emitting two PostCards with the same
 *  React key. Non-post items (discovery cards) carry no post id and always
 *  pass through. */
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

/** Same contract as dedupeFeedItems, for the flat PostCardData list the
 *  Following tab renders. */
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

/** Client mirror of the server's ForYouFeedItem union
 *  (src/lib/feed/scoring.ts) — `post` is widened to PostCardData, which is
 *  what /preview and /cue-card-review hand in. */
export type FeedItem =
  | { kind: "post"; post: PostCardData }
  | { kind: "token"; id: string; launch: FakeSigmaLaunch }
  | { kind: "market"; id: string; market: LivePredictionCardData }
  | { kind: "space"; id: string; space: LiveSpaceCardData };

/* ═══════════════════════════════════════════════════════════════════════
 * THE DEMO_MODE FEED SEED LIVED HERE, AND LEFT WITH THE FEED TAB (2026-10-09)
 *
 * It was ~220 lines: DEMO_CLIP_POSTS (the nine MOCK_CLIPS reshaped as video
 * posts), DEMO_TIMELINE_TAIL, DEMO_FOLLOWED_HANDLES, DEMO_FOLLOWING_POSTS,
 * buildDemoDiscoveryDeck() and seedDemoForYou(), plus the two dedupers that
 * kept them from emitting the same React key twice.
 *
 * WHY IT IS GONE RATHER THAN PARKED. Every line of it existed to populate
 * two tabs this page no longer has. Beta runs with NEXT_PUBLIC_DEMO_MODE=1,
 * so the seed was not dormant code — it was what the public demo actually
 * rendered, and leaving it behind an absent tab would have left a live-looking
 * fixture with no surface, which is the exact confusion the DEMO_MODE gating
 * was written to prevent.
 *
 * ⚠️ IF THE FEED TAB COMES BACK, IT NEEDS THIS AGAIN. The reasons it existed
 * have not changed: this database has zero Post rows, so /api/posts returns a
 * near-empty page and /api/posts/following honestly returns `[]`. A restored
 * Feed tab with no seed shows "Quiet on Sigma" and an empty Following tab on
 * beta. Recover it from git rather than rewriting it — the cadence, the
 * four-of-eight followed-handle subset and the dedupe were all measured
 * decisions, and the comments explaining them went with the code.
 * ══════════════════════════════════════════════════════════════════════ */

export function FeedTabs({
  initialForYou = [],
  initialForYouCursor = null,
  viewerUserId,
  railColumns,
  maxAiUnlocked = false,
  opensOn = null,
}: {
  /** The server's first ranked page. READ AGAIN as of 2026-10-11 — these
   *  were accepted-and-ignored while the Feed tab was gone, so /feed has
   *  been SSR-ing a ranked window on every request and throwing it away.
   *  The Feed tab consumes it as page 0 and pages from there. */
  initialForYou?: FeedItem[];
  /** Page-index cursor for the next For You page; null = exhausted. */
  initialForYouCursor?: number | null;
  /** Was threaded to PostCard (whose delete affordance needs to know who is
   *  reading) and to the centre workspace's old Feed panel. Neither renders
   *  here any more, so it is accepted and unread for the same reason as the
   *  two above. */
  viewerUserId?: string | null;
  /** Optional host-supplied board columns for the trending carousel. When
   *  ABSENT (every production call site) PageRailAlternator resolves its own
   *  value exactly as before. Used by the dev-only /preview route so the
   *  carousel renders populated without flipping NEXT_PUBLIC_DEMO_MODE. */
  railColumns?: TerminalColumns;
  /** Whether this account may open Max AI from the phone homepage's orb: the
   *  SERVER's answer (getMaxAiAccess), asked by the feed page. Absent means
   *  no, and the orb shows the MAXX AI offer instead (home/HomeBalanceHeader). */
  maxAiUnlocked?: boolean;
  /** The tab of the timeline the address asks for (nav/dexView). */
  opensOn?: HomeTab | null;
}) {
  // From the (app) layout's provider, so the SSR render and the hydrating
  // client agree — safe to read inside the useState initializer below.
  const demoOn = useDemoMode();
  // What a phone had on, where Back has led to it again (phone/homeAgain).
  const [again] = useState(() => homeAgain(viewerUserId ?? null));
  // Trenches opens the page (founder 2026-10-06).
  const [tab, setTab] = useState<Tab>(again?.tab ?? opensOn ?? "creators");
  // THE PHONE HOMEPAGE (founder 2026-12-22). Under `lg` this page is a
  // different arrangement, not a narrower one: a balance header, the trending
  // carousel as wide banners, one row of category tabs and flat rows, where a
  // desktop has the alternating rail and the centre docking station. The two
  // arrangements keep their own data hooks and polls, so only one stays
  // mounted: `phone` is true under `lg`, false from it up, and NULL on the
  // server and the hydrating first paint, when BOTH render behind their CSS
  // classes so the right one is on screen from the first paint (see
  // home/usePhoneLayout). Everything from `lg` up is as it was.
  const phone = usePhoneLayout();
  const desktopTree = phone !== true;
  const phoneTree = phone !== false;
  // A live room on the phone's homepage takes the balance's and the carousel's place.
  const openRoom = usePhoneRoom();
  const roomHere = phone === true && tab === "creators" ? openRoom : null;
  // On a phone the sample posts are the approved cards, on real tokens. They are made while the
  // homepage is on screen, so the timeline has them from the first look.
  const [samples, setSamples] = useState<HomeSamples | null>(again?.samples ?? null);
  const swipeRef = useRef<HTMLDivElement>(null);

  /* ── FEED TAB STATE (restored 2026-10-11) ──────────────────────────
     ⚠️ THE DEMO SEED FOLLOWS THE VIEWER'S SWITCH, NOT THE BUILD FLAG. The
     pinned Q-cards, the mock timeline, the interleaved Discover deck and the
     Following seed compose into both tabs only with `demoOn`. Beta runs with
     NEXT_PUBLIC_DEMO_MODE=1, so gating on the flag would publish invented
     posts to every beta viewer; with the switch off an empty feed renders its
     honest empty state. */

  // For You — page-index cursor; the server's nextCursor drives it.
  // ⚠️ SEEDED WITH THE VIEWER'S DEMO SWITCH ON, BY INSTRUCTION (founder
  // 2026-10-11: "mock data in the feed is acceptable for beta"; 2026-10-19:
  // only for a viewer who switched demo on). With it off the real path is
  // `initialForYou` unchanged, and an empty feed shows its real empty state.
  const [forYouItems, setForYouItems] = useState<FeedItem[]>(() =>
    again ? again.forYou.items : demoOn ? seedDemoForYou(initialForYou, demoOn) : initialForYou
  );
  const [forYouCursor, setForYouCursor] = useState<number | null>(again ? again.forYou.cursor : initialForYouCursor);
  const [forYouDone, setForYouDone] = useState(again ? again.forYou.done : initialForYouCursor === null);
  // ⚠️ SEPARATE FROM `done` ON PURPOSE. A failed page must never latch the
  // tab into its "caught up"/empty state — that is how a network blip became
  // a permanent empty feed with no retry.
  const [forYouFailed, setForYouFailed] = useState(false);
  const [forYouLoading, setForYouLoading] = useState(false);

  // Following — ISO feed-timestamp cursor.
  // The seed is built ONCE per mount (demoOn is pinned for the page's life)
  // and is `[]` with the viewer's demo switch off, so this is the plain empty
  // array on the real path.
  const [followingSeed] = useState<PostCardData[]>(() =>
    demoFollowingPosts(demoOn)
  );
  const [followingPosts, setFollowingPosts] =
    useState<PostCardData[]>(again ? again.following.posts : followingSeed);
  const [followingFailed, setFollowingFailed] = useState(false);
  const [followingCursor, setFollowingCursor] = useState<string | null>(again?.following.cursor ?? null);
  // Seeded => the list is complete as rendered, so the footer says "You're
  // caught up." instead of hanging on a sentinel that will never resolve.
  const [followingDone, setFollowingDone] = useState(
    again ? again.following.done : followingSeed.length > 0
  );
  const [followingLoaded, setFollowingLoaded] = useState(again?.following.loaded ?? false);
  // ⚠️ TWO LOADING FLAGS, NOT ONE. A shared flag let an in-flight For You
  // page make the Following INITIAL load bail on its guard with
  // `followingLoaded` still false — nothing retried and the tab stayed
  // permanently blank until you switched away and back.
  const [followingLoading, setFollowingLoading] = useState(false);
  /** The end of the list that is up. It comes and goes with it. */
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  /** Whether the Feed tile's Global/Following menu is open. */
  const [feedMenuOpen, setFeedMenuOpen] = useState(false);
  /** Which mode the Feed tile is showing — survives switching to another
   *  tab and back, so the tile does not silently reset to Global. */
  const [feedMode, setFeedMode] = useState<FeedMode>(opensOn === "following" ? "following" : "global");
  const onFeed = FEED_TABS.includes(tab);

  /* ── A PHONE HAS FOUR, AND THEY HAVE ADDRESSES ─────────────────────
     The DEX, and behind the bar's house For You, Following and Live (founder,
     2026-12-28; nav/dexView). The address says which is open, so that Back
     finds it again. */
  const home = homeTabOf(tab);
  const shown = useRef(tab);
  useLayoutEffect(() => {
    shown.current = tab;
  }, [tab]);
  const phoneBody = useRef<HTMLDivElement>(null);
  /** Where the list starts on the page: what stands over it comes and goes (the live bubbles). */
  const startsAt = useCallback(() => {
    const body = phoneBody.current;
    return body ? body.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(body).scrollMarginTop) || 0) : 0;
  }, []);
  /** How far down its list each had been read when it was left. */
  const left = useRef(new Map<Tab, number>());
  /** How the tab that is about to be drawn was come to. */
  const come = useRef<"turned" | "back" | null>(null);
  /** `how`: what becomes of the address; null where a live room sees to it. */
  const turn = useCallback((next: Tab, how: "push" | "replace" | null) => {
    if (next === shown.current) return;
    left.current.set(shown.current, window.scrollY - startsAt());
    come.current = "turned";
    setTab(next);
    if (how === null || window.location.pathname !== "/feed") return;
    window.history[how === "push" ? "pushState" : "replaceState"](null, "", addressOf(next));
  }, [startsAt]);
  // The header stays where it is while it is in sight. Past it, each goes on where it was left.
  useLayoutEffect(() => {
    const how = come.current;
    come.current = null;
    if (!how || !phoneBody.current || !phoneLayoutNow()) return;
    const top = startsAt();
    const was = top + (left.current.get(tab) ?? -top);
    if (how === "back") window.scrollTo(0, was);
    else if (window.scrollY > top) window.scrollTo(0, Math.max(top, was));
  }, [tab, startsAt]);
  /** The tab a live room was left for, while the history goes back off its entry. */
  const leftFor = useRef<Tab | null>(null);
  useLayoutEffect(() => {
    const asked = (): Tab => homeTabOf(new URLSearchParams(window.location.search).get("tab")) ?? "creators";
    const here = () => window.location.pathname === "/feed" && phoneLayoutNow();
    // A page that is come back to is drawn as it was first asked for, which may have been
    // another of the four.
    if (here()) setTab(asked());
    const onBack = (e: Event) => {
      const to = leftFor.current;
      leftFor.current = null;
      if (!here()) return;
      // In a live room Back is the DEX, never the timeline.
      if (roomNow() && shown.current === "creators") return backInRoom(e);
      window.history.scrollRestoration = "auto";
      if (to) {
        if (asked() !== to) window.history.replaceState(null, "", addressOf(to));
        return;
      }
      if (asked() === shown.current) return;
      left.current.set(shown.current, window.scrollY - startsAt());
      come.current = "back";
      setTab(asked());
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, [startsAt]);
  useLayoutEffect(() => homeShown.set(phone === true && home !== null), [phone, home]);
  useLayoutEffect(() => () => homeShown.set(false), []);
  // Left for another page, it is kept as it is, for Back.
  const leave = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    leave.current = () =>
      leaveHome(
        home && phoneLayoutNow()
          ? {
              viewer: viewerUserId ?? null,
              tab: home,
              down: window.scrollY - startsAt(),
              forYou: { items: forYouItems, cursor: forYouCursor, done: forYouDone },
              following: { posts: followingPosts, cursor: followingCursor, done: followingDone, loaded: followingLoaded },
              samples,
            }
          : null
      );
  });
  useLayoutEffect(() => {
    if (!again) return () => leave.current();
    const there = () => window.scrollTo(0, startsAt() + again.down);
    there();
    // The cards above are fitted to the width right after this (ThesisBubble's FitWidth), which
    // moves the rows under them.
    const once = requestAnimationFrame(there);
    return () => {
      cancelAnimationFrame(once);
      leave.current();
    };
  }, [again, startsAt]);
  const followingItems = useMemo(() => followingPosts.map((post): FeedItem => ({ kind: "post", post })), [followingPosts]);

  useEffect(() => {
    if (tab === "following" && !followingLoaded) loadFollowing(null, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // PostCard is memoized, so these must be referentially stable.
  const handleForYouDeleted = useCallback(
    (deletedId: string) =>
      setForYouItems((cur) =>
        cur.filter((x) => x.kind !== "post" || x.post.id !== deletedId)
      ),
    []
  );
  const handleFollowingDeleted = useCallback(
    (deletedId: string) => setFollowingPosts((cur) => cur.filter((x) => x.id !== deletedId)),
    []
  );
  // Blocking an author from a card's ⋮ menu drops EVERY card by that author
  // from both lists at once (the server already filters them from the next
  // page; this clears what is on screen).
  const handleAuthorBlocked = useCallback((authorId: string) => {
    setForYouItems((cur) =>
      cur.filter((x) => x.kind !== "post" || x.post.author.id !== authorId)
    );
    setFollowingPosts((cur) => cur.filter((x) => x.author.id !== authorId));
  }, []);

  // A post created anywhere in the app (AppShell's composer, a live room's
  // share sheet, drafts) arrives as "sigma:post-created" — dispatched by
  // CreatePostModal in place of the window.location.reload() it used to do.
  // Prepend it to For You (deduped by id: the next ranked page may carry it
  // too, and dedupeFeedItems keeps the FIRST occurrence, i.e. this one).
  // NOT Following: /api/posts/following only returns posts by accounts the
  // viewer follows, never their own, so inserting it there would be a post
  // that vanishes on the next load.
  useEffect(() => {
    const onCreated = (e: Event) => {
      const post = (e as CustomEvent<PostCardData | null>).detail;
      if (!post?.id) return;
      setForYouItems((cur) => dedupeFeedItems([{ kind: "post", post }, ...cur]));
    };
    window.addEventListener("sigma:post-created", onCreated);
    return () => window.removeEventListener("sigma:post-created", onCreated);
  }, []);

  async function loadForYou() {
    if (forYouCursor === null || forYouDone || forYouLoading) return;
    setForYouLoading(true);
    try {
      const res = await fetch(`/api/posts?page=${forYouCursor}&limit=${PAGE_SIZE}`);
      // A 5xx/401 body carries no `items`; treating it as an empty page would
      // latch `done` and end pagination silently. Leave the cursor where it
      // is so Retry re-requests the SAME page.
      if (!res.ok) {
        setForYouFailed(true);
        return;
      }
      const data = await res.json();
      const next: FeedItem[] = data.items ?? [];
      setForYouItems((prev) => {
        // The ranked window is recomputed per request — drop anything that
        // already rendered on an earlier page.
        const seen = new Set(
          prev.flatMap((x) => (x.kind === "post" ? [x.post.id] : [x.id]))
        );
        return [
          ...prev,
          ...next.filter((x) => (x.kind === "post" ? !seen.has(x.post.id) : !seen.has(x.id))),
        ];
      });
      const nextCursor = (data.nextCursor as number | null) ?? null;
      setForYouCursor(nextCursor);
      if (nextCursor === null) setForYouDone(true);
      setForYouFailed(false);
    } catch {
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
      const url = cursor
        ? `/api/posts/following?cursor=${encodeURIComponent(cursor)}&limit=${PAGE_SIZE}`
        : `/api/posts/following?limit=${PAGE_SIZE}`;
      let next: PostCardData[] = [];
      let nextCursor: string | null = null;
      try {
        const res = await fetch(url);
        if (!res.ok) {
          setFollowingFailed(true);
          return;
        }
        const data = await res.json();
        next = data.posts ?? [];
        nextCursor = (data.nextCursor as string | null) ?? null;
        setFollowingFailed(false);
      } catch {
        setFollowingFailed(true);
        return;
      }
      setFollowingPosts((prev) => {
        if (replace) {
          // ⚠️ THE INITIAL LOAD REPLACES, which on this empty database means
          // an `[]` response wiping the seed and restoring a blank tab. Real
          // posts still win and sit on top; the seed only fills in below.
          // With the demo switch off the seed is `[]` and this is `next`.
          return dedupePosts([...next, ...followingSeed]);
        }
        // A post that surfaced as a repost on an earlier page can re-arrive
        // organically later — the cursor walks the merged feed timestamp,
        // not post createdAt.
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...next.filter((x) => !seen.has(x.id))];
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

  // Infinite scroll for the two PostCard modes. The other tabs render no
  // sentinel, so it is null there and this no-ops.
  useEffect(() => {
    const node = sentinel;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return;
        if (tab === "foryou") loadForYou();
        else if (tab === "following" && followingCursor !== null) loadFollowing(followingCursor);
      },
      { rootMargin: "400px 0px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sentinel, tab, forYouCursor, forYouDone, followingCursor, followingDone]);

  // Round 32 (item 7): the r30 per-page slot registration is GONE — the
  // trending dropdown + gold Σ boost are SHELL DEFAULTS now (TopBarContext
  // renders both whenever a page registers nothing). The default dropdown
  // writes the app-wide trending-category store, which the carousel below
  // reads directly, so the wiring this page used to thread by hand now
  // happens through the standard header for free.
  //
  // NO FEED STATE HERE ANY MORE. The For You page-index cursor, the Following
  // ISO cursor, the two loading flags, the two failure flags, the two "done"
  // latches, the IntersectionObserver sentinel and both delete handlers all
  // belonged to the Feed tab and left with it (2026-10-09). Neither remaining
  // surface wants any of it: CreatorsWorkspace owns its fetch, poll, empty
  // states and retry, and ThesisMarketsPanel owns its own too. A sentinel
  // kept "just in case" would observe a node that is never rendered.

  // Swipe-to-switch (touch) — cycle Trenches ⇄ Feed ⇄ Thesis Markets.
  //
  // ⚠️ THIS ARRAY IS THE SWIPE ORDER AND IS SEPARATE FROM THE STRIP ABOVE.
  // Three entries for the three-tile strip. The middle slot is the Feed tile,
  // which covers TWO tab members (foryou / following): it holds whichever mode
  // the tile is showing, and `slotOf` maps both members to that one index.
  // It read ["creators", "thesis"] after the Feed tab was removed and was not
  // updated when the tile came back on 2026-10-11, so a swipe from the Feed
  // read indexOf = -1 and always landed on Trenches, and no swipe reached it.
  useEffect(() => {
    const node = swipeRef.current;
    if (!node) return;
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let dy = 0;
    // On a phone the thesis markets are a tab of the landing surface itself
    // (home/HomeBoard, founder 2026-12-25), and the timeline's three tabs are a
    // stop each.
    const order: Tab[] =
      phone === true ? ["creators", ...HOME_TABS] : ["creators", feedMode === "following" ? "following" : "foryou", "thesis"];
    const slotOf = (t: Tab) => (phone !== true && FEED_TABS.includes(t) ? 1 : order.indexOf(t));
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
      // Axis lock. Thumb-scrolling a tall board routinely drifts 60px+
      // sideways, and switching tabs on that throws away the reader's
      // position in the tab they were actually scrolling — so the gesture
      // only counts as a swipe when it travelled further across than down.
      if (Math.abs(dx) <= Math.abs(dy)) return;
      // Under a live room's video the DEX stays: the swipe would take the video away.
      if (phone === true && tab === "creators" && roomNow()) return;
      const idx = slotOf(tab);
      const nextIdx =
        dx < 0
          ? Math.min(order.length - 1, idx + 1)
          : Math.max(0, idx - 1);
      if (phone === true) turn(order[nextIdx], "replace");
      else setTab(order[nextIdx]);
    }
    node.addEventListener("touchstart", onStart, { passive: true });
    node.addEventListener("touchmove", onMove, { passive: true });
    node.addEventListener("touchend", onEnd);
    return () => {
      node.removeEventListener("touchstart", onStart);
      node.removeEventListener("touchmove", onMove);
      node.removeEventListener("touchend", onEnd);
    };
  }, [tab, feedMode, phone, turn]);

  // THE PHONE BAR'S SIGMA BUTTON OPENS THE DEX, AND ON A PHONE THE DEX IS THIS
  // PAGE'S LANDING SURFACE (founder 2026-12-22: "That first landing page we
  // have been working on is the Dex page itself"; nav/dexView.ts). Arriving
  // from another page, the page mounts on it. Already here, the push to /feed
  // changes nothing: so the bar says so, and the page returns to the landing
  // surface, at its top. The bar's house does the same for the timeline.
  //
  // A room plays under the DEX's header, from whichever page it was opened.
  useEffect(() => {
    const onDexHome = (e: Event) => {
      if (phoneLayoutNow()) {
        e.preventDefault();
        turn("creators", roomNow() ? null : "push");
      } else setTab("creators");
      window.scrollTo({ top: 0 });
    };
    const onHomePage = (e: Event) => {
      if (!phoneLayoutNow()) return;
      e.preventDefault();
      if (homeTabOf(shown.current)) return window.scrollTo({ top: 0, behavior: "smooth" });
      turn("foryou", "push");
      window.scrollTo({ top: 0 });
    };
    window.addEventListener(DEX_HOME_EVENT, onDexHome);
    window.addEventListener(HOME_PAGE_EVENT, onHomePage);
    return () => {
      window.removeEventListener(DEX_HOME_EVENT, onDexHome);
      window.removeEventListener(HOME_PAGE_EVENT, onHomePage);
    };
  }, [turn]);
  const inRoom = roomHere !== null;
  useLayoutEffect(() => {
    if (inRoom) addRoomEntry(addressOf("creators"));
  }, [inRoom]);
  // "Exiting a room lands on For You" (founder, 2026-12-28). One that its host ends while the
  // reader has the DEX under its video leaves them there: they may be in the middle of a trade.
  const lastRoom = useRef<OpenRoom | null>(null);
  useLayoutEffect(() => {
    const over = openRoom ? null : lastRoom.current;
    lastRoom.current = openRoom;
    if (!over || shown.current !== "creators") return;
    const own = onRoomEntry();
    if (over.under === "room") {
      turn("foryou", own ? null : "replace");
      come.current = "back";
    }
    if (!own) return;
    leftFor.current = over.under === "room" ? "foryou" : "creators";
    window.history.back();
  }, [openRoom, turn]);

  return (
    // Round 33 (item 1): FIXED PANES on desktop — this root joins the
    // shell's height chain (AppShell caps the page at the viewport on
    // /feed), the tab strip + carousel pin as normal flex rows, and the
    // tab content below scrolls in its own internal region. Mobile keeps
    // the flowing page (all lg:-scoped).
    // No top padding under `lg`: there is no bar to stand clear of since the
    // phone strip was removed (2026-12-22, below). AppShell suppresses its own
    // MobileTopBar padding on /feed, so a phone's first row starts at the top.
    <div
      ref={swipeRef}
      className="lg:flex lg:flex-1 lg:min-h-0 lg:flex-col"
    >
      {/* A phone's ground here is the sign-in flow's black (PhoneGround has
          his words). Only once the layout is known to be a phone's. */}
      {phone === true ? <PhoneGround /> : null}
      {/* NO TOP STRIP UNDER `lg` ANY MORE. The phone bar that stood here (the
          Sigma mark that opened the navigation drawer, the Trenches / Feed /
          Thesis tiles and the beta controls) was removed on the founder's
          word, 2026-12-22: "Remove the top header strip entirely — the
          Trenches, Feed, Thesis tabs, the second Sigma symbol, and the beaker
          icon. That real estate goes back to the feed." A phone's page now
          starts at the balance header. What that takes away from /feed on a
          phone, and was said to him: the three tiles (the swipe below still
          cycles the three surfaces, with nothing on screen to show it), the
          drawer's opener and the demo switch — MobileTopBar hides itself on
          this page, so nothing else here carries them. */}

      {/* Desktop tab strip — profile-page TILES (the StatTile recipe from
          ProfileHeader: rounded-xl bg-ink-950 + ink-700/70 hairline →
          green-tinted border + ink-800 fill + 1px lift on hover). The
          LeftSidebar owns page-level navigation; this strip switches the
          surfaces in place.

          ⚠️ grid-cols-3, COUNTED BY HAND — Trenches / Feed / Thesis Markets.
          Tailwind cannot derive this from the Tab union; the count is a
          literal in the class string, and it is wrong in BOTH directions: a
          stale 3 with two tiles leaves a phantom column, a stale 2 with three
          tiles overflows. It went 3 -> 2 when the Feed tile was removed and
          back to 3 on 2026-10-11. This is the only copy now. */}
      <div className="hidden lg:grid grid-cols-3 gap-2 px-4 py-2 border-b border-ink-600 -mx-4 lg:shrink-0">
        <TabButton
          active={!onFeed && tab !== "thesis"}
          onClick={() => setTab("creators")}
          icon={<Coins size={14} />}
          label="Trenches"
        />
        <FeedTabButton
          active={onFeed}
          mode={feedMode}
          open={feedMenuOpen}
          onOpenChange={setFeedMenuOpen}
          onPick={(m: FeedMode) => {
              setFeedMode(m);
              setTab(m === "following" ? "following" : "foryou");
            }}
        />
        <TabButton
          active={tab === "thesis"}
          onClick={() => setTab("thesis")}
          icon={<ThesisMarketGlyph size={14} />}
          label="Thesis Markets"
        />
      </div>

      {/* Round 27: the Terminal's alternating Trending ⇄ Dex Boost carousel
          in the middle column — between the tab strip above and the board
          below. Round 29 (ws6, user): FLUSH to the left-nav border and the
          dock border — a measured full-bleed (the `@container` utility is
          inert in this build, so container units can't do it in CSS): a
          ResizeObserver sizes the wrapper to <main>'s border box and
          offsets it out of BOTH the centered 680px dock-page cap and
          main's px-4. */}
      {/* PHONE: the balance header leads the homepage, whichever of the four is open. */}
      {phoneTree && tab !== "thesis" && (
        <div className="lg:hidden">
          <HomeBalanceHeader maxUnlocked={maxAiUnlocked} room={roomHere} />
        </div>
      )}
      {roomHere ? <LiveRoom key={roomHere.room.id} open={roomHere} maxx={maxAiUnlocked === true} viewer={viewerUserId ?? null} /> : null}
      {phone && demoOn && !samples && <MakeHomeSamples onMade={setSamples} />}

      <div className="lg:shrink-0">
        {desktopTree && (
          // `lg:contents`: from `lg` up the wrapper is not a box at all, so
          // the bleed below measures and lays out exactly as it always did.
          <div className="max-lg:hidden lg:contents">
            <FullMainBleed>
              {/* No category prop — the carousel reads the app-wide trending
                  store the shell bar's default dropdown writes (round 32).
                  `columns` is undefined everywhere but the dev /preview
                  route, where it hands the rail a fixture instead of live
                  board data. */}
              <PageRailAlternator columns={railColumns} />
            </FullMainBleed>
          </div>
        )}
        {phoneTree && (
          // PHONE: the same carousel slot, as one wide banner a page, over the
          // DEX. The timeline's three have the live bubbles there (founder,
          // 2026-12-28), which leaves them the more room for their list.
          <div className={cn("lg:hidden", roomHere && "invisible")}>
            {home ? (
              <FollowedRow />
            ) : (
              <>
                <TrendingBanners columns={railColumns} />
                <FollowedAhead />
              </>
            )}
          </div>
        )}
      </div>

      {/* Round 33 (item 1): the ONLY scrolling region on the desktop
          page — everything above (bar / tab strip / carousel) is pinned.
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
          // ── THESIS MARKETS ── the open markets, in the reading column.
          <ThesisMarketsPanel />
        ) : (
          // ── TRENCHES — THE CENTRE DOCKING STATION ──
          // Founder 2026-08-27, re-scoped 2026-10-09. This tab used to be the
          // square cue-card grid (<CreatorTokenTimelineList layout="grid" />);
          // it is a panel-based docking station that lives ONLY in this centre
          // column, between the left nav and the right-side Docking Station,
          // and its own top-level choices are now Memes / Stocks / NFTs. The
          // right dock is untouched by it.
          //
          // Clicking a token row still populates the right-side dock's
          // semi-expanded trade ticket — deliberately the SAME useDockOrModal
          // path the grid used, so the two cannot drift (see
          // creators/useCenterDockOpen.tsx).
          //
          // Like the grid before it, the workspace owns its own fetch/poll,
          // its honest empty states and its retry, so no sentinel is rendered
          // on this page. It also INHERITS this column's px-4 gutter, so
          // there is nothing to cancel here.
          //
          // It takes NO props: `viewerUserId` existed for the Feed panel it no
          // longer contains (see CreatorsWorkspace).
          //
          // ── FEED ── the X-style PostCard column, in Global or Following.
          // Restored 2026-10-11 with its Global/Following dropdown.
          //
          // UNDER `lg` THE WORKSPACE GIVES WAY TO THE PHONE BOARD (founder
          // 2026-12-22): one row of category tabs and flat rows, no panel
          // (home/HomeBoard), and the column to the phone's own home page
          // (feed/phone/Home). `lg:contents` again, so the workspace is still
          // this scroller's direct flex child from `lg` up.
          <>
            {desktopTree && (
              <div className="max-lg:hidden lg:contents">
                {onFeed ? (
                  <FeedColumn
                    tab={tab}
                    demoOn={demoOn}
                    viewerUserId={viewerUserId}
                    forYouItems={forYouItems}
                    followingPosts={followingPosts}
                    forYouFailed={forYouFailed}
                    followingFailed={followingFailed}
                    forYouLoading={forYouLoading}
                    followingLoading={followingLoading}
                    forYouDone={forYouDone}
                    followingDone={followingDone}
                    followingLoaded={followingLoaded}
                    onForYouDeleted={handleForYouDeleted}
                    onFollowingDeleted={handleFollowingDeleted}
                    onAuthorBlocked={handleAuthorBlocked}
                    onRetryForYou={() => loadForYou()}
                    onRetryFollowing={() =>
                      loadFollowing(followingCursor, followingPosts.length === 0)
                    }
                    sentinelRef={setSentinel}
                  />
                ) : (
                  <CreatorsWorkspace />
                )}
              </div>
            )}
            {phoneTree && (
              <div ref={phoneBody} className="scroll-mt-[env(safe-area-inset-top,0px)] lg:hidden">
                {home ? (
                  <Home
                    tab={home}
                    onTab={(next) => turn(next, "replace")}
                    ready={phone === true}
                    list={
                      home === "following"
                        ? {
                            items: followingItems,
                            loading: followingLoading,
                            failed: followingFailed,
                            done: followingDone,
                            settled: followingLoaded || followingFailed,
                            onAgain: () => loadFollowing(followingCursor, followingPosts.length === 0),
                            onDeleted: handleFollowingDeleted,
                          }
                        : {
                            items: forYouItems,
                            loading: forYouLoading,
                            failed: forYouFailed,
                            done: forYouDone,
                            settled: true,
                            onAgain: () => loadForYou(),
                            onDeleted: handleForYouDeleted,
                          }
                    }
                    demoOn={demoOn}
                    samples={samples}
                    viewerUserId={viewerUserId}
                    onAuthorBlocked={handleAuthorBlocked}
                    sentinelRef={setSentinel}
                  />
                ) : (
                  <HomeBoard />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The Feed column — For You (Global) or Following. A desktop's: a phone's is
 *  feed/phone/HomeFeed.
 *
 *  ⚠️ `initialEmpty` IS GUARDED ON THE FAILURE FLAGS. Without that, a failed
 *  first fetch renders "Quiet on Sigma. Start the conversation." over a feed
 *  that exists and simply did not load — telling the user their network is
 *  empty when it is the request that broke. Empty means empty; broken gets
 *  the Retry strip. */
function FeedColumn({
  tab,
  demoOn,
  viewerUserId,
  forYouItems,
  followingPosts,
  forYouFailed,
  followingFailed,
  forYouLoading,
  followingLoading,
  forYouDone,
  followingDone,
  followingLoaded,
  onForYouDeleted,
  onFollowingDeleted,
  onAuthorBlocked,
  onRetryForYou,
  onRetryFollowing,
  sentinelRef,
}: {
  tab: Tab;
  /** The viewer's demo switch — only the seeded-feed error rule reads it. */
  demoOn: boolean;
  viewerUserId?: string | null;
  forYouItems: FeedItem[];
  followingPosts: PostCardData[];
  forYouFailed: boolean;
  followingFailed: boolean;
  forYouLoading: boolean;
  followingLoading: boolean;
  forYouDone: boolean;
  followingDone: boolean;
  followingLoaded: boolean;
  onForYouDeleted: (id: string) => void;
  onFollowingDeleted: (id: string) => void;
  onAuthorBlocked: (authorId: string) => void;
  onRetryForYou: () => void;
  onRetryFollowing: () => void;
  sentinelRef: React.Ref<HTMLDivElement>;
}) {
  const isForYou = tab === "foryou";
  const itemCount = isForYou ? forYouItems.length : followingPosts.length;
  const loading = isForYou ? forYouLoading : followingLoading;
  const done = isForYou ? forYouDone : followingDone;
  const failed = isForYou ? forYouFailed : followingFailed;
  // Following has not "loaded empty" until its first request came back.
  const settled = isForYou ? true : followingLoaded;
  const initialEmpty = itemCount === 0 && !loading && !failed && settled;

  return (
    // -mx-4 cancels the column gutter: PostCard draws its own full-bleed
    // row separators, exactly as it does on the profile timeline.
    <div className="-mx-4">
      {initialEmpty && (
        <div className="px-6 py-16 text-center text-ink-400">
          {isForYou
            ? "Quiet on Sigma. Start the conversation."
            : "Your Following feed is empty. Follow accounts and their posts will land here."}
        </div>
      )}

      {isForYou
        ? forYouItems.map((item) =>
            item.kind === "post" ? (
              <PostCard
                key={item.post.id}
                post={item.post}
                viewerUserId={viewerUserId}
                onDeleted={onForYouDeleted}
                onAuthorBlocked={onAuthorBlocked}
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
              onDeleted={onFollowingDeleted}
              onAuthorBlocked={onAuthorBlocked}
            />
          ))}

      {/* ⚠️ DEMO SWITCH ON ONLY: a "couldn't load" strip under a fully seeded
          feed contradicts itself on screen — the demo viewer is signed out, so
          /api/posts/following 401s every time. The error still shows whenever
          there is nothing to read. With the viewer's switch off this clause
          is `!(false && ...)` = true, i.e. a real failure always shows. */}
      {failed && !loading && !(demoOn && itemCount > 0) && (
        <FeedLoadError
          label={
            isForYou
              ? "Couldn't load more posts."
              : "Couldn't load your Following feed."
          }
          onRetry={isForYou ? onRetryForYou : onRetryFollowing}
        />
      )}

      <div ref={sentinelRef} className="flex h-12 items-center justify-center">
        {loading && <Loader2 size={18} className="animate-spin text-ink-400" />}
        {done && itemCount > 0 && (
          <span className="text-xs text-ink-400">You&apos;re caught up.</span>
        )}
      </div>
    </div>
  );
}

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
 *  timeline bubble (not a re-implementation).
 *
 *  ⚠️ NO LONGER RENDERED BY THIS FILE (2026-10-09). The Feed tab that
 *  interleaved these bubbles is gone, so the only live mount is the dev
 *  catalog. The SERVER still builds `kind: "token" | "market" | "space"`
 *  items (src/lib/feed/scoring.ts injects them into /api/posts), so this is
 *  the renderer waiting for a surface rather than dead code — which is why it
 *  stays here with the union it mirrors instead of moving into the catalog. */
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
  // The viewer's demo switch — the space subject's seeded hearts and the
  // backstop below both read it.
  const demoOn = useDemoMode();
  // The live-space slot's engagement subject. Memoised on the space id so the
  // row below the card keeps ONE stable subject across re-renders (its
  // hydrate / realtime / viewport effects key off `market.slug`). Computed
  // unconditionally — hooks can't live inside the branch below.
  const spaceSubject = useMemo(
    () =>
      item.kind === "space" ? spaceToEngagementSubject(item.space, demoOn) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [item.kind, item.kind === "space" ? item.space : null, demoOn]
  );
  // The SAME room-open path the space card's body click uses — reused, not
  // re-invented, so comment lands in the room the card actually points at.
  const openSpaceRoom = useOpenSpaceRoom();
  // Comment → the subject's own chat, which lives inside its detail surface
  // (see the LaunchDetailModal / ExpandedMarketModal note at the imports).
  // One flag: only one branch of this card can be rendered at a time.
  const [chatOpen, setChatOpen] = useState(false);
  // BACKSTOP, after every hook: a fixture live space never renders for a
  // viewer whose demo switch is off, whichever source slipped it in (the
  // seeded deck and the server's discovery fallback are both gated already).
  if (!demoOn && item.kind === "space" && isDemoRoomId(item.space.id)) {
    return null;
  }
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
 *  Inactive tiles stay recessed (bg-ink-950, ink-400 text), so the two
 *  tiles never read as identical.
 *
 *  It had a sibling — FeedTabButton, the Feed tile with the Global ⇄
 *  Following arrow in it — which went with the Feed tab (2026-10-09). This is
 *  the only tile component left, which is why the active-signal reasoning
 *  above now lives in one place instead of two. */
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

