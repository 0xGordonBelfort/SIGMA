"use client";

// LaunchpadPageLayout — the Sigma Terminal. The /launchpad route's main
// content area (everything right of the app's left sidebar). Five tabs:
//
//   Trending · DEX · Multi-DEX · Sigma Creator · Sigma Pre-Sale
//
// Tab behaviour:
//   • Trending / DEX / Multi-DEX → the dense rectangular Padre.gg-style
//     board (TerminalBoard: New / Mid Curve / Graduated columns). These
//     run full-width (wideMode) with NO right rail. Clicking a card
//     navigates (?token=<mint>) to the full-page Padre-style
//     TokenTradingView, which replaces the board while the left nav stays
//     put; clicking its Fast Buy button does a quick buy instead.
//   • Creators → the COMMUNITIES HUB (founder 2026-11-23): the full
//     CommunitiesView that /communities used to render — every launch
//     auto-creates a community, so the two surfaces were one. The tab keeps
//     the label "Creators" and the key `creator`; /communities now 307s
//     here. Creator tokens stay reachable from the feed's Trenches grid and
//     the dock's Creator Tokens module.
//   • Sigma Pre-Sale → the LOCKED pre-sale cue-card grid
//     (PreSaleCueCard), with the shared right rail.
//
// STRICT: the live modals and token detail views are NOT modified here.
// The dense board + its card are a separate surface layered on top.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { launchTradeChain, solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronDown,
  Coins,
  Flame,
  Gauge,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Repeat,
  SlidersHorizontal,
  TrendingUp,
  Users,
} from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import {
  DOCK_MIN_WIDTH_PX,
  useDockUx,
  useWideDesktop,
} from "@/components/dock/DockUxContext";
import { TakeoverModalShell } from "@/components/dock/useDockOrModal";
import { DockTokenSemiView } from "@/components/dock/DockSemiExpanded";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useTerminalMode } from "@/components/nav/TerminalModeContext";
import {
  getPerpsSidebar,
  getPerpsSidebarServer,
  setPerpsQuery,
  submitPerpsQuery,
  subscribePerpsSidebar,
} from "@/components/nav/perpsSidebar";
import {
  buildGlobalDemoSpaces,
  buildLiveSpaces,
} from "@/components/launchpad/liveSpaces";
import { LiveSpacesDrawer } from "@/components/launchpad/LiveSpacesDrawer";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  liveSpaceCardToRoom,
  useLgViewport,
  useLiveSpacesFeed,
} from "@/lib/liveSpaces/liveSpacesFeed";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { cn } from "@/lib/utils";
// LaunchCreateInline is only rendered in create mode (?create=…), yet it
// statically pulls in the whole Solana stack (launchPipeline → @solana/web3.js
// + @coral-xyz/anchor + wallet adapters). Loading it lazily keeps that large
// module graph OUT of the default Sigma Terminal bundle, which is the single
// biggest contributor to the route's dev compile time / first load.
const LaunchCreateInline = lazy(() =>
  import("./LaunchCreateInline").then((m) => ({ default: m.LaunchCreateInline }))
);
import { TerminalQCardGrid } from "@/components/cuecards/TerminalQCardGrid";
import { TerminalBoard } from "./TerminalBoard";
import { DexScreener } from "./DexScreener";
import { DEMO_MODE } from "@/lib/demoMode";
import { TerminalBottomBar, type TerminalViewer } from "./TerminalBottomBar";
import {
  LiquiditySection,
  LIQUIDITY_NAV_TABS,
  FilterMenu,
  type LiquidityTab,
  type ChipKey,
  type TimeRange,
  type SortKey,
  type SortDir,
} from "./LiquiditySection";
import {
  TRENDING_CATEGORIES,
  type TrendingCategory,
} from "./TrendingCueRail";
import { TerminalRailAlternator } from "./TerminalRailAlternator";
import { TopRailCategoryDropdown } from "./TopRailCategoryDropdown";
import { useTrendingCategory } from "@/lib/launchpad/useTrendingCategory";
import {
  SigmaTopBar,
  type TopBarWatchlist,
  type TopBarWatchlistToken,
} from "@/components/chrome/SigmaTopBar";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import {
  useTopBarSlots,
  type TopBarSlots,
} from "@/components/chrome/TopBarContext";
import { TradeViewV2Preview } from "./tradeViewV2/TradeViewV2Preview";
import {
  PerpsStrikeLine,
  PerpsComingSoonNote,
} from "./PerpsComingSoonScribble";
import dynamic from "next/dynamic";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { phoneLayoutNow, usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { askHomeView } from "@/components/nav/dexView";
import { DEX_ON_PHONE, phoneDexPage } from "@/components/nav/phoneDex";
import { PERPS_ON_PHONE, SIGMA_PERPS } from "@/features/perps/config";
import { PerpsFitPane } from "@/features/perps/PerpsFitPane";
const PerpsTab = dynamic(
  () => import("@/features/perps/PerpsTab").then((m) => m.PerpsTab),
  { ssr: false }
);
// UNDER `lg`, PERPS IS THE PHONE'S OWN LIST and its market pages
// (features/perps/phone), in this page's place, header and all. Drawn first and
// approved 2026-12-24 ("Looks good"); until then phones and tablets had one
// line here saying Perps was on desktop only.
const PhonePerps = dynamic(
  () => import("@/features/perps/phone/PerpsBoard").then((m) => m.PerpsBoard),
  { ssr: false }
);
// UNDER `lg`, THESIS MARKETS IS THE PHONE'S OWN LIST TOO, the same one that is
// the landing page's third tab: what a shared market's link opens on a phone.
const PhoneThesis = dynamic(
  () => import("@/components/feed/home/ThesisBoard").then((m) => m.ThesisBoard),
  { ssr: false }
);
// THE DESKTOP'S PERPS STAYS OFF PHONES AND TABLETS (2026-11-22): under `lg`,
// and on any coarse-pointer device (an iPad in landscape is 1024px+ wide, so
// width alone would let it in), PerpsTab is NOT MOUNTED. A wide tablet still
// has the one static line. Two layers:
//   – CSS first (PERPS_BLOCK_QUERY's twin in the classes at the mount), so
//     nothing flashes before hydration;
//   – this store, which keeps PerpsTab unmounted. The server snapshot says
//     "blocked": PerpsTab is ssr:false anyway, so desktop loses nothing, and
//     a phone never mounts it even for the hydrating render.
// A dev-only door, ?perpsMobile=1, opens it there when NODE_ENV is
// "development"; a production build ignores the parameter.
const PERPS_BLOCK_QUERY = "(max-width: 1023.98px), (pointer: coarse)";
const subscribePerpsBlock = (onChange: () => void) => {
  const mq = window.matchMedia(PERPS_BLOCK_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};
const perpsBlockedNow = () => window.matchMedia(PERPS_BLOCK_QUERY).matches;
const perpsBlockedOnServer = () => true;
function usePerpsDeviceBlocked(): boolean {
  return useSyncExternalStore(subscribePerpsBlock, perpsBlockedNow, perpsBlockedOnServer);
}
// The TerminalEntry → Tv2TokenData mapper used to be DEFINED here (see the
// note in ./entryToTv2Token for why it moved). It is re-exported below so
// every existing `import { entryToTv2Token } from ".../LaunchpadPageLayout"`
// keeps resolving unchanged — the move must be invisible to callers.
import { entryToTv2Token } from "./entryToTv2Token";
import { useDexRows } from "./useDexRows";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import {
  getTerminalEntryByMint,
  terminalEntryFromLaunch,
} from "./terminalData";
import type {
  TerminalBucket,
  TerminalEntry,
  TerminalTab,
} from "./terminalData";
import { isLiveTerminal } from "@/lib/terminal/source";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import {
  CreateCalloutComposer,
  type CalloutSubject,
} from "./CreateCalloutComposer";
import { PriorityFeeModal } from "./PriorityFeeModal";
import { PurchaseDexBoostsModal } from "./PurchaseDexBoostsModal";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { applySlippage } from "@/lib/solana/marketDecode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { readSolUsdSync } from "@/lib/launchpad/useSolUsd";
import { flashItemToast } from "./standardItemActions";
import { CommunitiesSkeleton } from "@/components/communities/CommunitiesSkeleton";
import type { CreatorsHub } from "@/lib/communities/creatorsHub";
import { EmptyMark } from "@/components/ui/EmptyList";
import { PhoneWords } from "@/components/ui/PhoneWords";
import { PhoneWait } from "@/components/ui/PhoneWait";
import { TokenLink } from "@/components/token/phone/TokenLink";

// Padre-style full-page trading view — replaces the board (keeping the
// left nav) when a board card or trending cue card is opened. URL-driven
// via ?token=<mint>, so it behaves like a route change.
const TokenTradingView = lazy(() =>
  import("./TokenTradingView").then((m) => ({ default: m.TokenTradingView }))
);

// Full Sigma Predictions experience — the EXACT same component the
// standalone /prediction-markets page renders, so the in-Terminal
// "Sigma Predictions" tab gets every feature back verbatim: the six
// category views (Politics · Crypto · Finance · Sports · Entertainment ·
// Geopolitics), the interactive world map (zoom + pan + country
// highlighting) on the Geopolitics tab, the grid/banner layout toggle,
// search, the pinned right rail, the expanded-market modal and the
// suggest-market drawer. Lazy so the other Terminal tabs don't pay for
// it. It self-manages its own right rail via the override context.
const PredictionMarketsPageLayout = lazy(() =>
  import("@/components/prediction-markets/PredictionMarketsPageLayout").then(
    (m) => ({ default: m.PredictionMarketsPageLayout })
  )
);

// The Creators tab's content — the EXACT CommunitiesView that /communities
// rendered before the consolidation (founder 2026-11-23), mounted in its
// Terminal-embed mode (`inTerminal`). Same recipe as the Thesis tab's
// PredictionMarketsPageLayout above: lazy, so the other tabs don't pay for
// the hub's Frats / Pre-launch / engagement graph. The loader is shared so
// a click on the tab can start the chunk alongside its server round trip.
const loadCommunitiesView = () =>
  import("@/components/communities/CommunitiesView");
const CommunitiesView = lazy(() =>
  loadCommunitiesView().then((m) => ({ default: m.CommunitiesView }))
);

/** Where the Creators hub was when a takeover covered it: the first link
 *  still on screen (its href, which of that href's links it was, and how
 *  far down the screen it sat), plus the raw window offset as a fallback. */
type HubPlace = { y: number; href: string | null; nth: number; top: number };

export type LaunchpadTab =
  | "trending"
  | "dex"
  | "multidex"
  | "creator"
  | "presale"
  /** Thesis markets (founder 2026-10-24): token-conviction bets. The
   *  SAME card and flow the tab had — only the word changed. */
  | "thesis"
  | "perps";

const BOARD_TABS: readonly LaunchpadTab[] = ["trending", "dex", "multidex"];

/** Every tab the ?tab= URL→state resync effect will honor — the same
 *  allowlist the server page applies to initialTab. */
const RESYNCABLE_TABS: readonly LaunchpadTab[] = [
  "trending",
  "dex",
  "multidex",
  "creator",
  ...(PRESALES_SURFACED ? (["presale"] as LaunchpadTab[]) : []),
  "thesis",
  "perps",
];

/** BACK-COMPAT RE-EXPORT. `entryToTv2Token` now lives in its own module
 *  (./entryToTv2Token) so callers outside the Terminal — the For You feed's
 *  Creators grid, which docks the semi-expanded trade ticket — can use the
 *  mapper without pulling this ~1900-line page (and its Solana graph) into
 *  their bundle. Existing importers of this path are untouched by the move;
 *  new ones should import the module directly. */
export { entryToTv2Token };

/** The loose shape /trade-view-v2/[mint] admits (its MINT_RE): wider than
 *  base58 so the seeded `Demo…` TokenLaunch rows still resolve. */
const LOOSE_MINT_RE = /^[A-Za-z0-9]{6,64}$/;

function isBoardTab(t: LaunchpadTab): t is "trending" | "dex" | "multidex" {
  return BOARD_TABS.includes(t);
}

interface LaunchpadPageLayoutProps {
  fairLaunches: FakeSigmaLaunch[];
  presales: FakeSigmaLaunch[];
  /** OPEN prediction-market feed for the "Sigma Predictions" tab.
   *  Same payload shape as the standalone /prediction-markets page. */
  thesisMarkets?: LivePredictionCardData[];
  /** Hydrated from the server's ?tab= searchParam. The client takes
   *  ownership after first render and updates the URL on switch. */
  initialTab?: LaunchpadTab;
  /** Signed-in viewer — used by the bottom bar's PnL share card. */
  viewer?: TerminalViewer | null;
  /** REVIEW-ONLY injection seam: forwarded to TerminalBoard so the
   *  /trenches-preview route can feed the board a deterministic dataset.
   *  Omitted (every real caller) → the board's env-selected mock/live
   *  feed exactly as before. */
  boardColumnsOverride?: Record<TerminalBucket, TerminalEntry[]>;
  /** REVIEW-ONLY: render the fabricated DexScreener on the DEX tab even
   *  outside DEMO_MODE, so /trenches-preview can review the screener
   *  design. Omitted (every real caller) → the honest "coming online"
   *  placeholder exactly as before. */
  forceDexScreener?: boolean;
  /** REVIEW-ONLY (round 19): simulate a live feed on the cue-card grids —
   *  every ~8–15s a synthesized mock item slides into slot 1 of the
   *  ACTIVE tab's grid (Pre-Sales / Thesis Markets) while the last item
   *  drops, exercising the pump.fun conveyor FLIP end-to-end.
   *  Omitted (every real caller) → no simulation. */
  simulateLiveInserts?: boolean;
  /** The Creators tab's communities hub (lib/communities/creatorsHub). The
   *  real page loads it only for a ?tab=creator request — every tab switch
   *  is a server round trip already — so it is null on the other tabs and
   *  the tab paints its skeleton until the switch's payload lands. The
   *  review mounts pass a fixture. */
  creatorsHub?: CreatorsHub | null;
}

export function LaunchpadPageLayout({
  fairLaunches,
  presales,
  thesisMarkets = [],
  initialTab = "trending",
  viewer = null,
  boardColumnsOverride,
  forceDexScreener = false,
  simulateLiveInserts = false,
  creatorsHub = null,
}: LaunchpadPageLayoutProps) {
  const router = useRouter();
  // Own route path (/launchpad in production) — used for tab/token URL
  // updates so dev review mounts of this layout stay on their own route.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // The desktop's Perps on phones/tablets: blocked (see usePerpsDeviceBlocked).
  // The door exists only in a development build.
  const perpsDeviceBlocked = usePerpsDeviceBlocked();
  const perpsMobileDoor =
    process.env.NODE_ENV === "development" && searchParams.get("perpsMobile") === "1";
  const phonePerps = PERPS_ON_PHONE && !perpsMobileDoor;
  const phoneLayout = usePhoneLayout();
  // The boards, Swap and the pools here are the desktop's: a phone has its own pages for them
  // (nav/phoneDex.ts). A development mount of this layout keeps them.
  const phonesOwn = phoneLayout && pathname === "/launchpad" ? phoneDexPage(searchParams) : null;
  useEffect(() => {
    if (!phonesOwn) return;
    if (phonesOwn === DEX_ON_PHONE) askHomeView("dex");
    router.replace(phonesOwn);
  }, [phonesOwn, router]);
  // The viewer's demo switch (pinned for the page). It decides whether a
  // fixture mint resolves on a deep link / watchlist, whether a real launch's
  // board entry carries seeded metrics (terminalEntryFromLaunch), and the
  // live-spaces drawer's demo rooms below.
  const demo = useDemoMode();
  // "Trending" is no longer a tab — its carousel is pinned permanently
  // above the board. A legacy ?tab=trending deep-link lands on DEX.
  const [activeTab, setActiveTab] = useState<LaunchpadTab>(
    initialTab === "trending" ? "dex" : initialTab
  );
  // On Creators the query rides the URL (the hub mirrors it as ?q=), so a
  // load or Back onto a filtered list starts filtered — the top bar shows
  // it, and the scroll restore below measures the right list.
  const [searchQuery, setSearchQuery] = useState(() =>
    initialTab === "creator" ? searchParams.get("q") ?? "" : ""
  );
  // ── ?tab= URL→STATE RESYNC ──
  // activeTab is seeded ONCE from the server's initialTab, so a
  // CLIENT-side push to this same route with a new ?tab= (the
  // /prediction-markets → tab=predictions redirect landing while the
  // Terminal is already mounted, a dock module's tab=dex&v2= push, the
  // watchlist drawer) used to leave the page on the old tab while the
  // URL claimed the new one — the same bug class the ?create= effect
  // below already solves for its own param. One-way URL→state:
  // handleTabChange writes state→URL and this no-ops on the echo.
  const urlTabParam = searchParams.get("tab");
  useEffect(() => {
    if (!urlTabParam) return;
    const next = (
      urlTabParam === "trending" ? "dex" : urlTabParam
    ) as LaunchpadTab;
    if (!RESYNCABLE_TABS.includes(next)) return;
    setActiveTab((cur) => {
      if (cur === next) return cur;
      // Mirror handleTabChange's reset — a genuinely new tab starts
      // with a clean search, same as a clicked switch. Except Creators,
      // whose query rides the URL (the hub mirrors it as ?q=): a Back onto
      // a filtered hub starts filtered, as the initial state does, so the
      // scroll restore measures the list its offset was saved in.
      setSearchQuery(next === "creator" ? searchParams.get("q") ?? "" : "");
      return next;
    });
    // activeTab deliberately NOT a dep: resync fires on URL change only,
    // never re-asserts the URL over a fresher user click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTabParam]);
  // Which signal the top "what's hot" carousel surfaces. Round 32 (item
  // 7): the state moved into the app-wide trending-category store — the
  // shell bar's DEFAULT dropdown (every non-registering page) writes the
  // same store, so a pick made anywhere lands here already applied. The
  // Terminal keeps registering its OWN dropdown (predictions picks switch
  // the in-page tab instead of navigating), but reads/writes shared state.
  const [topRailCategory, setTopRailCategory] = useTrendingCategory();

  // ── Round 19: PREVIEW-ONLY simulated live feed ─────────────────────
  // While the active tab is Pre-Sales / Thesis Markets, a synthesized mock
  // item is prepended every 8–15s (rotating over the real rows as
  // templates); the merged lists below cap at the original length so every
  // insert drops the last item (exit path exercised). Creators has no cue
  // grid since it became the communities hub (2026-11-23), so fair launches
  // are no longer simulated.
  const [simPresale, setSimPresale] = useState<FakeSigmaLaunch[]>([]);
  const [simMarkets, setSimMarkets] = useState<LivePredictionCardData[]>([]);
  const simCounter = useRef(0);
  useEffect(() => {
    if (!simulateLiveInserts) return;
    const kind =
      activeTab === "presale"
        ? "presale"
        : activeTab === "thesis"
          ? "markets"
          : null;
    if (!kind) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      timer = setTimeout(() => {
        if (cancelled) return;
        const n = simCounter.current++;
        if (kind === "presale" && presales.length > 0) {
          setSimPresale((p) =>
            [synthesizeSimLaunch(presales[n % presales.length], n), ...p].slice(
              0,
              8
            )
          );
        } else if (kind === "markets") {
          const base = thesisMarkets.find((m) =>
            m.outcomes.some((o) => o.label.toLowerCase() === "yes")
          );
          if (base) {
            setSimMarkets((p) =>
              [synthesizeSimMarket(base, n), ...p].slice(0, 8)
            );
          }
        }
        tick();
      }, 8000 + Math.random() * 7000);
    };
    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [simulateLiveInserts, activeTab, presales, thesisMarkets]);

  const livePresales = useMemo(
    () =>
      simPresale.length
        ? [...simPresale, ...presales].slice(0, presales.length)
        : presales,
    [simPresale, presales]
  );
  const liveMarkets = useMemo(
    () =>
      simMarkets.length
        ? [...simMarkets, ...thesisMarkets].slice(
            0,
            thesisMarkets.length
          )
        : thesisMarkets,
    [simMarkets, thesisMarkets]
  );

  // Round 19: the header ⭐ dropdown resolver also gets the page's OWN
  // launch pool (real Prisma-backed creators + presales aren't in the
  // fixture/screener universes, so their stars wouldn't list otherwise).
  const watchlistLaunchPool = useMemo(
    () => [...fairLaunches, ...livePresales],
    [fairLaunches, livePresales]
  );
  const [createOpen, setCreateOpen] = useState(false);
  // The chain a ?create= deep link asked for (`&chain=robinhood` from
  // /create) — read once with the param, before it is stripped (audit F150).
  const [createChain, setCreateChain] = useState<"solana" | "robinhood">("solana");
  // Trigger for the Sigma Predictions suggest-market drawer, flipped
  // on when the universal left-nav Create menu routes here with
  // ?create=prediction. Reset by the child once consumed.
  const [suggestPrediction, setSuggestPrediction] = useState(false);
  // Create Callout composer — opened by ?create=callout (a callout needs a
  // token/market subject, so this is a search-and-pick picker).
  const [calloutOpen, setCalloutOpen] = useState(false);

  // Full-page token trading view — URL-driven via ?token=<mint>. Opening
  // a board/trending card pushes the mint into the URL (so it's a real,
  // shareable, browser-back-able route change); the view renders in place
  // of the board while the left nav stays put. We cache the clicked entry
  // so the common path renders instantly, and fall back to a
  // deterministic by-mint lookup for cold deep-links / refreshes.
  const tokenMint = searchParams.get("token");
  const [entryCache, setEntryCache] = useState<Record<string, TerminalEntry>>(
    {}
  );
  // A fixture mint resolves from the board pool only with the viewer's demo
  // switch on (getTerminalEntryByMint stays ungated as the Fast Buy mock
  // detector below — this is the RENDER use).
  const fixtureEntryFor = useCallback(
    (mint: string) => (demo ? getTerminalEntryByMint(mint) : null),
    [demo]
  );
  const activeTokenEntry = useMemo(
    () =>
      tokenMint
        ? (entryCache[tokenMint] ?? fixtureEntryFor(tokenMint))
        : null,
    [tokenMint, entryCache, fixtureEntryFor]
  );

  // ── TradeView V2 (round 15) — the DEX tab's click destination ────
  // ?v2=<mint> renders the NEW expanded trade view (imported from
  // origin/main's tradeViewV2 set) in place of the board, same URL-driven
  // pattern as ?token=. Only the DEX screener routes here; every other
  // surface keeps the classic ?token= TokenTradingView flow.
  const v2Mint = searchParams.get("v2");
  // The screener's 50-token universe for cold ?v2= deep-links (clicks
  // always cache; this mirrors the Watchlist drawer's resolver).
  const { rows: dexRows } = useDexRows();
  const dexEntryByMint = useMemo(() => {
    const m = new Map<string, TerminalEntry>();
    for (const r of dexRows) {
      // The row's origin rides on the entry (beta items 21–25): a cold
      // ?v2= deep link for a screener row must not guess from the mint.
      m.set(r.launch.mint, { ...terminalEntryFromLaunch(r.launch, demo, r.bucket), isSigma: r.isSigma });
    }
    return m;
  }, [dexRows, demo]);
  const v2Entry = useMemo(
    () =>
      v2Mint
        ? (entryCache[v2Mint] ??
          fixtureEntryFor(v2Mint) ??
          dexEntryByMint.get(v2Mint) ??
          null)
        : null,
    [v2Mint, entryCache, fixtureEntryFor, dexEntryByMint]
  );

  // Cold deep-link resolver — ?token=<mint> OR ?v2=<mint> arriving from
  // ANOTHER page (feed Q-cards, shared links, refreshes) has an empty
  // entryCache, and getTerminalEntryByMint only knows the DEV fixture
  // pool, so a REAL TokenLaunch mint would previously fall through
  // silently — ?token= to the board, ?v2= to the $Bread demo fixture
  // (a stale share link rendered a fully-populated fake token). Resolve
  // it against /api/launchpad/[mint] (Prisma-backed, serializeForCard
  // shape) and map through terminalEntryFromLaunch — the SAME adapter
  // the trending carousel already uses for real presale rows, and
  // exactly what a board-card click would have cached. Distinguishes
  // loading / not-found / error so the user always sees an honest state.
  const [deepLinkStatus, setDeepLinkStatus] = useState<
    "loading" | "notFound" | "error" | null
  >(null);
  // The one unresolved deep-link mint (?token= takes precedence; the two
  // params never ride the same URL). null when everything resolves locally.
  const pendingDeepLinkMint =
    tokenMint && !entryCache[tokenMint] && !fixtureEntryFor(tokenMint)
      ? tokenMint
      : v2Mint && !v2Entry
        ? v2Mint
        : null;
  useEffect(() => {
    // Already resolvable (cached click or fixture mint) — nothing to do.
    if (!pendingDeepLinkMint) {
      setDeepLinkStatus(null);
      return;
    }
    const mint = pendingDeepLinkMint;
    let cancelled = false;
    setDeepLinkStatus("loading");
    (async () => {
      try {
        const res = await fetch(
          `/api/launchpad/${encodeURIComponent(mint)}`,
          { cache: "no-store" }
        );
        if (res.status === 404) {
          if (!cancelled) setDeepLinkStatus("notFound");
          return;
        }
        let found: FakeSigmaLaunch | undefined;
        if (res.status === 400) {
          // 400 BAD_MINT: the id is neither base58 nor 0x. Genuinely
          // malformed input can never resolve, so it is "not found", never
          // the transient "try again shortly" (e2e 51/111). But seeded
          // TokenLaunch rows exist whose `Demo…` mints fail base58 (they
          // contain an `l`); /trade-view-v2/[mint] resolves those through a
          // loose shape guard, so a plausible id is looked up in the live
          // feed (same serializeForCard shape) before it is called missing.
          if (!LOOSE_MINT_RE.test(mint)) {
            if (!cancelled) setDeepLinkStatus("notFound");
            return;
          }
          const live = await fetch("/api/launchpad/live", { cache: "no-store" });
          if (!live.ok) throw new Error(`live lookup ${live.status}`);
          const feed = (await live.json()) as { launches?: FakeSigmaLaunch[] };
          found = feed.launches?.find((l) => l.mint === mint);
          if (!found && !cancelled) {
            // Outside the live feed (other status, past its top 100): hand
            // the id to /trade-view-v2/[mint], whose server read admits the
            // loose shape and finds ANY existing row. A miss there redirects
            // back to ?v2=, so a short-lived per-mint marker turns that
            // second arrival into "not found" instead of a redirect loop.
            const key = `sigma:tv2-probe:${mint}`;
            // No storage (blocked) means no loop guard, so no probe either.
            let probe = false;
            try {
              const probedAt = Number(sessionStorage.getItem(key) ?? 0);
              if (Date.now() - probedAt < 30_000) {
                sessionStorage.removeItem(key);
              } else {
                sessionStorage.setItem(key, String(Date.now()));
                probe = true;
              }
            } catch {
              // Storage is blocked: no loop guard, so no probe either.
            }
            if (probe) {
              router.replace(`/trade-view-v2/${encodeURIComponent(mint)}`);
              return;
            }
          }
        } else {
          if (!res.ok) throw new Error(`launch lookup ${res.status}`);
          const body = (await res.json()) as { launch?: FakeSigmaLaunch };
          found = body.launch;
        }
        if (cancelled) return;
        if (!found) {
          setDeepLinkStatus("notFound");
          return;
        }
        const launch = found;
        // Bucket from lifecycle phase — mirrors the board's grouping.
        const bucket =
          launch.phase === "graduated"
            ? "graduated"
            : launch.phase === "live"
              ? "mid"
              : "new";
        setEntryCache((prev) => ({
          ...prev,
          [launch.mint]: terminalEntryFromLaunch(launch, demo, bucket),
        }));
        setDeepLinkStatus(null);
      } catch {
        if (!cancelled) setDeepLinkStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingDeepLinkMint, demo, router]);

  // NOTE: the "Sigma Predictions" tab no longer keeps any local state
  // here. It renders the full <PredictionMarketsPageLayout /> (the exact
  // standalone-page component), which owns its own selected-market /
  // expanded-modal / category / map / right-rail state internally.

  // Per-tab selection for the Q-card tabs (Creator / Pre-Sale). Round 35
  // (item 4): selection now drives the DOCK's semi-expanded ticket view
  // (the r29 right rail it used to feed is gone from these tabs), so it
  // starts EMPTY — the dock shows the module stack until the first card
  // click populates it.
  const [selectedByTab, setSelectedByTab] = useState<{
    creator: string | null;
    presale: string | null;
  }>({ creator: null, presale: null });

  const onBoardTab = isBoardTab(activeTab);
  const isPresaleTab = activeTab === "presale";
  const isThesisTab = activeTab === "thesis";

  // Full-width Liquidity section (DEX-tab water-droplet). Replaces the board
  // area while the left nav + terminal header stay put.
  const [liquidityOpen, setLiquidityOpen] = useState(false);
  // The live Liquidity sub-tab — surfaced in the shared Sigma Terminal top nav
  // (Swap / All Pools / My Positions) while the Swap view is open. The Swap
  // top-nav tab opens to "swap"; the bottom-bar P&L drawer to "positions";
  // the DEX water-droplet to "all".
  const [liquidityTab, setLiquidityTab] = useState<LiquidityTab>("swap");
  const openLiquidity = useCallback(
    (tab: LiquidityTab = "swap") => {
      if (phoneLayoutNow()) {
        router.push(tab === "positions" ? "/swap?tab=mine" : tab === "swap" ? "/swap?tab=swap" : "/swap");
        return;
      }
      setLiquidityTab(tab);
      setLiquidityOpen(true);
    },
    [router]
  );
  // Pool search / filter / sort — lifted here so the Filter button + Search bar
  // can live on the shared top-nav row (far right) while LiquiditySection stays
  // chromeless and just consumes these values to filter the pool list.
  const [poolQuery, setPoolQuery] = useState("");
  const [poolChip, setPoolChip] = useState<ChipKey | null>(null);
  const [poolTimeRange, setPoolTimeRange] = useState<TimeRange>("24h");
  const [poolSortKey, setPoolSortKey] = useState<SortKey>("volume");
  // Pool list layout — list (default) or grid (cue cards).
  const [poolLayout, setPoolLayout] = useState<"list" | "grid">("list");
  // Transaction Priority Fee settings modal.
  const [priorityFeeOpen, setPriorityFeeOpen] = useState(false);
  const [poolSortDir, setPoolSortDir] = useState<SortDir>("desc");
  // Deep-link from the feed's "Add Liquidity" repost card: ?liquidityPool=<id>
  // opens the Liquidity view and auto-pops the Add modal for that pool.
  const [pendingAddPoolId, setPendingAddPoolId] = useState<string | null>(null);
  useEffect(() => {
    const pid = searchParams.get("liquidityPool");
    if (!pid || phoneLayoutNow()) return;
    setPendingAddPoolId(pid);
    setLiquidityTab("all");
    setLiquidityOpen(true);
    router.replace(`/launchpad?tab=${activeTab}`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);
  // SWAP HAS AN ADDRESS HERE. It is not a tab: it is the Swap view the "Swap"
  // button opens over the board, held in state. ?swap=1 opens it on arrival from
  // another page, then leaves the URL: /swap is a phone's own page
  // (components/pools/phone), and sends a desktop here.
  useEffect(() => {
    if (searchParams.get("swap") !== "1" || phoneLayoutNow()) return;
    setLiquidityTab("swap");
    setLiquidityOpen(true);
    // The board under the Swap view is the DEX board.
    router.replace("/launchpad?tab=dex", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Flip the whole shell (nav, bottom bar, Create button, accents) blue
  // while the Liquidity view is open; revert to green when it closes.
  const { setLiquidityMode } = useTerminalMode();
  useEffect(() => {
    // The app stays Sigma green everywhere — never flip the shell (nav, bottom
    // bar, Create button, left sidebar) to the blue liquidity theme.
    setLiquidityMode(false);
    return () => setLiquidityMode(false);
  }, [liquidityOpen, setLiquidityMode]);

  // ── THE HUB'S PLACE ACROSS A TAKEOVER (Creators, 2026-11-24) ──────────
  // The Creators tab scrolls the window, as /communities did, so Back and
  // Forward land on each history entry's own offset — the browser's
  // restore, which this page leaves alone (a community room's Back, two hub
  // entries). What the browser cannot restore is a takeover that covers the
  // hub in place: Swap has no history entry at all, V2's "Back to the
  // board" is a push, and after V2 / ?token= / create the chrome above the
  // hub comes back a beat late (the shell bar those views hide, the hub's
  // carousel refilling), so even a Back lands off. So the hub's place is
  // recorded as its wrapper unmounts (trackHubScroll's cleanup), a takeover
  // opening over it arms the restore, and the hub's next mount on this page
  // puts it back. A tab-bar switch disarms it: a fresh visit starts at the
  // top, as on every tab.
  const hubPlaceRef = useRef<HubPlace>({ y: 0, href: null, nth: 0, top: 0 });
  const restoreHubRef = useRef(false);
  const handleTabChange = useCallback(
    (next: LaunchpadTab) => {
      setLiquidityOpen(false);
      if (next === activeTab) return;
      restoreHubRef.current = false;
      // Creators scrolls the WINDOW (its hub flows at page height), and the
      // switch below keeps the offset (scroll: false). So a hub offset would
      // follow the viewer onto the next tab, and a board's would carry into
      // the hub: crossing into or out of Creators starts at the top.
      if (activeTab === "creator" || next === "creator") {
        window.scrollTo({ top: 0, behavior: "instant" });
      }
      setActiveTab(next);
      setSearchQuery("");
      // Current pathname (== /launchpad on the real page) rather than a
      // hardcoded route, so the dev review mounts (/trenches-preview)
      // keep tab state in-place instead of bouncing to the auth gate.
      router.replace(`${pathname}?tab=${next}`, { scroll: false });
    },
    [activeTab, router, pathname]
  );

  // Pre-sale tokens projected into board-entry shape so the trending
  // carousel can surface them under the "Pre-Sales" category WITHOUT
  // navigating away from the DEX / Terminal tab (ex-"Quick Trade").
  const presaleEntries = useMemo(
    () => presales.map((l) => terminalEntryFromLaunch(l, demo, "new")),
    [presales, demo]
  );

  // Callout subjects: every token (fair launches + presales, deduped by mint)
  // and every open prediction market, normalized for the picker.
  const calloutSubjects = useMemo<CalloutSubject[]>(() => {
    const byMint = new Map<string, FakeSigmaLaunch>();
    for (const l of [...fairLaunches, ...presales]) byMint.set(l.mint, l);
    const tokens: CalloutSubject[] = [...byMint.values()].map((l) => ({
      kind: "TOKEN",
      id: l.mint,
      name: l.name,
      sublabel: `$${l.ticker}`,
      imageUrl: l.imageUrl,
      emoji: l.emoji,
      // The cap the composer shows the call being made at — the SAME
      // launch.marketCapUsd the board rows already render (0 when the
      // indexer has none, which the composer reports as "no market cap
      // on record" rather than "$0").
      marketCapUsd: l.marketCapUsd,
    }));
    const markets: CalloutSubject[] = thesisMarkets.map((m) => ({
      kind: "MARKET",
      id: m.id,
      name: m.question,
      sublabel: m.category,
      imageUrl: m.imageUrl,
    }));
    return [...tokens, ...markets];
  }, [fairLaunches, presales, thesisMarkets]);

  // Open the expanded trading view for a card.
  //
  // /trade-view-v2/[mint] is the official expanded view, but it is MINT-KEYED
  // and server-resolved: it can only render tokens that exist as TokenLaunch
  // rows. Several surfaces here are fixture-backed and have no row —
  // DexBoostRail's `<ticker>sigmadex` mints, and the whole terminal board when
  // NEXT_PUBLIC_TERMINAL_DATA_SOURCE is "mock" (explicit dev opt-in — the
  // default is "live"). Sending those to
  // the route would be a guaranteed 404, so they keep the in-page ?token= view.
  const openTokenInPage = useCallback(
    (entry: TerminalEntry) => {
      setEntryCache((prev) => ({ ...prev, [entry.launch.mint]: entry }));
      router.push(`${pathname}?tab=${activeTab}&token=${entry.launch.mint}`, {
        scroll: false,
      });
    },
    [activeTab, router, pathname]
  );

  // DEX-screener click → the NEW TradeView V2 (round 15). Same cache +
  // URL-param recipe as openToken, different param so browser back pops
  // straight to the screener.
  const openTokenV2 = useCallback(
    (entry: TerminalEntry) => {
      setEntryCache((prev) => ({ ...prev, [entry.launch.mint]: entry }));
      router.push(`${pathname}?tab=${activeTab}&v2=${entry.launch.mint}`, {
        scroll: false,
      });
    },
    [activeTab, router, pathname]
  );

  // Round 17: mint-only V2 open — the header's Watchlist dropdown rows only
  // carry mints. No cache write needed: the v2Entry resolver chain (fixture
  // pool → screener universe) already covers every starrable token.
  const openV2ByMint = useCallback(
    (mint: string) => {
      router.push(`${pathname}?tab=${activeTab}&v2=${mint}`, { scroll: false });
    },
    [activeTab, router, pathname]
  );

  // Round 28 (user): the V2 trade view is the DEFAULT token destination
  // EVERYWHERE — board rows included, not just the carousel/screener.
  // Mock/fixture entries open the IN-PAGE ?v2= view (the v2Entry resolver
  // + entry cache cover them; the mint-keyed route would 404); live DB
  // entries go to the real /trade-view-v2/[mint] route (main's path).
  // The classic in-page ?token= TokenTradingView remains reachable ONLY
  // via openTokenInPage (cold ?token= deep-links) — no surface routes
  // there by default anymore. FLAGGED: presale cards now land on V2 too
  // (matching main's cue-grid judgment); V2 shows the raise/bonding state
  // but has no contribute ticket — the presale contribute flow needs a
  // V2-side surface as follow-up.
  const openToken = useCallback(
    (entry: TerminalEntry) => {
      // The mock source serves fixture entries (no /trade-view-v2 page) only
      // to a viewer whose demo switch is on — useTerminalColumns' own
      // `!isLiveTerminal && demo` — so only then do clicks stay in-page.
      if (!isLiveTerminal && demo) return openTokenV2(entry);
      router.push(`/trade-view-v2/${encodeURIComponent(entry.launch.mint)}`);
    },
    [openTokenV2, router, demo]
  );

  // Back to the board — drops the ?token param.
  const closeToken = useCallback(() => {
    router.push(`${pathname}?tab=${activeTab}`, { scroll: false });
  }, [activeTab, router, pathname]);

  // ── Fast Buy ───────────────────────────────────────────────────
  // Real on-chain buy ONLY when the venue's env is configured AND the
  // entry is a real DB-backed launch (mock-dataset entries have no
  // market). Otherwise the demo stub says so via the house toast. The
  // venue is picked by phase, exactly as useTokenTrade picks it: a
  // graduated token lives on the AMM pool, everything else on the
  // bonding curve. That routing is not cosmetic — the curve program
  // requires `status == Active && !finalized`, so a graduated mint sent
  // to the curve quotes off frozen reserves and then always fails
  // on-chain with NotActive. The slippage guard reaches the chain as
  // min_tokens_out: the curve quote scaled by the ACTIVE trade preset's
  // tolerance (tradePresets store); the AMM derives its own min-out
  // from the same slippagePct.
  const sigma = useSigma();
  const dex = useSigmaDex();
  // Mints with a wallet buy already in flight. Fast Buy is fire-and-
  // forget and the board's zap pill has no pending/disabled state, so
  // without this latch a double-tap submits two real purchases. A ref,
  // not state: it gates submission only, and re-rendering the board on
  // every tap would churn the row list mid-click.
  const fastBuyInFlight = useRef<Set<string>>(new Set());
  const handleFastBuy = useCallback(
    (entry: TerminalEntry, usdAmount: number) => {
      const isMockEntry = getTerminalEntryByMint(entry.launch.mint) !== null;
      const isAmm = entry.launch.phase === "graduated";
      const venue = isAmm ? dex : sigma;
      // A REAL Robinhood launch is not a demo row. Without this, an 0x mint
      // with the Solana venue unconfigured fell into the stub branch below and
      // was called a "demo board"; with it configured, the user got a Solana
      // wallet connect and a "Buying…" toast before the chain guard refused.
      // Phase 1 trades Robinhood on the token page only — say so, up front.
      if (!isMockEntry && launchTradeChain(entry.launch.mint) === "evm") {
        flashItemToast(
          phoneLayoutNow()
            ? `Open $${entry.launch.ticker} to buy it.`
            : `Fast Buy $${entry.launch.ticker} — trading a Robinhood token here isn’t available yet. Open the token page to trade it.`
        );
        return;
      }
      if (!venue.configured || isMockEntry || !(usdAmount > 0)) {
        // Quick buy — stubbed for mock mints (no server buy path). Honest
        // on-screen feedback via the house bottom-center toast (the same
        // flashItemToast the board rows use for unwired ⋮ actions). On a phone
        // a sample's buy ends the way a real one does below, and a real coin
        // that cannot be bought says so.
        flashItemToast(
          !phoneLayoutNow()
            ? `Fast Buy $${entry.launch.ticker} — demo board, trading not live yet`
            : isMockEntry && usdAmount > 0
              ? `Buy confirmed — $${usdAmount} of $${entry.launch.ticker}`
              : `$${entry.launch.ticker} can't be bought right now. Nothing was charged.`
        );
        return;
      }
      // USD-first (founder 2026-08-23): the column amount is DOLLARS —
      // sizing the on-chain buy needs the LIVE rate. No rate ⇒ no trade.
      const rate = readSolUsdSync();
      if (rate == null) {
        flashItemToast("Live price unavailable — try again in a moment.");
        return;
      }
      const solAmount = usdAmount / rate;
      if (fastBuyInFlight.current.has(entry.launch.mint)) {
        flashItemToast(
          `Fast Buy $${entry.launch.ticker} — purchase already in progress`
        );
        return;
      }
      fastBuyInFlight.current.add(entry.launch.mint);
      void (async () => {
        // Same wallet gate as the DEX screener's quick-buy row (DexScreener
        // onBuy): not connected → open the connect flow, don't fire a
        // buy that is guaranteed to throw NoWalletError.
        if (!venue.ready) {
          // The click is consumed by the connect flow — no buy happens on
          // this tap. Previously that was SILENT: the user pressed Fast Buy,
          // approved a wallet connection, and nothing was purchased with no
          // explanation. Deliberately NOT auto-firing the buy after connect:
          // that would move real money on a tap the user made before the
          // wallet existed. Tell them, and let them confirm.
          await venue.connect();
          flashItemToast(
            `Wallet connected — tap Buy again to purchase $${entry.launch.ticker}`
          );
          return;
        }
        flashItemToast(`Buying $${usdAmount} of $${entry.launch.ticker}…`);
        // Chain gate, said out loud. This parse WAS the gate: an 0x address
        // threw here — after the "Buying $X of $TICKER…" toast had already
        // fired — and surfaced as "Fast Buy failed — Non-base58 character".
        const blocked = solanaTradeBlock(entry.launch.mint, entry.launch.ticker);
        if (blocked) {
          flashItemToast(blocked.message);
          return;
        }
        const mint = new PublicKey(entry.launch.mint);
        const slippagePct = getActivePreset().slippagePct;
        if (isAmm) {
          await dex.swap(
            mint,
            BigInt(Math.round(solAmount * LAMPORTS_PER_SOL)),
            true,
            { slippagePct }
          );
        } else {
          const quote = await sigma.quoteBuy(mint, solAmount);
          const minTokensOut = applySlippage(quote, slippagePct);
          await sigma.buy(mint, solAmount, { minTokensOut });
        }
        flashItemToast(
          `Buy confirmed — $${usdAmount} of $${entry.launch.ticker}`
        );
      })()
        .catch((err) => {
          console.error("[Sigma Terminal] Fast buy failed:", err);
          // Failure copy mirrors the V2 trade panel's error branching
          // (NoWalletError / TxError / Error) — surfaced as the house toast.
          flashItemToast(
            err instanceof NoWalletError
              ? "Fast Buy failed — wallet not ready. Reconnect and try again."
              : err instanceof TxError
                ? `Fast Buy failed — ${err.code}: ${err.message}`
                : err instanceof Error && err.message
                  ? `Fast Buy failed — ${err.message}`
                  : "Fast Buy failed — trade failed."
          );
        })
        .finally(() => {
          fastBuyInFlight.current.delete(entry.launch.mint);
        });
    },
    [sigma, dex]
  );

  // ── Universal Create menu deep-links ───────────────────────────
  // The always-visible "Create" button in the left nav routes here
  // with ?create=<kind>. We read it once, switch to the right tab +
  // open the matching create surface, then strip the param so a
  // refresh / browser-back doesn't re-trigger it:
  //   • coin       → inline FAIR_LAUNCH composer (board tab behind it)
  //   • presale    → inline PUMP_MAX composer (presale tab)
  //   • prediction → Sigma Predictions tab + suggest-market drawer
  //   • callout    → Sigma Terminal board (calls are made on a token
  //                  you pick there; there's no subject-less composer)
  const createParam = searchParams.get("create");
  const createChainParam = searchParams.get("chain");
  useEffect(() => {
    if (!createParam) return;
    // A phone has one create page, and every way in leads to it.
    if ((createParam === "coin" || (createParam === "presale" && !PRESALES_SURFACED)) && phoneLayoutNow()) {
      router.replace(createChainParam ? `/create?tab=coins&chain=${encodeURIComponent(createChainParam)}` : "/create");
      return;
    }
    setCreateChain(createChainParam === "robinhood" ? "robinhood" : "solana");
    let targetTab: LaunchpadTab = "dex";
    if (createParam === "coin") {
      targetTab = "dex"; // non-presale tab ⇒ FAIR_LAUNCH kind
      setCreateOpen(true);
    } else if (createParam === "presale" && PRESALES_SURFACED) {
      targetTab = "presale"; // presale tab ⇒ PUMP_MAX kind
      setCreateOpen(true);
    } else if (createParam === "presale") {
      // Pre-sales are hidden (beta item 19): the old deep link opens the
      // fair-launch composer instead of a surface that no longer shows.
      targetTab = "dex";
      setCreateOpen(true);
    } else if (createParam === "thesis" || createParam === "prediction") {
      targetTab = "thesis";
      setSuggestPrediction(true);
    } else if (createParam === "callout") {
      targetTab = "dex";
      setCalloutOpen(true);
    }
    setActiveTab(targetTab);
    router.replace(`/launchpad?tab=${targetTab}`, { scroll: false });
  }, [createParam, createChainParam, router]);

  /* ── Right rail (Q-card tabs only) + full-width board ──────────── */
  const { setRightRail, setWideMode } = useRightRailOverride();

  // Round 35 fix: resolve selections against the LIVE lists (props + the
  // round-19 sim inserts) — the SAME pool the cue grid renders. Against
  // the raw props, clicking a sim-inserted card resolved to null and the
  // dock semi-view never populated.
  const railSource = isPresaleTab ? livePresales : fairLaunches;
  const railKey = isPresaleTab ? "presale" : "creator";
  const selectedMint = isPresaleTab
    ? selectedByTab.presale
    : selectedByTab.creator;
  const selectedLaunch = useMemo(
    () => railSource.find((l) => l.mint === selectedMint) ?? null,
    [railSource, selectedMint]
  );
  // Round 35 (item 4): the r29 slide-out right rail is GONE from the
  // Creators/Pre-Sales/Predictions tabs — the DOCK COLUMN replaces it.
  // Every Terminal surface now runs wide with no override rail (create
  // mode still owns its own).
  useEffect(() => {
    if (createOpen) return;
    setWideMode(true);
    setRightRail(null);
    return () => {
      setRightRail(null);
      setWideMode(false);
    };
  }, [createOpen, setRightRail, setWideMode]);

  /* ── Round 35 (item 4): the DOCK on the cue tabs ─────────────────
     The three cue tabs mount the Docking Station column on /launchpad
     via the pageDock registration; clicking a cue card populates it
     with the SEMI-EXPANDED in-dock ticket (DockTokenSemiView here;
     the Predictions embed registers its own market variant). The full
     V2 view is now the semi-view's ⤢ Expand — two clicks, not one. */
  const {
    setPageDock,
    setDockOverride,
    setDockExtended: setDockExtendedUx,
    setPageDockExtended,
    setHiddenDockModules,
  } = useDockUx();
  // The dock column only mounts at >=1200px (DOCK_MIN_WIDTH_PX) — below that a cue-card click
  // must fall back to the V2 trade view instead of populating a column
  // that isn't there (useDockOrModal's principle: never do nothing).
  const wideDesktop = useWideDesktop();
  // Predictions' in-embed MarketViewV2 takeover (child state) — the OPEN
  // MARKET is reported up (round 36: not just a boolean) so the dock bows
  // out beside the full market page AND the Live Spaces drawer can scope
  // itself to that market's spaces.
  const [predictionsV2Market, setPredictionsV2Market] =
    useState<LivePredictionCardData | null>(null);
  const predictionsV2Open = predictionsV2Market != null;
  // Creators stays a dock tab after becoming the communities hub: /launchpad
  // is not a dock ROUTE (dock/constants.ts), so this registration is the
  // only thing that gives the hub the column its leaderboards panel,
  // no-chat tickets and + Create (Frat) flow open into — /communities had it
  // from its path.
  const isCueDockTab =
    activeTab === "creator" || activeTab === "presale" || isThesisTab;
  // Full-frame takeovers (?v2= / ?token= / liquidity / create) drop the
  // dock with the rest of the Terminal chrome.
  const fullTakeover = Boolean(
    v2Mint || tokenMint || liquidityOpen || createOpen
  );
  useEffect(() => {
    setPageDock(isCueDockTab && !fullTakeover && !predictionsV2Open);
    return () => setPageDock(false);
  }, [setPageDock, isCueDockTab, fullTakeover, predictionsV2Open]);
  // Founder 2026-08-24 (rule of thumb): the dock never mirrors the tab
  // the user is already on — the same content twice, side by side,
  // reads as a glitch. Predictions tab hides the Predictions module,
  // Pre-Sales hides Pre-Sales ("presales"). Render-time suppression only
  // (the saved stack is untouched); any other tab restores the module.
  //
  // CREATORS HIDES NOTHING (founder 2026-11-24: "No hidden modules, no
  // suppressed sections. Whatever Communities displayed before, it all
  // renders visibly in that tab."). It used to hide Creator Tokens
  // ("tokens") while it was a creator-token grid; since it became the
  // communities hub it is the /communities page, which hid no dock module.
  // (Later the same day the founder gave the dock on this tab to the hub's
  // leaderboards — "so they fill it completely" — so the hub's panel holds
  // the dock there and the module stack shows on the other tabs.)
  useEffect(() => {
    setHiddenDockModules(
      isThesisTab
        ? ["predictions"]
        : activeTab === "presale"
          ? ["presales"]
          : []
    );
    return () => setHiddenDockModules([]);
  }, [setHiddenDockModules, isThesisTab, activeTab]);

  // Round 35 (item 4): Spaces from the top-right Live Spaces drawer dock
  // the v2 live room (the id convention LiveSpaceCard uses — streamId
  // when real, a handle-derived id for mock rooms so the preview room
  // still opens).
  const { openRoom } = useLiveRoom();
  const openLiveRoomFromDrawer = useCallback(
    (room: { streamId: string | null; handle: string; displayName?: string | null; avatarUrl?: string | null; listeners?: number; title?: string | null; hostUserId?: string | null }) => {
      openRoom(room.streamId ?? `space-${room.handle}`, {
        surface: "dock",
        meta: {
          // Real rows carry the stream's own title and the host's account
          // id — without the id a creator opening their own space from this
          // drawer joined it as audience (no End, no Requests).
          title: room.title ?? `@${room.handle}'s space`,
          hostName: room.displayName ?? room.handle,
          hostUsername: room.handle,
          hostUserId: room.hostUserId ?? undefined,
          hostAvatarUrl: room.avatarUrl ?? null,
          listenerCount: room.listeners,
        },
      });
    },
    [openRoom]
  );

  // ── SUB-1200 SEMI TICKET, IN A MODAL ──
  // Founder 2026-08-24: the semi-expanded ticket is THE experience on
  // ALL desktop widths — no dock column below the dock gate used to mean the
  // cue-tab click fell through to the full in-page V2 trade view. It
  // now mounts the SAME DockTokenSemiView in TakeoverModalShell (the
  // useOpenTokenSemi fallback: shell clamps to 90dvh/560px, the ticket
  // sizes itself inside — the 13-inch behavior).
  const [semiModalLaunch, setSemiModalLaunch] =
    useState<FakeSigmaLaunch | null>(null);
  // DEX screener click → the SEMI-expanded ticket FIRST (founder 2026-10-23,
  // beta item 20: "DEX token click opens semi-expanded dock modal first, not
  // full expanded. Full modal is one more click."). The screener hands over
  // a TerminalEntry (its row's launch + bucket); the ticket's ⤢ Expand is
  // the one road to the full in-page V2 (openTokenV2), so browser back from
  // there still pops to the screener. The DEX tab has no dock column, so
  // the ticket rides TakeoverModalShell — the same semi the Q-tabs mount.
  const [dexSemiEntry, setDexSemiEntry] = useState<TerminalEntry | null>(null);
  const openDexSemi = useCallback((entry: TerminalEntry) => {
    setEntryCache((prev) => ({ ...prev, [entry.launch.mint]: entry }));
    setDexSemiEntry(entry);
  }, []);

  // The presale semi-view rides the Pre-Sales selection (empty until the
  // first card click; selecting another card swaps the content).
  //
  // ⚠️ THE CREATORS TAB IS NOT THIS EFFECT'S. Since it became the
  // communities hub (2026-11-23) it has no cue grid, and the hub ARBITRATES
  // THE DOCK OVERRIDE ITSELF — its leaderboards panel, no-chat tickets and
  // + Create flow (CommunitiesView's single dock effect). So on that tab
  // this effect writes nothing: it re-runs whenever openTokenV2 changes
  // identity (every tab switch) or the demo switch flips, and React runs a
  // parent's effects after its children's, so its `null` would land last
  // and silently wipe whatever the hub had docked.
  const hubOwnsDock = activeTab === "creator";
  const semiLaunch =
    activeTab === "presale" && !fullTakeover ? selectedLaunch : null;
  useEffect(() => {
    if (hubOwnsDock) return;
    if (!semiLaunch) {
      setDockOverride(null);
      return;
    }
    const entry = terminalEntryFromLaunch(semiLaunch, demo);
    setDockOverride(
      // The redesigned layout is full-bleed: escape the dock shell's px-3
      // the same way the seamless DockTakeoverFrame does. Pre-sales flipped
      // to the redesign 2026-08-24, so they escape too.
      <div className="h-full min-h-0 -mx-3">
        <DockTokenSemiView
          token={entryToTv2Token(entry)}
          presale={isPresaleTab}
        onExpand={() => openTokenV2(entry)}
        // ✕ clears the tab's SELECTION rather than the dock override
        // directly: the override is derived from `semiLaunch` by the effect
        // above, so clearing it here would be undone on the next render.
        // Deselecting is also what returns the dock to its module stack.
          onClose={() =>
            setSelectedByTab((prev) => ({ ...prev, [railKey]: null }))
          }
        />
      </div>
    );
    return () => setDockOverride(null);
  }, [semiLaunch, isPresaleTab, openTokenV2, setDockOverride, railKey, demo, hubOwnsDock]);

  /* ── Creators = the communities hub (founder 2026-11-23) ────────── */
  // The server sends the directory only with a ?tab=creator payload, so the
  // LAST one received is kept here: a return to the tab paints the hub at
  // once while the switch's own round trip brings the fresh copy, instead
  // of the skeleton every time.
  const [hub, setHub] = useState<CreatorsHub | null>(creatorsHub);
  useEffect(() => {
    if (creatorsHub) setHub(creatorsHub);
  }, [creatorsHub]);
  // Start the hub's chunk the moment the tab is chosen, in parallel with the
  // switch's round trip, instead of only once the directory has landed.
  useEffect(() => {
    if (activeTab === "creator") void loadCommunitiesView();
  }, [activeTab]);
  // THE HUB'S DOCK DEFAULT IS CLOSED (founder 2026-08-18, the /communities
  // rule; since 2026-11-24 the dock is where the hub's leaderboards live, so
  // a closed dock is the grid alone and opening it shows the boards).
  // Asserted HERE, the
  // instant the tab is chosen, rather than by the hub on mount: the hub
  // mounts only once the directory arrives, so the skeleton would lay out
  // beside an open 544px dock and the page would jump when it shut. A PAGE
  // opinion (DockUxContext): the orb outranks it, and leaving the tab hands
  // the dock back to the session value. Layout effect: settled before paint.
  useLayoutEffect(() => {
    if (activeTab !== "creator") return;
    setPageDockExtended(false);
    return () => setPageDockExtended(null);
  }, [activeTab, setPageDockExtended]);
  // The hub wrapper's CALLBACK ref (see "THE HUB'S PLACE ACROSS A TAKEOVER"
  // above handleTabChange), run every time the wrapper is (re)created.
  //
  // Its cleanup records the hub's place while the hub is still on the page
  // (React detaches a ref before it removes the node). The place is a CARD,
  // not a number: the first link still on screen and how far down the
  // screen it sat, plus the raw offset as a fallback. Everything above the
  // cards comes back a beat late: the hub's carousel remounts empty until
  // its live board answers, and the shell bar a token view hides returns a
  // render after the hub. So the same offset would put the viewer
  // somewhere else.
  //
  // An ARMED attach puts that card back where it was and keeps it there
  // only while the page settles: each frame it re-aligns the card if the
  // layout above has moved it, and it stops as soon as the card has sat
  // still for three frames, or after a second (wall clock, so a hidden
  // tab's stalled frames cannot stretch it). It also stops at once on the
  // viewer's own input, a Back/Forward, or ANY scroll it did not make: a
  // screen reader, find-in-page, or the browser's scroll anchoring (which
  // keeps the card in place itself). So it never fights a scroll.
  const trackHubScroll = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    if (restoreHubRef.current) {
      restoreHubRef.current = false;
      const place = hubPlaceRef.current;
      const INPUTS = [
        "wheel",
        "touchstart",
        "keydown",
        "pointerdown",
        "popstate",
      ] as const;
      let settling = true;
      // The offset as this restore last left it; any scroll that lands
      // anywhere else was not this restore's.
      let mine = window.scrollY;
      const stop = () => {
        settling = false;
      };
      const onScroll = () => {
        if (Math.abs(window.scrollY - mine) > 1) stop();
      };
      INPUTS.forEach((t) =>
        window.addEventListener(t, stop, { capture: true, passive: true })
      );
      window.addEventListener("scroll", onScroll, { passive: true });
      const finish = () => {
        INPUTS.forEach((t) =>
          window.removeEventListener(t, stop, { capture: true })
        );
        window.removeEventListener("scroll", onScroll);
      };
      const scrollTo = (top: number) => {
        window.scrollTo({ top, behavior: "instant" });
        mine = window.scrollY; // as clamped by the page's height
      };
      const start = performance.now();
      let still = 0;
      const step = () => {
        if (!settling || !el.isConnected) return finish();
        const late = performance.now() - start > 1000;
        const same = place.href
          ? el.querySelectorAll(`a[href="${CSS.escape(place.href)}"]`)
          : null;
        const card = same?.[place.nth] ?? same?.[0];
        if (card) {
          const off = card.getBoundingClientRect().top - place.top;
          if (Math.abs(off) > 1) {
            scrollTo(window.scrollY + off);
            still = 0;
          } else if (++still >= 3) {
            return finish();
          }
        } else if (late) {
          // The card never came back (a different list): the raw offset.
          scrollTo(place.y);
        }
        if (late) return finish();
        requestAnimationFrame(step);
      };
      step();
    }
    return () => {
      const place: HubPlace = { y: window.scrollY, href: null, nth: 0, top: 0 };
      for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        const r = a.getBoundingClientRect();
        if (r.height > 0 && r.bottom > 0) {
          const href = a.getAttribute("href");
          if (!href) continue;
          place.href = href;
          place.nth = Array.from(
            el.querySelectorAll(`a[href="${CSS.escape(href)}"]`)
          ).indexOf(a);
          place.top = r.top;
          break;
        }
      }
      hubPlaceRef.current = place;
    };
  }, []);
  // A TAKEOVER OPENED OVER THE HUB STARTS AT THE TOP, and arms the hub's
  // restore for its return. The hub scrolls the window, and every road into
  // the in-page V2 (⤢ Expand, the carousel, the ⭐ watchlist, a dock row)
  // pushes with scroll: false, as do Swap and the create flow, so the
  // takeover would otherwise open at the hub's depth: past V2's header,
  // chart and trade panel. A LAYOUT effect on the switch itself, never the
  // openers: the hub stays on screen through a push's round trip. By now
  // the wrapper's ref cleanup has recorded the hub's place, and the push
  // has already saved its offset in the hub's history entry, so neither
  // sees the 0. Only the hub → takeover switch resets; a load straight
  // into ?v2= keeps the browser's own restore.
  const hubTakeoverRef = useRef(fullTakeover);
  useLayoutEffect(() => {
    const opened = fullTakeover && !hubTakeoverRef.current;
    hubTakeoverRef.current = fullTakeover;
    if (opened && activeTab === "creator") {
      restoreHubRef.current = true;
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [fullTakeover, activeTab]);

  /* ── Q-card grid (Pre-Sale) ─────────────────────────────────────── */
  // livePresales = the props plus any round-19 sim inserts (identical to
  // the props whenever the sim seam is off). Creators no longer renders
  // this grid — nor its round-18 filter bar (Watchlist / New Pairs / Top
  // Gainers / Big Red / Golden Hour / Agent Tokens / Live) — since the tab
  // became the communities hub (2026-11-23).
  const qCards = isPresaleTab ? livePresales : fairLaunches;
  const q = searchQuery.trim().toLowerCase();
  const visibleQ = q
    ? qCards.filter(
        (l) =>
          l.ticker.toLowerCase().includes(q) ||
          l.name.toLowerCase().includes(q) ||
          l.mint.toLowerCase().includes(q)
      )
    : qCards;
  // The REAL ⭐ store — the top bar's watchlist below reads it.
  const creatorFavorites = useLocalFavorites();

  /* ── Round 24: PLATFORM TOP BAR ─────────────────────────────────
     The shell (AppShell / PreviewShell) owns the ONE SigmaTopBar; the
     Terminal REGISTERS its wiring here (single search, ⭐ resolver incl.
     this page's launches, Trending dropdown, gold Σ boost, the REAL
     Live Spaces stack, prefilled Go Live). Full-frame takeovers (?v2= /
     ?token= / create mode) register hidden — those views bring their
     own chrome. The old in-page TerminalKitTopBar mount is GONE. ── */
  const topBarSearchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        topBarSearchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [boostsOpen, setBoostsOpen] = useState(false);
  const watchLaunchByMint = useMemo(() => {
    const m = new Map<string, FakeSigmaLaunch>();
    for (const l of watchlistLaunchPool) m.set(l.mint, l);
    return m;
  }, [watchlistLaunchPool]);
  const watchlistTokens = useMemo<TopBarWatchlistToken[]>(
    () =>
      [...creatorFavorites.mints]
        .map((mint): TopBarWatchlistToken | null => {
          const e =
            fixtureEntryFor(mint) ?? dexEntryByMint.get(mint) ?? null;
          if (e) {
            return {
              mint: e.launch.mint,
              ticker: e.launch.ticker,
              name: e.launch.name,
              imageUrl: e.launch.imageUrl ?? null,
              emoji: e.launch.emoji,
              marketCapUsd: e.launch.marketCapUsd,
              change24h: e.launch.change24h,
            };
          }
          const l = watchLaunchByMint.get(mint);
          return l
            ? {
                mint: l.mint,
                ticker: l.ticker,
                name: l.name,
                imageUrl: l.imageUrl ?? null,
                emoji: l.emoji,
                marketCapUsd: l.marketCapUsd,
                change24h: l.change24h ?? 0,
              }
            : null;
        })
        .filter((t): t is TopBarWatchlistToken => t !== null),
    [creatorFavorites.mints, fixtureEntryFor, dexEntryByMint, watchLaunchByMint]
  );
  const removeFavorite = creatorFavorites.toggle;
  const topBarWatchlist = useMemo<TopBarWatchlist>(
    () => ({
      tokens: watchlistTokens,
      onOpenToken: openV2ByMint,
      onRemove: (mint: string) => void removeFavorite(mint),
    }),
    [watchlistTokens, openV2ByMint, removeFavorite]
  );
  // Live Spaces — the real stack (the old TerminalKitTopBar composition):
  // useLiveRooms + buildLiveSpaces anchored on the page's top launch.
  const anchorLaunch = fairLaunches[0] ?? presales[0] ?? null;
  const liveRooms = useLiveRooms(anchorLaunch?.mint, anchorLaunch?.creator);
  // Round 36 (item 4): the header drawer's DEFAULT listing is GLOBAL —
  // all live spaces. The per-token scoped listing applies ONLY inside an
  // expanded trading view: TradeViewV2 mounts its own scoped drawer, and the
  // predictions embed's MarketViewV2 scopes THIS drawer via
  // predictionsV2Market.
  //
  // REAL ROWS FIRST, the same composition as the app header's drawer
  // (TopBarContext). Global mode hides the real per-token list, and the
  // global list used to be the demo aggregation alone, so the Terminal's
  // drawer could not list a real space and was empty with demo content off.
  // Real rows come from the shared /api/streams/live feed (the route's own
  // fixture rows dropped: this drawer brings its own demo rooms, and only
  // with the viewer's demo switch on).
  //
  // Polled only at lg: this drawer hangs off the desktop header bar
  // (`hidden lg:block`), so on a phone nothing can show what it fetched,
  // and an unconditional subscription kept the 20s loop alive there by
  // itself. Off, the hook still returns the store's last snapshot.
  // (`demo` — the viewer's switch — is read once at the top of the layout.)
  const isLg = useLgViewport();
  const liveFeed = useLiveSpacesFeed({ enabled: isLg });
  const realRooms = useMemo(
    () =>
      (liveFeed.spaces ?? [])
        .filter((s) => !isDemoRoomId(s.id))
        .map(liveSpaceCardToRoom),
    [liveFeed.spaces]
  );
  const globalSpaceRooms = useMemo(
    () => [
      ...realRooms,
      ...buildGlobalDemoSpaces([...fairLaunches, ...livePresales], demo),
    ],
    [realRooms, fairLaunches, livePresales, demo]
  );
  const marketSpaces = useMemo(
    () =>
      predictionsV2Market
        ? buildLiveSpaces(
            {
              mint: `market-${predictionsV2Market.id}`,
              creator:
                predictionsV2Market.category?.toLowerCase() || "thesis",
              imageUrl: predictionsV2Market.imageUrl,
            },
            undefined,
            demo
          )
        : null,
    [predictionsV2Market, demo]
  );
  const liveSpaces = useMemo(
    () =>
      anchorLaunch ? buildLiveSpaces(anchorLaunch, liveRooms, demo) : null,
    [anchorLaunch, liveRooms, demo]
  );
  const [spacesOpen, setSpacesOpen] = useState(false);
  const liveSpacesBtnRef = useRef<HTMLButtonElement>(null);
  const startLiveSpace = useCallback(() => {
    if (!anchorLaunch) {
      router.push("/streams/new");
      return;
    }
    const params = new URLSearchParams({
      tagMint: anchorLaunch.mint,
      tagHandle: anchorLaunch.creator,
      tagTicker: anchorLaunch.ticker,
    });
    router.push(`/streams/new?${params.toString()}`);
  }, [anchorLaunch, router]);
  const trendingSlotNode = useMemo(
    () => (
      <TopRailCategoryDropdown
        value={topRailCategory}
        onChange={(c) => {
          // Predictions isn't a token-carousel signal — jump to the tab.
          if (c === "thesis") {
            handleTabChange("thesis");
            return;
          }
          setTopRailCategory(c);
        }}
      />
    ),
    [topRailCategory, handleTabChange]
  );
  const hideShellBar = Boolean(createOpen || v2Mint || tokenMint);
  // Live Perps on screen: the top bar searches the perps markets (every
  // venue's coins, stocks and other markets), not the Terminal's tokens. The
  // text is the market list's own (perpsSidebar.ts), so the two fields are
  // one search, and Enter opens the best match.
  const perpsQuery = useSyncExternalStore(
    subscribePerpsSidebar,
    () => getPerpsSidebar().query,
    () => getPerpsSidebarServer().query
  );
  // Not while the Pools view covers the tab: that view keeps its own search.
  const perpsSearch =
    SIGMA_PERPS && activeTab === "perps" && !liquidityOpen && (perpsMobileDoor || !perpsDeviceBlocked);
  const topBarSlots = useMemo<TopBarSlots>(
    () =>
      hideShellBar
        ? { hidden: true }
        : {
            search: perpsSearch ? perpsQuery : liquidityOpen ? poolQuery : searchQuery,
            onSearchChange: perpsSearch ? setPerpsQuery : liquidityOpen ? setPoolQuery : setSearchQuery,
            // The Pools view rebinds the field to the pool filter, so its
            // copy says so (e2e 39); elsewhere the bar's global default.
            searchPlaceholder: perpsSearch
              ? "Search coins, stocks and markets..."
              : liquidityOpen
                ? "Search pools by token..."
                : undefined,
            ...(perpsSearch ? { onSearchSubmit: () => submitPerpsQuery() } : {}),
            searchInputRef: topBarSearchRef,
            watchlist: topBarWatchlist,
            trendingSlot: trendingSlotNode,
            onBoost: () => setBoostsOpen(true),
            ...(liveSpaces
              ? {
                  // Round 36: the badge counts what the drawer will list —
                  // the GLOBAL total by default, the scoped market's
                  // spaces while MarketViewV2 is open.
                  liveSpacesCount: marketSpaces
                    ? marketSpaces.totalListeners
                    : globalSpaceRooms.reduce((s, r) => s + r.listeners, 0),
                  onLiveSpaces: () => setSpacesOpen((v) => !v),
                  liveSpacesButtonRef: liveSpacesBtnRef,
                }
              : {}),
            onGoLive: startLiveSpace,
          },
    [
      hideShellBar,
      perpsSearch,
      perpsQuery,
      liquidityOpen,
      poolQuery,
      searchQuery,
      setPoolQuery,
      setSearchQuery,
      topBarWatchlist,
      trendingSlotNode,
      liveSpaces,
      marketSpaces,
      globalSpaceRooms,
      startLiveSpace,
    ]
  );
  useTopBarSlots(topBarSlots);

  // On its way to the phone's own page.
  if (phonesOwn) return <PhoneWait />;

  /* ── Create mode ───────────────────────────────────────────────── */
  if (createOpen) {
    return (
      <Suspense fallback={null}>
        <LaunchCreateInline
          kind={isPresaleTab ? "PUMP_MAX" : "FAIR_LAUNCH"}
          initialChain={createChain}
          onClose={() => setCreateOpen(false)}
          onSubmit={(payload) => {
            // eslint-disable-next-line no-console
            console.info("[Sigma Terminal] Coin created:", payload);
          }}
        />
      </Suspense>
    );
  }

  /* ── TradeView V2 (round 15) — ?v2=<mint> full-page early return ── */
  // The NEW expanded trade view (origin/main's tradeViewV2 set, verbatim
  // except its wired back square). It brings its own SigmaTopBar chrome
  // (the two-tone palette now comes from the SHELL mount — round 27), so
  // it replaces the whole Terminal frame like the classic token view
  // does; browser back (or its back square) pops the
  // param and lands back on the DEX screener. Unresolvable mints go
  // through the shared cold deep-link gate below (loading / not-found /
  // error) — the $Bread fixture is reserved for the /trade-view-v2
  // design route and never impersonates a linked token here.
  const linkedMint = v2Mint ?? tokenMint;
  const linkedEntry = v2Mint ? v2Entry : activeTokenEntry;
  // On a phone it is the page the token's row in any list opens. A pre-sale has
  // no such page (useOpenTokenSemi).
  if (linkedMint && phoneLayout && linkedEntry?.launch.phase !== "presale") {
    return (
      <TokenLink
        key={linkedMint}
        mint={linkedMint}
        launch={linkedEntry && linkedEntry.isSigma !== false ? linkedEntry.launch : null}
        asking={deepLinkStatus === "loading"}
      />
    );
  }
  // Which of the two it is, the server cannot measure: a phone waits for its own.
  const desktopLink = (page: React.ReactNode) => (
    <>
      {phoneLayout === null && <PhoneWait />}
      <div className={cn("contents", phoneLayout === null && "max-lg:hidden")}>{page}</div>
    </>
  );
  if (v2Mint) {
    if (!v2Entry) {
      // Same states + grammar as the ?token= gate below.
      return desktopLink(
        <div className="flex flex-col items-center justify-center gap-3 py-32 px-6 text-center">
          {deepLinkStatus === "notFound" || deepLinkStatus === "error" ? (
            <>
              <div className="text-white text-base font-extrabold">
                {deepLinkStatus === "notFound"
                  ? "Token not found"
                  : "Couldn't load this token"}
              </div>
              <div className="text-ink-400 text-sm max-w-sm min-w-0 [overflow-wrap:anywhere]">
                {deepLinkStatus === "notFound"
                  ? `No Sigma launch exists for ${v2Mint}. It may have been removed.`
                  : "Something went wrong fetching the launch — try again shortly."}
              </div>
              <button
                type="button"
                onClick={closeToken}
                className="mt-2 h-10 px-5 rounded-xl bg-ink-800 border border-ink-600 text-white text-sm font-bold hover:bg-ink-700 transition"
              >
                Back to the board
              </button>
            </>
          ) : (
            <>
              <Loader2 size={22} className="animate-spin text-ink-400" />
              <div className="text-ink-400 text-sm">Loading token…</div>
            </>
          )}
        </div>
      );
    }
    return desktopLink(
      <Suspense fallback={null}>
        <TradeViewV2Preview token={entryToTv2Token(v2Entry)} />
      </Suspense>
    );
  }

  /* ── Cold deep-link states (?token set, entry not resolved yet) ── */
  // Rendered while the by-mint fetch is in flight, or when the mint
  // genuinely doesn't exist. Without this gate a real-launch deep link
  // silently fell through to the board.
  if (tokenMint && !activeTokenEntry) {
    return desktopLink(
      <div className="flex flex-col items-center justify-center gap-3 py-32 px-6 text-center">
        {deepLinkStatus === "notFound" || deepLinkStatus === "error" ? (
          <>
            <div className="text-white text-base font-extrabold">
              {deepLinkStatus === "notFound"
                ? "Token not found"
                : "Couldn't load this token"}
            </div>
            <div className="text-ink-400 text-sm max-w-sm min-w-0 [overflow-wrap:anywhere]">
              {deepLinkStatus === "notFound"
                ? `No Sigma launch exists for ${tokenMint}. It may have been removed.`
                : "Something went wrong fetching the launch — try again shortly."}
            </div>
            <button
              type="button"
              onClick={closeToken}
              className="mt-2 h-10 px-5 rounded-xl bg-ink-800 border border-ink-600 text-white text-sm font-bold hover:bg-ink-700 transition"
            >
              Back to the board
            </button>
          </>
        ) : (
          <>
            <Loader2 size={22} className="animate-spin text-ink-400" />
            <div className="text-ink-400 text-sm">Loading token…</div>
          </>
        )}
      </div>
    );
  }

  /* ── Full-page token trading view ──────────────────────────────── */
  // Replaces the board while keeping the app shell's left nav. Only the
  // ?token param drives this, so browser back / the left nav return to
  // the board automatically.
  if (activeTokenEntry) {
    return desktopLink(
      <Suspense fallback={null}>
        <TokenTradingView
          entry={activeTokenEntry}
          onBack={closeToken}
          onAddLiquidity={(mint) => {
            // The token view is a full-page early return, so we NAVIGATE rather
            // than just toggle state: dropping ?token closes the token view, and
            // ?liquidityPool=<mint> triggers the existing deep-link effect, which
            // opens the swap-side liquidity area + auto-opens the Add Liquidity
            // modal for this token's pool (LiquiditySection matches by mint).
            router.push(`/launchpad?tab=${activeTab}&liquidityPool=${mint}`, {
              scroll: false,
            });
          }}
        />
      </Suspense>
    );
  }


  // Pool controls (layout toggle · Filter · priority fee), rendered inside the
  // centered top-nav group in Swap mode. Built here (state lives here) and
  // handed to TerminalHeader as a node. The cluster's search field was removed
  // in round 10 — the SigmaTopBar's single input binds poolQuery in Swap mode.
  const liquidityControls = (
    <>
      {/* List / Grid layout toggle — pool-list tabs only. */}
      {liquidityTab === "all" && (
        <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-800 p-0.5">
          <button
            type="button"
            onClick={() => setPoolLayout("list")}
            aria-pressed={poolLayout === "list"}
            aria-label="List view"
            title="List view"
            className={cn(
              "inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors",
              poolLayout === "list"
                ? "bg-[#22c55e]/20 text-[#86efac]"
                : "text-ink-400 hover:text-white"
            )}
          >
            <List size={15} />
          </button>
          <button
            type="button"
            onClick={() => setPoolLayout("grid")}
            aria-pressed={poolLayout === "grid"}
            aria-label="Grid view"
            title="Grid view"
            className={cn(
              "inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors",
              poolLayout === "grid"
                ? "bg-[#22c55e]/20 text-[#86efac]"
                : "text-ink-400 hover:text-white"
            )}
          >
            <LayoutGrid size={15} />
          </button>
        </div>
      )}
      <FilterMenu
        chip={poolChip}
        onChip={(k) => setPoolChip((cur) => (cur === k ? null : k))}
        timeRange={poolTimeRange}
        onTimeRange={setPoolTimeRange}
        sortKey={poolSortKey}
        sortDir={poolSortDir}
        onSort={(k) => {
          if (k === poolSortKey)
            setPoolSortDir((d) => (d === "desc" ? "asc" : "desc"));
          else {
            setPoolSortKey(k);
            setPoolSortDir("desc");
          }
        }}
        // No pool list to filter on the pure Swap tab — show it greyed out.
        disabled={liquidityTab === "swap"}
      />
      {/* Transaction Priority Fee — same square style as the Filter button. */}
      <button
        type="button"
        onClick={() => setPriorityFeeOpen(true)}
        aria-label="Transaction priority fee"
        title="Transaction priority fee"
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition-colors hover:border-[#4ade80]/45 hover:text-white"
      >
        <Gauge size={16} />
      </button>
      {/* Round 10: the cluster's search field is GONE — in Swap mode the
          SigmaTopBar's single search input binds poolQuery instead (see
          the header props below). */}
    </>
  );

  const header = (
    // Round 24: the search / trending / Σ / ⭐ / Live-Spaces wiring rides
    // the SHELL bar via useTopBarSlots (registered above) — this header
    // is the centered nav row only.
    <TerminalHeader
      activeTab={activeTab}
      onTabChange={handleTabChange}
      isThesisTab={isThesisTab}
      onOpenSwap={() => openLiquidity("swap")}
      liquidityMode={liquidityOpen}
      liquidityTab={liquidityTab}
      onLiquidityTabChange={setLiquidityTab}
      onExitLiquidity={() => setLiquidityOpen(false)}
      liquidityControls={liquidityControls}
    />
  );

  return (
    <>
      {/* Create Callout composer — opened via ?create=callout. Portal, so its
          placement here doesn't affect layout. */}
      <CreateCalloutComposer
        open={calloutOpen}
        onClose={() => setCalloutOpen(false)}
        subjects={calloutSubjects}
      />
      <PriorityFeeModal
        open={priorityFeeOpen}
        onClose={() => setPriorityFeeOpen(false)}
      />
      {/* Round 24: the gold-Σ purchase modal + the REAL LiveSpacesDrawer now
          hang off the SHELL bar's slots (registered above) — mounted here so
          they live inside the Terminal tree, anchored to the shell bar's
          buttons via the slot refs. */}
      <PurchaseDexBoostsModal
        open={boostsOpen}
        onClose={() => setBoostsOpen(false)}
      />
      {anchorLaunch && liveSpaces && (
        <LiveSpacesDrawer
          open={spacesOpen}
          onClose={() => setSpacesOpen(false)}
          // Round 36 (item 4): GLOBAL by default — all live spaces w/ the
          // new search bar. Scoped ONLY while an expanded trading view is
          // up: the predictions embed's MarketViewV2 scopes this drawer
          // to that market's spaces (the ?v2= token view brings its own
          // scoped drawer inside TradeViewV2's chrome).
          ticker={
            predictionsV2Market
              ? predictionsV2Market.displayNumber ?? "MARKET"
              : anchorLaunch.ticker
          }
          spaces={marketSpaces ?? liveSpaces}
          globalRooms={predictionsV2Market ? undefined : globalSpaceRooms}
          anchorRef={liveSpacesBtnRef}
          // Round 35 (item 4): a Space click POPULATES THE FULL DOCK with
          // that room — the v2 live room's existing docked-takeover
          // semantics (LiveRoomHost overlays the dock column; the module
          // stack hides behind it; the controller falls back to the
          // modal surface when no dock column is visible, e.g. board
          // tabs or sub-1200px). Was: router.push to the legacy
          // /streams/<id> page.
          onJoin={(room) => {
            setSpacesOpen(false);
            openLiveRoomFromDrawer(room);
          }}
          onCreate={() => {
            setSpacesOpen(false);
            startLiveSpace();
          }}
        />
      )}
      {liquidityOpen ? (
        // Liquidity = Swap mode. It now shares the SAME Sigma Terminal top nav
        // (the header just turns blue and swaps its tabs for the liquidity
        // sub-tabs), then renders the section CHROMELESS below it — no second
        // header / tab bar. The left nav (AppShell) stays put; the DEX tab
        // returns to the board.
        // MOBILE (applies to all four of these shells + the matching skeleton
        // in launchpad/loading.tsx): the BASE height is dvh, not vh. These are
        // full-height shells whose last child is the only scroller, and on
        // mobile 100vh is the LARGE viewport — the bottom of that scroller sat
        // permanently under the browser chrome. The lg: values stay vh.
        <div className="flex h-[calc(100dvh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
          {header}
          {/* Round 12: the alternating carousel is UNIVERSAL — it mounts
              below the nav on every tab, Swap included (above the swap
              panel/chart content). Round 31 (user): that includes the All
              Pools + My Positions liquidity sub-tabs again — r29's "hide
              it there" read the instruction wrong (the "larger bubbles"
              it asked to remove were the TVL/Volume pills, not this rail),
              so the universal rule is restored. */}
          {/* Round 17: rail-card clicks land on TradeView V2 (the ?v2=
              flow the DEX screener uses) — was the classic ?token= view. */}
          <TerminalRailAlternator
            onOpen={openTokenV2}
            category={topRailCategory}
            presaleEntries={presaleEntries}
          />
          <div className="min-h-0 flex-1">
            <LiquiditySection
              chromeless
              tab={liquidityTab}
              onTabChange={setLiquidityTab}
              onClose={() => setLiquidityOpen(false)}
              controls={{
                query: poolQuery,
                chip: poolChip,
                timeRange: poolTimeRange,
                sortKey: poolSortKey,
                sortDir: poolSortDir,
              }}
              addPoolId={pendingAddPoolId}
              onAddPoolConsumed={() => setPendingAddPoolId(null)}
              layout={poolLayout}
            />
          </div>
        </div>
      ) : onBoardTab ? (
        // Board tabs flow at natural height and the PAGE scrolls (user
        // review 2026-07-17): columns grow to their full content instead
        // of clipping behind an internal scroll. The Terminal header stays
        // sticky at the top; the rails scroll away with the page; pb-16
        // keeps the last row clear of the fixed bottom utility bar.
        <div className="flex flex-col pb-16">
          {header}
          {/* ONE alternating rail slot (round-6 review): Trending and Dex
              Boost take turns on the same line — each runs one full marquee
              rotation, then the slot crossfades to the other. The dropdown
              still re-themes/re-ranks the Trending turns. */}
          {/* Round 17: rail-card clicks land on TradeView V2 (the ?v2=
              flow the DEX screener uses) — was the classic ?token= view. */}
          <TerminalRailAlternator
            onOpen={openTokenV2}
            category={topRailCategory}
            presaleEntries={presaleEntries}
          />
          {activeTab === "dex" ? (
            // Redesigned DEX tab: second nav bar + full-width screener table.
            // The top search bar is context-aware: on the DEX tab its query
            // filters this table (threaded via searchQuery).
            //
            // The screener is fabricated (fake TRUMP/WIF/BONK-style rows with a
            // no-op Instant Buy). Outside demo mode — the real beta — show an
            // honest placeholder until the screener is wired to live on-chain
            // data rather than impersonating tokens that aren't on the platform.
            // Round 29 (user, investor demos): the fabricated screener ALSO
            // renders for logged-in browsing on a dev build running the mock
            // terminal data source. Prod posture unchanged (DEMO_MODE only).
            DEMO_MODE ||
            forceDexScreener ||
            (process.env.NODE_ENV === "development" && !isLiveTerminal) ? (
              <DexScreener
                searchQuery={searchQuery}
                // Beta item 20: a row click opens the SEMI ticket first; the
                // full V2 (?v2= flow) is its ⤢ Expand, one more click.
                onOpen={openDexSemi}
                onOpenLiquidity={() => openLiquidity("all")}
                onAddLiquidity={(mint) => {
                  // Same deep-link the token-view Add Liquidity uses: opens the
                  // liquidity view + auto-pops the Add modal for this token's pool.
                  router.push(`/launchpad?tab=${activeTab}&liquidityPool=${mint}`, {
                    scroll: false,
                  });
                }}
              />
            ) : (
              <div className="min-h-0 flex-1 flex items-center justify-center p-10 text-center">
                <div className="max-w-sm">
                  <EmptyMark className="mb-6 lg:hidden" />
                  <div className="text-sm font-semibold text-ink-200 mb-1">
                    <PhoneWords desk="DEX screener coming online" phone="No tokens to show" />
                  </div>
                  <div className="text-xs text-ink-400 max-lg:hidden">
                    The live screener populates once on-chain trading is running
                    on DevNet. Browse launches on the other Terminal tabs
                    meanwhile.
                  </div>
                </div>
              </div>
            )
          ) : (
            <div className="pt-2">
              <TerminalBoard
                tab={activeTab as TerminalTab}
                searchQuery={searchQuery}
                onOpen={openToken}
                onFastBuy={handleFastBuy}
                columnsOverride={boardColumnsOverride}
              />
            </div>
          )}
        </div>
      ) : isThesisTab ? (
        <>
        {/* Under `lg` the phone's own list stands in the whole pane's place, and
            the desktop's pane is not mounted: it would open a shared link's
            market in its own ticket too. */}
        {phoneLayout !== false ? (
          <div className="lg:hidden">
            {phoneLayout ? (
              <>
                <PhoneGround />
                <PhoneThesis linked />
              </>
            ) : null}
          </div>
        ) : null}
        {phoneLayout !== true ? (
        // Sigma Predictions — the FULL standalone prediction experience,
        // restored verbatim by mounting the exact same
        // <PredictionMarketsPageLayout /> the /prediction-markets route
        // uses. That brings back every feature: the six category views,
        // the interactive world map (zoom + pan + country highlighting)
        // on Geopolitics, the grid/banner layout toggle, search, the
        // pinned right rail, the expanded-market modal and the
        // suggest-market drawer. The Terminal header above it keeps the
        // tab row (to switch sections) + the rocket Create button; it's
        // non-sticky here so it doesn't fight the child's own sticky
        // chrome.
        // Fixed-height flex column so the top section never parallax-
        // scrolls: the Terminal header + Top Communities carousel stay
        // pinned while ONLY the embedded prediction experience scrolls
        // internally. The child's own sticky category chrome sticks to
        // the top of that inner scroll area (right under the carousel),
        // not the viewport, so the two never fight. `-mx-4 px-4` lets
        // the child's `-mx-4` sticky bar bleed edge-to-edge inside the
        // scroll container without triggering a horizontal scrollbar.
        <div className="flex h-[calc(100dvh-5.5rem)] flex-col max-lg:hidden lg:h-[calc(100vh-2.5rem)]">
          {header}
          {/* Round 12: the UNIVERSAL alternating carousel replaces the old
              standalone Dex Boost rail — every tab gets the identical
              Trending⇄Boost cycle (the header is non-sticky on this tab;
              the alternator still sits right below it). */}
          {/* Round 17: rail-card clicks land on TradeView V2 (the ?v2=
              flow the DEX screener uses) — was the classic ?token= view. */}
          <TerminalRailAlternator
            onOpen={openTokenV2}
            category={topRailCategory}
            presaleEntries={presaleEntries}
          />
          <div className="min-h-0 flex-1 -mx-4 px-4 overflow-y-auto">
            <Suspense fallback={null}>
              <PredictionMarketsPageLayout
                markets={liveMarkets}
                thesis
                autoSuggest={suggestPrediction}
                onSuggestConsumed={() => setSuggestPrediction(false)}
                wide
                // Deep-link IN: the /prediction-markets redirect forwards
                // ?market=<id> here — the embed opens that market's dock
                // semi (or in-page V2 below the dock breakpoint) once.
                autoOpenMarketId={phoneLayout === false ? searchParams.get("market") : null}
                // Round 35/36: the embed reports the OPEN MarketViewV2
                // market so the dock bows out beside it and the Live
                // Spaces drawer scopes to it.
                onV2MarketChange={setPredictionsV2Market}
              />
            </Suspense>
          </div>
        </div>
        ) : null}
        </>
      ) : activeTab === "perps" ? (
        // Perps (round 16) — perpetual futures. Universal chrome (header +
        // alternating carousel) over a clean placeholder in the DEX tab's
        // empty-state idiom. Content direction TBD by the user.
        // From `lg` the pane is exactly the window under the shell's chrome
        // (PerpsFitPane measures the top bar, <main>'s padding and the fixed
        // status bar), so the page never scrolls on Perps. Under it, the
        // phone's own Perps stands in the whole pane's place.
        <>
        {phonePerps ? (
          <div className="lg:hidden">
            {phoneLayout ? (
              <>
                <PhoneGround />
                <PhonePerps linked />
              </>
            ) : null}
          </div>
        ) : null}
        <div className={phonePerps ? "contents max-lg:hidden" : "contents"}>
        <PerpsFitPane>
          {header}
          {/* No trending carousel on live Perps (founder, 2026-11-22): the
              tab is market list, chart, order book and ticket, nothing else.
              The placeholder (flag off) keeps it. Rail-card clicks land on
              TradeView V2 (the ?v2= flow the DEX screener uses). */}
          {!SIGMA_PERPS && (
            <TerminalRailAlternator
              onOpen={openTokenV2}
              category={topRailCategory}
              presaleEntries={presaleEntries}
            />
          )}
          {SIGMA_PERPS ? (
            // Flagged (NEXT_PUBLIC_SIGMA_PERPS): live read-only Hyperliquid
            // TESTNET markets. Flag off → the placeholder below, unchanged.
            perpsMobileDoor ? (
              <PerpsTab leftColumnInShell />
            ) : (
              <>
                {/* Tablets: one static line, no PerpsTab. The classes show it
                    before hydration; plain strings, no twMerge, so neither
                    display utility is dropped. */}
                <div className="hidden min-h-0 flex-1 items-center justify-center p-10 text-center max-lg:flex [@media(pointer:coarse)]:flex">
                  <div className="text-sm font-semibold text-ink-200">Perps is on desktop only for now.</div>
                </div>
                {!perpsDeviceBlocked && (
                  <div className="contents max-lg:hidden [@media(pointer:coarse)]:hidden">
                    <PerpsTab leftColumnInShell />
                  </div>
                )}
              </>
            )
          ) : (
            <div className="min-h-0 flex-1 flex items-center justify-center p-10 text-center">
              <div className="max-w-sm">
                <div className="text-sm font-semibold text-ink-200 mb-1">
                  Perps — perpetual futures coming soon
                </div>
                <div className="text-xs text-ink-400">
                  Long and short your favorite Sigma tokens with leverage.
                  Browse launches on the other Terminal tabs meanwhile.
                </div>
              </div>
            </div>
          )}
        </PerpsFitPane>
        </div>
        </>
      ) : activeTab === "creator" ? (
        // CREATORS = THE COMMUNITIES HUB (founder 2026-11-23): every token
        // launch auto-creates a community, so Creators and Communities were
        // one surface twice. The tab keeps its label and `creator` key and
        // renders the FULL CommunitiesView /communities used to — listings,
        // discovery, its Trending ⇄ Dex Boost carousel, Frats, Pre-launch,
        // and the engagement and Top Communities leaderboards, which live in
        // the Docking Station since 2026-11-24 (two toggled views; the main
        // area is the grid alone) — in its Terminal-embed
        // mode: the hub's sub-tab rides ?section= so it never writes over
        // this page's ?tab=, the top bar's search drives the hub's search,
        // and ⤢ Expand and carousel clicks open the in-page V2 on this tab.
        //
        // NOTHING HIDDEN, NOTHING SQUEEZED (founder 2026-11-24: "Whatever
        // Communities displayed before, it all renders visibly in that
        // tab."). So this tab mounts no Terminal carousel — the hub's own
        // sits in its /communities slot under the section row — and it takes
        // the BOARD tabs' frame, not Thesis' fixed one: the page scrolls at
        // natural height as /communities did, the Terminal header stays
        // sticky, and pb-16 clears the fixed bottom bar. The fixed frame
        // (PR 103) pinned a 168px carousel over a pane shorter than one
        // card on a phone, ran 60px past the window at lg, and its
        // overflow pane cut off every popover hanging left of a card (the
        // Pre-launch peek; the engagement ⓘ, a dock view since).
        <div className="flex flex-col pb-16">
          {header}
          <div ref={trackHubScroll}>
            {hub?.ok ? (
              <Suspense fallback={<CommunitiesSkeleton />}>
                <CommunitiesView
                  inTerminal
                  communities={hub.communities}
                  grindProjects={hub.grindProjects}
                  search={searchQuery}
                  onSearchChange={setSearchQuery}
                  onOpenTokenV2={openV2ByMint}
                  onOpenRailEntry={openTokenV2}
                  // The cached hub paints before this click's router.replace
                  // lands; its URL mirror waits for the router to say so.
                  urlReady={urlTabParam === "creator"}
                />
              </Suspense>
            ) : hub ? (
              // The directory read failed. /communities fell to the app's
              // error page there; here the rest of the Terminal keeps
              // working and only this tab says so.
              <div className="py-16 text-center text-sm text-ink-400">
                Communities couldn&apos;t load. Refresh to try again.
              </div>
            ) : (
              <CommunitiesSkeleton />
            )}
          </div>
        </div>
      ) : (
        // Fixed-height flex column so the Terminal header + Top
        // Communities carousel stay pinned while ONLY the Q-card grid
        // scrolls beneath them — matching the board tabs' behaviour.
        <div className="flex h-[calc(100dvh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
          {header}
          {/* Round 12: the UNIVERSAL alternating carousel replaces the old
              standalone Dex Boost rail on Pre-Sales — the same
              Trending⇄Boost cycle as every other tab. */}
          {/* Round 17: rail-card clicks land on TradeView V2 (the ?v2=
              flow the DEX screener uses) — was the classic ?token= view. */}
          <TerminalRailAlternator
            onOpen={openTokenV2}
            category={topRailCategory}
            presaleEntries={presaleEntries}
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {visibleQ.length === 0 ? (
              <div className="py-16 text-center text-sm text-ink-400">
                <EmptyMark className="mb-6 lg:hidden" />
                {searchQuery
                  ? `No ${isPresaleTab ? "presales" : "launches"} match "${searchQuery}".`
                  : isPresaleTab
                    ? "No active presales. Be the first to start one."
                    : "No launches yet. Be the first to launch one."}
              </div>
            ) : (
              // The LOCKED cue-card grid (V15 grammar) — replaces the old
              // dense CreatorTokenCard map. Right-rail selection stays in
              // sync for the rail's own preview. Round 28 (user): EVERY
              // cue card — creators AND presales — lands on the V2 trade
              // view via openToken (in-page ?v2= on mock, the real
              // /trade-view-v2/[mint] route on live — main's own cue-grid
              // judgment). See the openToken comment for the flagged
              // presale-contribute follow-up.
              <TerminalQCardGrid
                launches={visibleQ}
                isPresale={isPresaleTab}
                selectedMint={selectedMint}
                // Round 35 (item 4): a card click no longer navigates to
                // the full V2 — it selects the card AND extends/populates
                // the DOCK with the semi-expanded ticket (the override
                // effect above renders it from this selection). The full
                // view is the semi-view's ⤢ Expand.
                onOpenLaunch={(l) => {
                  // Founder 2026-08-24: the semi ticket on EVERY desktop
                  // width. No dock column below 1200px → the SAME ticket
                  // mounts in the TakeoverModalShell instead (never the
                  // full V2 — that stays the ticket's own ⤢ Expand).
                  // matchMedia read synchronously: useWideDesktop() seeds
                  // false and settles post-mount, so the hook value would
                  // misroute a first-paint click on a wide screen.
                  const dockable =
                    typeof window !== "undefined" &&
                    window.matchMedia(`(min-width: ${DOCK_MIN_WIDTH_PX}px)`).matches;
                  if (!dockable) {
                    setSemiModalLaunch(l);
                    return;
                  }
                  setSemiModalLaunch(null);
                  setSelectedByTab((prev) => ({ ...prev, [railKey]: l.mint }));
                  setDockExtendedUx(true);
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Sub-1200 semi ticket — the SAME DockTokenSemiView the dock
          override mounts, in the token flow's TakeoverModalShell
          (founder 2026-08-24: the semi is the experience on all desktop
          widths). ⤢ Expand remains the one road to the full V2. */}
      {semiModalLaunch &&
        (() => {
          const entry = terminalEntryFromLaunch(semiModalLaunch, demo);
          const modalPresale =
            isPresaleTab || semiModalLaunch.phase === "presale";
          return (
            <TakeoverModalShell
              icon={<Coins size={14} />}
              title={modalPresale ? "Pre-sale" : "Creator token"}
              ariaLabel={
                modalPresale ? "Pre-sale ticket" : "Creator token ticket"
              }
              onClose={() => setSemiModalLaunch(null)}
            >
              <DockTokenSemiView
                token={entryToTv2Token(entry)}
                presale={modalPresale}
                onClose={() => setSemiModalLaunch(null)}
                onExpand={() => {
                  setSemiModalLaunch(null);
                  openTokenV2(entry);
                }}
              />
            </TakeoverModalShell>
          );
        })()}

      {/* DEX screener semi ticket (beta item 20) — the SAME DockTokenSemiView,
          aggregated for an external pair (a chain-scoped "chain:address"
          mint), Sigma for a launch row. ⤢ Expand → the full in-page V2. */}
      {dexSemiEntry && (
        <TakeoverModalShell
          icon={<Coins size={14} />}
          title="Token"
          ariaLabel="Token ticket"
          onClose={() => setDexSemiEntry(null)}
        >
          <DockTokenSemiView
            token={entryToTv2Token(dexSemiEntry)}
            presale={dexSemiEntry.launch.phase === "presale"}
            aggregated={dexSemiEntry.isSigma === false}
            favoriteKey={dexSemiEntry.launch.mint}
            onClose={() => setDexSemiEntry(null)}
            onExpand={() => {
              const entry = dexSemiEntry;
              setDexSemiEntry(null);
              openTokenV2(entry);
            }}
          />
        </TakeoverModalShell>
      )}

      {/* Thin bottom utility bar — `fixed`, so it sits in the empty 24px
          (pb-6) gap BENEATH the board and never reduces the Q-card scroll
          area's height. Desktop-only; starts after the w-72 left nav. */}
      <TerminalBottomBar viewer={viewer} onOpenLiquidity={openLiquidity} />
    </>
  );
}

/* ── Terminal header — wordmark + search + tab row ───────────────
 * The per-page Create button was removed; creation now lives in the
 * single universal "Create" menu in the left navigation sidebar. */

/** Square icon button — the trade-page top-bar chrome (same recipe as
 *  CommunitiesTopBar, sized to this bar's 44px controls). */
/** One scale factor for the header's tab tray (+ its Perps note): the SAME
 *  tray, smaller, when the row is narrower than the tray's natural width —
 *  instead of clipping PERPS and its "Coming soon" note at the right edge of
 *  a hidden-scrollbar strip (768 px: 820 px of tray in a 736 px row). k is
 *  the row's width over the tray's natural width, clamped to [0.5, 1], and
 *  applied as CSS zoom so layout (the centring mirror included) scales with
 *  it. The natural width is the visual extent divided by the k in force, so
 *  the measurement does not feed back on itself. */
function useTrayScale(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  const kRef = useRef(1);
  useLayoutEffect(() => {
    const el = ref.current;
    const row = el?.parentElement;
    if (!enabled || !el || !row) {
      kRef.current = 1;
      setK(1);
      return;
    }
    const measure = () => {
      const left = el.getBoundingClientRect().left;
      let right = left;
      for (const child of Array.from(el.children)) {
        right = Math.max(right, child.getBoundingClientRect().right);
      }
      const natural = (right - left) / kRef.current;
      const avail = row.clientWidth;
      if (natural <= 0 || avail <= 0) return;
      const next = Math.max(0.5, Math.min(1, avail / natural));
      if (Math.abs(next - kRef.current) > 0.005) {
        kRef.current = next;
        setK(next);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [enabled]);
  return { ref, k };
}

function TerminalHeader({
  activeTab,
  onTabChange,
  isThesisTab,
  onOpenSwap,
  liquidityMode,
  liquidityTab,
  onLiquidityTabChange,
  onExitLiquidity,
  liquidityControls,
}: {
  activeTab: LaunchpadTab;
  onTabChange: (next: LaunchpadTab) => void;
  isThesisTab: boolean;
  /** Opens the Liquidity section defaulted to the Swap interface. */
  onOpenSwap: () => void;
  /** Liquidity (Swap) mode: the header swaps its main tabs for the
   *  liquidity sub-tabs (Swap / My Positions / Concentrated / Standard). */
  liquidityMode: boolean;
  liquidityTab: LiquidityTab;
  onLiquidityTabChange: (t: LiquidityTab) => void;
  /** Leave Swap mode and return to the board (the DEX tab). */
  onExitLiquidity: () => void;
  /** Filter + Search controls, rendered on the far right of the tabs row
   *  in Swap mode (parent owns the state). */
  liquidityControls?: React.ReactNode;
}) {
  // Round 24: Row 1 (the SigmaTopBar kit) moved to the SHELL — the layout
  // registers its wiring via useTopBarSlots and this header keeps ONLY the
  // centered nav row (+ Swap sub-tabs/controls). The old in-header bar,
  // ⭐ watchlist memos, ⌘K handler and boost-modal mount all live at the
  // layout level now.
  //
  // Round 36 (item 2, user): the row-2 TVL/Volume pills are GONE — the
  // r31 viewport/rail gates predate the dock column (round 35), which
  // mounts on the cue tabs and overlapped the pair. The figures remain
  // on the All Pools / My Positions stat strip (their original home).
  // Swap mode shares the row with its controls and keeps the scroller.
  const tray = useTrayScale(!liquidityMode);
  return (
    <div
      className={cn(
        // `zoom`: drawn at the Perps page's factor while that page is
        // mounted on a narrower window (`--perps-k`,
        // features/perps/pageScale.ts; 1 on every other tab), sticky offset
        // and margins included, so the row shrinks with the rest of the
        // terminal.
        "-mx-4 px-4 pt-2 pb-0.5 bg-ink-900 [zoom:var(--perps-k,1)]",
        // On the Predictions tab the embedded experience has its OWN
        // sticky chrome, so keep this header non-sticky there. z-40 keeps
        // the row (and its dropdowns) above the carousels (z-30 / z-20).
        // Round 32 (amendment): the shell bar is FIXED (60px, z-50) on
        // desktop, so this row pins directly beneath it instead of
        // sliding underneath.
        isThesisTab ? "relative z-40" : "sticky top-0 lg:top-[60px] z-40"
      )}
    >

      {/* ── Row 2 — one cohesive CENTERED group on EVERY tab (user,
          2026-07-17): nav tabs · search pill · Trending-Now dropdown +
          gold Σ boost. Swap swaps in its own elements (liquidity
          sub-tabs + controls) but the remaining group stays centered
          the same way. mt-9 (round-6 review): ~30px more breathing room
          under Row 1 — the sticky header block simply grows taller. ── */}
      <div className="relative mt-1 flex items-center justify-center gap-2.5">
        {/* Round 36 (item 2): the r27 TVL + Volume corner pills are GONE
            from this row on every tab (they collided with the round-35
            dock column on the cue tabs; the r31 gates predate it). The
            figures live on in the All Pools / My Positions stat strip. */}
        {/* Overflow guard (2026-08-06): the tab tray is ~759px wide but the
            reading column is only ~569px once the round-35 dock column takes
            its 544px — so at ≤~1670px the `shrink-0` tray spilled ~95px past
            BOTH edges of this centered row. Nothing clipped it, and this
            header is z-40 while the dock <aside> is z-index:auto, so the
            spill PAINTED OVER the left sidebar and the dock's cards.
            The scroller shrink-wraps: it stays 759px (centered by the parent)
            whenever the column can hold it, and clips to the column with a
            horizontal scroll when it can't. min-w-0 is what lets a flex item
            shrink below its content width at all. The tray keeps `shrink-0`
            so the pills never squash — they scroll instead.
            Deliberately wraps ONLY the tablist (plus the Perps "coming soon"
            note, which is built to fit the scroller's 40px band), not the
            whole row: Swap mode's `liquidityControls` sit beside it with
            their own popovers, and overflow-x:auto forces overflow-y to
            auto, which would clip them. */}
        {/* ⚠️ CENTRING MIRROR (2026-10-09 fix): this row is
            `justify-center`, so what gets centred is THIS scroller's box —
            and the Perps note is a flex sibling of the tray inside it
            (ml-1.5 + w-[92px] = 98px). That made the centred box 98px wider
            than the tray on EVERY tab, parking the whole tablist ~49px left
            of true centre. `pl-[98px]` mirrors the note's 98px on the other
            side, so the box is symmetric about the tray and the TRAY is what
            reads as centred. Keep the two numbers in step: if the note's
            width changes in PerpsComingSoonScribble, change this to match.
            Why padding and not a negative margin / translate / absolute
            note: padding lives INSIDE the clip box, so (a) nothing is ever
            drawn outside the scroller — the arc and the words stay exactly
            where they were proven to fit the 40px band — and (b) the box
            never extends past this centered row, which is what the overflow
            guard above exists to prevent. The empty 98px is transparent
            (the plate is the tray's own bg), and on a column too narrow for
            the whole thing it simply scrolls away. Not applied in Swap mode,
            where the note isn't rendered. */}
        <div
          ref={tray.ref}
          className={cn(
            "flex min-w-0 overflow-x-auto no-scrollbar [scrollbar-width:none]",
            // The note is the desktop's alone, so on a phone only the spacer
            // that stands in for it (Perps on) needs its mirror.
            !liquidityMode && (SIGMA_PERPS ? "pl-[98px]" : "lg:pl-[98px]")
          )}
          style={tray.k < 1 ? { zoom: tray.k } : undefined}
        >
          <div
            role="tablist"
            aria-label="Sigma Terminal sections"
            className="inline-flex p-1 rounded-xl bg-ink-800 border border-ink-700 gap-1 shrink-0"
          >
            {liquidityMode ? (
              // Swap mode — the nav adapts: keep DEX (returns to the board) +
              // Swap, then replace the rest with the liquidity sub-tabs.
              <>
                <TabButton
                  label="DEX"
                  icon={<Layers size={13} />}
                  active={false}
                  onClick={onExitLiquidity}
                />
                <span
                  className="mx-1 self-center h-4 w-px bg-ink-600"
                  aria-hidden
                />
                {LIQUIDITY_NAV_TABS.map((t) => (
                  <TabButton
                    key={t.key}
                    label={t.label}
                    icon={t.icon}
                    active={liquidityTab === t.key}
                    onClick={() => onLiquidityTabChange(t.key)}
                  />
                ))}
              </>
            ) : (
              <>
                <TabButton
                  label="DEX"
                  icon={<Layers size={13} />}
                  active={activeTab === "dex"}
                  onClick={() => onTabChange("dex")}
                />
                <TabButton
                  label="Swap"
                  icon={<Repeat size={13} />}
                  active={false}
                  onClick={onOpenSwap}
                />
                {/* Perps: third, right after Swap (founder, 2026-11-22).
                    Perps (round 16) — perpetual futures. Placeholder surface
                    for now; content direction TBD by the user.
                    2026-10-09: carries the hand-annotation treatment — one
                    yellow line struck THROUGH the button (drawn inside the
                    pill's own box, see PerpsStrikeLine) with the words +
                    arced arrow in PerpsComingSoonNote beside the tray. The
                    tab stays LIVE: it still switches to the Perps surface,
                    which repeats "coming soon" in prose. */}
                <span className="relative inline-flex">
                  <TabButton
                    label="Perps"
                    icon={<Gauge size={13} />}
                    active={activeTab === "perps"}
                    onClick={() => onTabChange("perps")}
                  />
                  {/* `active` mirrors TabButton's selected lift/scale so the
                      stroke rides with the pill instead of detaching. */}
                  {!SIGMA_PERPS && (
                    <span className="contents max-lg:hidden">
                      <PerpsStrikeLine active={activeTab === "perps"} />
                    </span>
                  )}
                </span>
                <TabButton
                  // 2026-10-09 rename: this tab reads "Terminal" (was
                  // "Quick Trade", which was itself a round-25 rename of
                  // "Trenches"). The ⚡ icon went with the name — the whole
                  // point of the rename is to drop the "Quick" branding.
                  //
                  // ⚠️ THE NAME IS DELIBERATELY SHARED WITH THE DOCK'S
                  // `terminal` MODULE, AND THAT IS NOT A COLLISION TO FIX.
                  // An earlier pass called this tab "Board" to keep the two
                  // apart; the founder corrected it (2026-10-09): the dock
                  // entry and this tab are THE SAME SURFACE — the same
                  // terminal board, the same graphics — so they carry the
                  // same name on purpose. New / Rising / Graduated are the
                  // FILTERS inside it: three columns here, where the page is
                  // wide, and the strip's top-right selector in the 520px
                  // dock column. If you are tempted to rename one of them to
                  // disambiguate, you are splitting one surface into two
                  // names, which is the thing that was wrong before.
                  //
                  // UI LABEL ONLY: the tab key / URL param stays `multidex`,
                  // /trenches-preview keeps its route, and RESYNCABLE_TABS is
                  // untouched. Renaming the key would break every saved
                  // ?tab= link.
                  label="Terminal"
                  active={activeTab === "multidex"}
                  onClick={() => onTabChange("multidex")}
                />
                <span
                  className="mx-1 self-center h-4 w-px bg-ink-600"
                  aria-hidden
                />
                <TabButton
                  label="Creators"
                  icon={<Users size={13} />}
                  active={activeTab === "creator"}
                  onClick={() => onTabChange("creator")}
                />
                {PRESALES_SURFACED && (
                  <TabButton
                    label="Pre-Sales"
                    icon={<Flame size={13} />}
                    active={activeTab === "presale"}
                    onClick={() => onTabChange("presale")}
                  />
                )}
                <TabButton
                  label="Thesis Markets"
                  icon={<TrendingUp size={13} />}
                  active={activeTab === "thesis"}
                  onClick={() => onTabChange("thesis")}
                />
              </>
            )}
          </div>
          {/* The "COMING SOON" note for Perps — a SIBLING of the tray, not a
              child of it (role="tablist" should contain tabs), and inside
              this scroller rather than outside it so it scrolls WITH the
              Perps pill it annotates. It is sized to live entirely within
              the scroller's 40px band because overflow-x:auto above forces
              overflow-y:auto, which clips anything taller. Hidden in Swap
              mode, where the Perps tab isn't rendered at all.
              ⚠️ Its 98px (ml-1.5 + w-[92px]) is mirrored as the scroller's
              pl-[98px] above — that is what keeps the TRAY centred in this
              row. Change one and you must change the other. */}
          {!liquidityMode &&
            (SIGMA_PERPS ? (
              // Same 98px the note occupies, so the tray stays centred.
              <span aria-hidden className="ml-1.5 w-[92px] shrink-0" />
            ) : (
              <PerpsComingSoonNote className="max-lg:hidden" />
            ))}
        </div>

        {/* Swap mode: the remaining non-search controls (layout toggle ·
            Filter · priority fee) sit inside the centered group, right of
            the liquidity sub-tabs (parent owns the state). Natural width —
            the old fixed w-[572px] existed for the removed search field. */}
        {liquidityMode && (
          <div className="flex shrink-0 items-center gap-2">
            {liquidityControls}
          </div>
        )}

        {/* Round 10 (user decision, reversing round 9's dual-search): the
            row-2 search pills are GONE — the SigmaTopBar's search is the
            page's single search field. ⌘K now focuses the kit input
            (searchRef is threaded up into the bar). */}

        {/* Round 15: the Trending dropdown + gold Σ moved UP into the kit
            bar — row 2 is now just the centered tabs (plus Swap's sub-tab
            + filter cluster in liquidity mode). */}
      </div>
    </div>
  );
}

/* ── Round-19 sim-feed synthesizers (preview seam only) ──────────
 * Clone a real row into a clearly-fresh variant: new unique key, new
 * name/ticker generation, launchedAt = now (so New Pairs ranks it
 * first), randomized 24h move. Deterministic enough for review, unique
 * enough for React keys + the favorites store. */

function synthesizeSimLaunch(base: FakeSigmaLaunch, n: number): FakeSigmaLaunch {
  const gen = (n % 8) + 2;
  return {
    ...base,
    mint: `sim${n}${base.mint}`.slice(0, 44),
    ticker: `${base.ticker.slice(0, 7)}${gen}`,
    name: `${base.name} ${gen}.0`,
    launchedAt: new Date().toISOString(),
    change24h: Math.round((Math.random() * 260 - 40) * 10) / 10,
    // Round 22: every 4th sim insert is LIVE so the preview exercises the
    // creator card's LIVE-pill corner logic + the Live filter.
    isLive: n % 4 === 2,
  };
}

function synthesizeSimMarket(
  base: LivePredictionCardData,
  n: number
): LivePredictionCardData {
  const yes = Math.round((0.35 + Math.random() * 0.3) * 100) / 100;
  return {
    ...base,
    id: `sim-mkt-${n}`,
    slug: `sim-${n}-${base.slug}`,
    // Founder 2026-08-24: titles stay the clean binary question — no
    // "[LIVE n]" marker. The sim's unique id/slug still distinguish
    // synthesized inserts for anyone debugging.
    question: base.question,
    outcomes: base.outcomes.map((o) => ({
      ...o,
      id: `sim-o-${n}-${o.id}`,
      currentPrice: (o.label.toLowerCase() === "yes" ? yes : 1 - yes).toFixed(2),
    })),
    chartSeries: [],
    topTraders: [],
    recentActivity: [],
  };
}

/* ── Top-rail category dropdown ──────────────────────────────────
 * Round 32 (item 7): the component moved to its own module
 * (./TopRailCategoryDropdown) so the SHELL's default trending slot can
 * import it without pulling this whole layout in. Re-exported here so
 * existing imports keep working. */
export { TopRailCategoryDropdown } from "./TopRailCategoryDropdown";

/* ── Filter dropdown ─────────────────────────────────────────────
 * A "Filter" button + popover with Mcap and 24h Volume dual-handle
 * range sliders and free-text min/max inputs, plus Clear / Apply.
 * Presentational for now: it manages its own state and the bottom
 * Apply just closes (no board wiring yet). Closes on outside-click /
 * Escape, matching the other Terminal dropdowns. */
const MCAP_MIN = 1_000;
const MCAP_MAX = 50_000_000;
const VOL_MIN = 0;
const VOL_MAX = 500_000;

function fmtBound(n: number): string {
  if (n <= 0) return "$0";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) {
    const k = n / 1_000;
    return `$${k >= 100 ? Math.round(k) : k.toFixed(2)}K`;
  }
  return `$${Math.round(n)}`;
}

interface RangeState {
  /** Slider handle positions as percentages [0..100] of the bound span. */
  lowPct: number;
  highPct: number;
  /** Free-text precise overrides shown in the Minimum / Maximum inputs. */
  minText: string;
  maxText: string;
}

const FULL_RANGE: RangeState = {
  lowPct: 0,
  highPct: 100,
  minText: "",
  maxText: "",
};

function pctToValue(pct: number, min: number, max: number): number {
  return min + (pct / 100) * (max - min);
}

function TerminalFilterDropdown() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [mcap, setMcap] = useState<RangeState>(FULL_RANGE);
  const [vol, setVol] = useState<RangeState>(FULL_RANGE);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // A filter is "active" when either range has been narrowed from full or
  // a precise input was typed — drives the button's accent dot.
  const active =
    mcap.lowPct > 0 ||
    mcap.highPct < 100 ||
    vol.lowPct > 0 ||
    vol.highPct < 100 ||
    !!mcap.minText ||
    !!mcap.maxText ||
    !!vol.minText ||
    !!vol.maxText;

  const clearAll = () => {
    setMcap(FULL_RANGE);
    setVol(FULL_RANGE);
  };

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "flex items-center gap-1.5 px-3 h-[42px] rounded-lg border text-[12px] font-bold transition-all duration-200 ease-out",
          open || active
            ? "bg-ink-800 border-green-400/55 text-white"
            : "bg-ink-800 border-ink-700 text-ink-200 hover:border-ink-600 hover:text-white"
        )}
      >
        <span className="relative inline-flex">
          <SlidersHorizontal size={14} />
          {active && (
            <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-green-400" />
          )}
        </span>
        <span className="whitespace-nowrap">Filter</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Filter tokens"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-[340px] rounded-2xl border border-ink-700 bg-ink-800 p-4 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]"
        >
          <RangeField
            label="Mcap"
            min={MCAP_MIN}
            max={MCAP_MAX}
            state={mcap}
            onState={setMcap}
            inputHint="e.g., 10k, 1m"
          />
          <div className="h-5" />
          <RangeField
            label="24h Vol"
            min={VOL_MIN}
            max={VOL_MAX}
            state={vol}
            onState={setVol}
            inputHint="e.g., 5k, 100k"
          />

          <div className="mt-5 flex items-center gap-2">
            <button
              type="button"
              onClick={clearAll}
              className="px-4 h-9 rounded-lg bg-ink-800 border border-ink-700 text-[12.5px] font-bold text-ink-100 hover:bg-ink-700 hover:text-white transition-colors"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-5 h-9 rounded-lg bg-green-500 text-black text-[12.5px] font-extrabold hover:bg-green-400 transition-colors"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* One labelled range row: header + value readout, the dual slider, the
 * min/max bound ticks, and the two free-text precision inputs. */
function RangeField({
  label,
  min,
  max,
  state,
  onState,
  inputHint,
}: {
  label: string;
  min: number;
  max: number;
  state: RangeState;
  onState: (s: RangeState) => void;
  inputHint: string;
}) {
  const lowVal = pctToValue(state.lowPct, min, max);
  const highVal = pctToValue(state.highPct, min, max);
  const lowLabel = fmtBound(lowVal);
  const highLabel = fmtBound(highVal) + (state.highPct >= 100 ? "+" : "");

  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[14px] font-bold text-white">{label}</span>
        <span className="text-[12.5px] font-semibold text-ink-400 tabular-nums">
          {lowLabel} - {highLabel}
        </span>
      </div>

      <div className="mt-2.5">
        <DualRangeSlider
          lowPct={state.lowPct}
          highPct={state.highPct}
          onChange={(lowPct, highPct) =>
            onState({ ...state, lowPct, highPct })
          }
        />
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[11.5px] text-ink-500 tabular-nums">
        <span>{fmtBound(min)}</span>
        <span>{fmtBound(max)}+</span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <label className="block">
          <span className="block text-[11.5px] text-ink-400 mb-1">Minimum</span>
          <input
            type="text"
            inputMode="decimal"
            value={state.minText}
            onChange={(e) => onState({ ...state, minText: e.target.value })}
            placeholder={inputHint}
            className="w-full h-9 px-2.5 rounded-lg bg-ink-950 border border-ink-700 text-[12.5px] text-white placeholder:text-ink-600 focus:outline-none focus:border-green-400/55 transition-colors"
          />
        </label>
        <label className="block">
          <span className="block text-[11.5px] text-ink-400 mb-1">Maximum</span>
          <input
            type="text"
            inputMode="decimal"
            value={state.maxText}
            onChange={(e) => onState({ ...state, maxText: e.target.value })}
            placeholder={inputHint}
            className="w-full h-9 px-2.5 rounded-lg bg-ink-950 border border-ink-700 text-[12.5px] text-white placeholder:text-ink-600 focus:outline-none focus:border-green-400/55 transition-colors"
          />
        </label>
      </div>
    </div>
  );
}

/* Two overlaid native range inputs form a dual-handle slider. The track
 * and the green "selected" segment are drawn with plain divs; each input
 * is transparent with only its thumb visible + interactive (pointer
 * events are enabled on the thumb only so both handles stay grabbable). */
function DualRangeSlider({
  lowPct,
  highPct,
  onChange,
}: {
  lowPct: number;
  highPct: number;
  onChange: (lowPct: number, highPct: number) => void;
}) {
  return (
    <div className="relative h-5 flex items-center">
      <style>{`
        input.sigma-range {
          -webkit-appearance: none;
          appearance: none;
          position: absolute;
          left: 0;
          width: 100%;
          height: 20px;
          margin: 0;
          background: transparent;
          pointer-events: none;
        }
        input.sigma-range::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          height: 16px;
          width: 16px;
          border-radius: 9999px;
          background: #22c55e;
          border: 2px solid #e7f9ee;
          box-shadow: 0 1px 4px rgba(0,0,0,0.5);
          cursor: pointer;
          pointer-events: auto;
        }
        input.sigma-range::-moz-range-thumb {
          height: 16px;
          width: 16px;
          border-radius: 9999px;
          background: #22c55e;
          border: 2px solid #e7f9ee;
          box-shadow: 0 1px 4px rgba(0,0,0,0.5);
          cursor: pointer;
          pointer-events: auto;
        }
        input.sigma-range::-webkit-slider-runnable-track { background: transparent; }
        input.sigma-range::-moz-range-track { background: transparent; }
      `}</style>

      {/* Base track */}
      <div className="absolute left-0 right-0 h-1.5 rounded-full bg-ink-700" />
      {/* Selected segment */}
      <div
        className="absolute h-1.5 rounded-full bg-green-500"
        style={{ left: `${lowPct}%`, right: `${100 - highPct}%` }}
      />

      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={lowPct}
        aria-label="Minimum"
        className="sigma-range"
        style={{ zIndex: lowPct > 90 ? 5 : 3 }}
        onChange={(e) => {
          const next = Math.min(Number(e.target.value), highPct - 1);
          onChange(Math.max(0, next), highPct);
        }}
      />
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={highPct}
        aria-label="Maximum"
        className="sigma-range"
        style={{ zIndex: 4 }}
        onChange={(e) => {
          const next = Math.max(Number(e.target.value), lowPct + 1);
          onChange(lowPct, Math.min(100, next));
        }}
      />
    </div>
  );
}

/* NOTE (round 9): the old TerminalPortfolioDropdown (SOL-balance pill →
 * shared PortfolioPanel) was REMOVED with the SigmaTopBar adoption — the
 * kit's wallet $ pill shows its own mock panel, so PortfolioPanel is no
 * longer reachable from this page (still reachable from the left-nav
 * wallet trigger elsewhere in the app). */

function TabButton({
  label,
  icon,
  active,
  onClick,
  tone = "green",
}: {
  label: string;
  /** OPTIONAL since 2026-10-09. It used to be required, which is why the
   *  "Terminal" tab (ex-"Quick Trade") could not simply drop its ⚡ — a
   *  required prop whose type admits undefined still has to be PASSED in
   *  JSX, so omitting it was a type error. A label-only pill is the point
   *  there: the icon WAS the "Quick" branding. */
  icon?: React.ReactNode;
  active: boolean;
  onClick: () => void;
  /** Accent color — green for the main Sigma Terminal nav, blue for the
   *  liquidity (Swap) sub-tabs. */
  tone?: "green" | "blue";
}) {
  const activeCls =
    tone === "blue"
      ? "bg-green-500 text-white -translate-y-[3px] scale-[1.04]"
      : "bg-green-500 text-black -translate-y-[3px] scale-[1.04]";
  const idleCls =
    tone === "blue"
      ? "text-ink-300 hover:-translate-y-0.5 hover:text-white hover:bg-green-500/10"
      : "text-ink-300 hover:-translate-y-0.5 hover:text-white hover:bg-green-500/10";
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        // Fully borderless pill. Hover + active read like the liquidity-pool
        // bubbles: a clean raise/lift — no border, no glow. ONLY the current
        // tab is solid; the rest stay flat until hovered.
        "px-3 h-8 rounded-lg text-[11px] uppercase font-extrabold tracking-wider inline-flex items-center gap-1.5 transition-all duration-200 ease-out active:scale-[0.96]",
        active ? activeCls : idleCls
      )}
    >
      {icon}
      {label}
    </button>
  );
}
