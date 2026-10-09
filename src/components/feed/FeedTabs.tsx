"use client";

// Tabs above the feed: Trenches / Thesis Markets.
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
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { Coins, Compass, Play } from "lucide-react";
import type { PostCardData } from "@/components/post/PostCard";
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
// FAKE_SIGMA_LAUNCHES, demoPredictionMarkets, the five mock-content exports,
// PHASE2_DEMO_QCARDS and DEMO_MODE itself were all imported HERE for the Feed
// tab's demo seed, and left with it (2026-10-09). Only the TYPE is still
// needed — FeedItem's token variant carries a launch shape.
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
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
type Tab = "creators" | "thesis";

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
  railColumns,
}: {
  /** ⚠️ ACCEPTED AND DELIBERATELY NOT DESTRUCTURED (2026-10-09). The ranked
   *  For You page these two props carry is no longer rendered here — the Feed
   *  tab is gone (see this file's header). They stay in the TYPE so
   *  /feed/page.tsx, /preview's ForYouPreviewClient and anything else passing
   *  them keep compiling unchanged, and they stay OUT of the destructure so
   *  nothing in this component can quietly half-read them. Dropping them is a
   *  server-side change (page.tsx stops building the ranked window), not a
   *  rename here. */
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
}) {
  const drawer = useNavDrawer();
  // Trenches opens the page (founder 2026-10-06).
  const [tab, setTab] = useState<Tab>("creators");
  const swipeRef = useRef<HTMLDivElement>(null);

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

  // Swipe-to-switch (touch) — cycle Trenches ⇄ Thesis Markets.
  //
  // ⚠️ THIS ARRAY IS THE SWIPE ORDER AND IS SEPARATE FROM THE STRIP ABOVE.
  // It used to read ["creators", "foryou", "thesis"] — three entries for a
  // three-tile strip — and the middle one is gone with the Feed tab. A stale
  // entry here does not fail to compile: it makes one swipe land on a tab
  // with no branch in the content region, i.e. a blank column.
  useEffect(() => {
    const node = swipeRef.current;
    if (!node) return;
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let dy = 0;
    const order: Tab[] = ["creators", "thesis"];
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

  return (
    // Round 33 (item 1): FIXED PANES on desktop — this root joins the
    // shell's height chain (AppShell caps the page at the viewport on
    // /feed), the tab strip + carousel pin as normal flex rows, and the
    // tab content below scrolls in its own internal region. Mobile keeps
    // the flowing page (all lg:-scoped).
    // `pt-14` reserves the mobile tab bar's height. The bar below is `fixed`
    // (out of flow) and AppShell suppresses its own MobileTopBar padding on
    // /feed, so without this the first row renders at top=0 — underneath
    // the bar's 0–56px band. `lg:pt-0` keeps desktop untouched.
    <div
      ref={swipeRef}
      className="pt-14 lg:pt-0 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col"
    >
      {/* Mobile fixed header — Sigma logo on the far left, the tabs
          filling the remaining width on the same horizontal eyeline.
          Replaces the standalone MobileTopBar on this page (it
          self-suppresses on /feed). Uses `fixed` (not sticky) so the bar
          stays anchored at the top of the viewport on every mobile browser,
          including iOS Safari which has historically mishandled
          sticky-inside-flex layouts.

          ⚠️ grid-cols-2, COUNTED BY HAND. It was grid-cols-3 for the
          Trenches / Feed / Thesis strip; with the Feed tile gone a stale 3
          would leave a phantom third column and shrink both surviving tiles
          to two thirds width. Tailwind cannot derive this from the Tab union
          — the count is a literal in the class string. */}
      <div className="lg:hidden fixed top-0 inset-x-0 z-30 bg-black/80 backdrop-blur border-b border-ink-600 h-14 flex items-stretch">
        <button
          type="button"
          onClick={() => drawer?.openDrawer()}
          aria-label="Open navigation"
          className="shrink-0 self-center ml-2 h-10 w-10 rounded-2xl hover:bg-ink-700 inline-flex items-center justify-center transition"
        >
          <SigmaMark size={26} />
        </button>
        <div className="flex-1 grid grid-cols-2 gap-1.5 px-2 py-1.5">
          <TabButton
            active={tab === "creators"}
            onClick={() => setTab("creators")}
            icon={<Coins size={13} />}
            label="Trenches"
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
          surfaces in place. Same hand-counted grid-cols note as the mobile
          bar above. */}
      <div className="hidden lg:grid grid-cols-2 gap-2 px-4 py-2 border-b border-ink-600 -mx-4 lg:shrink-0">
        <TabButton
          active={tab === "creators"}
          onClick={() => setTab("creators")}
          icon={<Coins size={14} />}
          label="Trenches"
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
          <CreatorsWorkspace />
        )}
      </div>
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

