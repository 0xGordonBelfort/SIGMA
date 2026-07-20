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
//   • Sigma Creator → the LOCKED cue-card grid (CreatorTokenCueCard,
//     components/cuecards) of live fair launches, with the shared right
//     rail. Click behavior unchanged (opens TokenTradingView).
//   • Sigma Pre-Sale → the LOCKED pre-sale cue-card grid
//     (PreSaleCueCard), with the shared right rail.
//
// STRICT: the live modals and token detail views are NOT modified here.
// The dense board + its card are a separate surface layered on top.

import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlarmClock,
  Bot,
  Check,
  ChevronDown,
  Flame,
  Gauge,
  Layers,
  LayoutGrid,
  List,
  EllipsisVertical,
  Loader2,
  Radio,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Star,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { useTerminalMode } from "@/components/nav/TerminalModeContext";
import { buildLiveSpaces } from "@/components/launchpad/liveSpaces";
import { LiveSpacesDrawer } from "@/components/launchpad/LiveSpacesDrawer";
import { useLiveRooms } from "@/components/launchpad/useLiveRooms";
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
  SwapCornerStats,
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
import { StatsCard, TradePanel, TV2_DEMO_TOKEN } from "./tradeViewV2/TradeViewV2";
import { Tv2TokenProvider } from "./tradeViewV2/tokenContext";
import type { Tv2TokenData } from "./tradeViewV2/tokenContext";
import { buildDexRows } from "./dexScreenerData";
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
import { PublicKey } from "@solana/web3.js";
import { useSigma } from "@/lib/solana/useSigma";
import { applySlippage } from "@/lib/solana/marketDecode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";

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

export type LaunchpadTab =
  | "trending"
  | "dex"
  | "multidex"
  | "creator"
  | "presale"
  | "predictions"
  | "perps";

const BOARD_TABS: readonly LaunchpadTab[] = ["trending", "dex", "multidex"];

/** TerminalEntry → Tv2TokenData (round 15). The V2 view's context wants
 *  the serialized-launch shape + creator; our board entries carry the
 *  fixture twin of that shape, so real fields map across directly and the
 *  gaps (creator socials/avatars, ad media, description) fall back to the
 *  TV2_DEMO_TOKEN fixture — the same source the /trade-view-v2 design
 *  sandbox renders. Honest-null fields stay null so the view hides them. */
function entryToTv2Token(entry: TerminalEntry): Tv2TokenData {
  const l = entry.launch;
  const d = TV2_DEMO_TOKEN;
  return {
    ...d,
    launch: {
      ...d.launch,
      mint: l.mint,
      ticker: l.ticker,
      name: l.name,
      emoji: l.emoji,
      imageUrl: l.logoUrl ?? l.imageUrl ?? null,
      bannerUrl: l.bannerUrl ?? null,
      tagline: l.tagline,
      creator: l.creator,
      kind: l.kind,
      phase: l.phase,
      priceUsd: l.priceUsd,
      change24h: l.change24h,
      marketCapUsd: l.marketCapUsd,
      volumeUsd24h: l.volumeUsd24h,
      athUsd: null,
      diamondReward: null,
      heartCount: null,
      holders: l.holders,
      raisedSol: l.raisedSol,
      graduationSol: l.graduationSol,
      chartSeries: l.chartSeries,
      launchedAt: l.launchedAt,
      socials: l.socials,
    },
    creator: {
      ...d.creator,
      wallet: l.creatorWallet ?? l.creator,
      handle: l.creator,
      displayName: l.creator,
      avatarUrl: l.imageUrl ?? null,
    },
    description: null,
    communityMembers: null,
    raisedSol: l.raisedSol,
  };
}

function isBoardTab(t: LaunchpadTab): t is "trending" | "dex" | "multidex" {
  return BOARD_TABS.includes(t);
}

interface LaunchpadPageLayoutProps {
  fairLaunches: FakeSigmaLaunch[];
  presales: FakeSigmaLaunch[];
  /** OPEN prediction-market feed for the "Sigma Predictions" tab.
   *  Same payload shape as the standalone /prediction-markets page. */
  predictionMarkets?: LivePredictionCardData[];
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
   *  ACTIVE tab's grid (Creators / Pre-Sales / Predictions) while the
   *  last item drops, exercising the pump.fun conveyor FLIP end-to-end.
   *  Omitted (every real caller) → no simulation. */
  simulateLiveInserts?: boolean;
}

export function LaunchpadPageLayout({
  fairLaunches,
  presales,
  predictionMarkets = [],
  initialTab = "trending",
  viewer = null,
  boardColumnsOverride,
  forceDexScreener = false,
  simulateLiveInserts = false,
}: LaunchpadPageLayoutProps) {
  const router = useRouter();
  // Own route path (/launchpad in production) — used for tab/token URL
  // updates so dev review mounts of this layout stay on their own route.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // "Trending" is no longer a tab — its carousel is pinned permanently
  // above the board. A legacy ?tab=trending deep-link lands on DEX.
  const [activeTab, setActiveTab] = useState<LaunchpadTab>(
    initialTab === "trending" ? "dex" : initialTab
  );
  const [searchQuery, setSearchQuery] = useState("");
  // Which signal the top "what's hot" carousel surfaces. Driven by the
  // dropdown next to the search bar (board tabs only); the bottom Top
  // Communities rail is unaffected.
  const [topRailCategory, setTopRailCategory] =
    useState<TrendingCategory>("trending");
  // Creators-tab filter bar (round 18) — "all" = the unfiltered grid
  // (first-load default; Watchlist is NOT the default).
  const [creatorsFilter, setCreatorsFilter] = useState<CreatorsFilter>("all");

  // ── Round 19: PREVIEW-ONLY simulated live feed ─────────────────────
  // While the active tab is Creators / Pre-Sales / Predictions, a
  // synthesized mock item is prepended every 8–15s (rotating over the
  // real rows as templates); the merged lists below cap at the original
  // length so every insert drops the last item (exit path exercised).
  // Inserts flow through the normal search + filter pipeline, so an
  // active Creators filter applies to them like any other row.
  const [simFair, setSimFair] = useState<FakeSigmaLaunch[]>([]);
  const [simPresale, setSimPresale] = useState<FakeSigmaLaunch[]>([]);
  const [simMarkets, setSimMarkets] = useState<LivePredictionCardData[]>([]);
  const simCounter = useRef(0);
  useEffect(() => {
    if (!simulateLiveInserts) return;
    const kind =
      activeTab === "creator"
        ? "fair"
        : activeTab === "presale"
          ? "presale"
          : activeTab === "predictions"
            ? "markets"
            : null;
    if (!kind) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      timer = setTimeout(() => {
        if (cancelled) return;
        const n = simCounter.current++;
        if (kind === "fair" && fairLaunches.length > 0) {
          setSimFair((p) =>
            [
              synthesizeSimLaunch(fairLaunches[n % fairLaunches.length], n),
              ...p,
            ].slice(0, 8)
          );
        } else if (kind === "presale" && presales.length > 0) {
          setSimPresale((p) =>
            [synthesizeSimLaunch(presales[n % presales.length], n), ...p].slice(
              0,
              8
            )
          );
        } else if (kind === "markets") {
          const base = predictionMarkets.find((m) =>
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
  }, [simulateLiveInserts, activeTab, fairLaunches, presales, predictionMarkets]);

  const liveFair = useMemo(
    () =>
      simFair.length
        ? [...simFair, ...fairLaunches].slice(0, fairLaunches.length)
        : fairLaunches,
    [simFair, fairLaunches]
  );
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
        ? [...simMarkets, ...predictionMarkets].slice(
            0,
            predictionMarkets.length
          )
        : predictionMarkets,
    [simMarkets, predictionMarkets]
  );

  // Round 19: the header ⭐ dropdown resolver also gets the page's OWN
  // launch pool (real Prisma-backed creators + presales aren't in the
  // fixture/screener universes, so their stars wouldn't list otherwise).
  const watchlistLaunchPool = useMemo(
    () => [...liveFair, ...livePresales],
    [liveFair, livePresales]
  );
  const [createOpen, setCreateOpen] = useState(false);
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
  const activeTokenEntry = useMemo(
    () =>
      tokenMint
        ? (entryCache[tokenMint] ?? getTerminalEntryByMint(tokenMint))
        : null,
    [tokenMint, entryCache]
  );

  // ── TradeView V2 (round 15) — the DEX tab's click destination ────
  // ?v2=<mint> renders the NEW expanded trade view (imported from
  // origin/main's tradeViewV2 set) in place of the board, same URL-driven
  // pattern as ?token=. Only the DEX screener routes here; every other
  // surface keeps the classic ?token= TokenTradingView flow.
  const v2Mint = searchParams.get("v2");
  // The screener's 50-token universe for cold ?v2= deep-links (clicks
  // always cache; this mirrors the Watchlist drawer's resolver).
  const dexEntryByMint = useMemo(() => {
    const m = new Map<string, TerminalEntry>();
    for (const r of buildDexRows()) {
      m.set(r.launch.mint, terminalEntryFromLaunch(r.launch, r.bucket));
    }
    return m;
  }, []);
  const v2Entry = useMemo(
    () =>
      v2Mint
        ? (entryCache[v2Mint] ??
          getTerminalEntryByMint(v2Mint) ??
          dexEntryByMint.get(v2Mint) ??
          null)
        : null,
    [v2Mint, entryCache, dexEntryByMint]
  );

  // Cold deep-link resolver — ?token=<mint> arriving from ANOTHER page
  // (feed Q-cards, shared links, refreshes) has an empty entryCache,
  // and getTerminalEntryByMint only knows the DEV fixture pool, so a
  // REAL TokenLaunch mint would previously fall through to the board
  // silently. Resolve it against /api/launchpad/[mint] (Prisma-backed,
  // serializeForCard shape) and map through terminalEntryFromLaunch —
  // the SAME adapter the trending carousel already uses for real
  // presale rows, and exactly what a board-card click would have
  // cached. Distinguishes loading / not-found / error so the user
  // always sees an honest state instead of a quiet board landing.
  const [deepLinkStatus, setDeepLinkStatus] = useState<
    "loading" | "notFound" | "error" | null
  >(null);
  useEffect(() => {
    // Already resolvable (cached click or fixture mint) — nothing to do.
    if (!tokenMint || entryCache[tokenMint] || getTerminalEntryByMint(tokenMint)) {
      setDeepLinkStatus(null);
      return;
    }
    let cancelled = false;
    setDeepLinkStatus("loading");
    (async () => {
      try {
        const res = await fetch(
          `/api/launchpad/${encodeURIComponent(tokenMint)}`,
          { cache: "no-store" }
        );
        if (res.status === 404) {
          if (!cancelled) setDeepLinkStatus("notFound");
          return;
        }
        if (!res.ok) throw new Error(`launch lookup ${res.status}`);
        const body = (await res.json()) as { launch?: FakeSigmaLaunch };
        if (cancelled) return;
        if (!body.launch) {
          setDeepLinkStatus("notFound");
          return;
        }
        const launch = body.launch;
        // Bucket from lifecycle phase — mirrors the board's grouping.
        const bucket =
          launch.phase === "graduated"
            ? "graduated"
            : launch.phase === "live"
              ? "mid"
              : "new";
        setEntryCache((prev) => ({
          ...prev,
          [launch.mint]: terminalEntryFromLaunch(launch, bucket),
        }));
        setDeepLinkStatus(null);
      } catch {
        if (!cancelled) setDeepLinkStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tokenMint, entryCache]);

  // NOTE: the "Sigma Predictions" tab no longer keeps any local state
  // here. It renders the full <PredictionMarketsPageLayout /> (the exact
  // standalone-page component), which owns its own selected-market /
  // expanded-modal / category / map / right-rail state internally.

  // Per-tab selection for the Q-card tabs (Creator / Pre-Sale) — drives
  // the shared right rail. Board tabs don't use this.
  const [selectedByTab, setSelectedByTab] = useState<{
    creator: string | null;
    presale: string | null;
  }>(() => ({
    creator: fairLaunches[0]?.mint ?? null,
    presale: presales[0]?.mint ?? null,
  }));

  const onBoardTab = isBoardTab(activeTab);
  const isPresaleTab = activeTab === "presale";
  const isPredictionsTab = activeTab === "predictions";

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
      setLiquidityTab(tab);
      setLiquidityOpen(true);
    },
    []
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
    if (!pid) return;
    setPendingAddPoolId(pid);
    setLiquidityTab("all");
    setLiquidityOpen(true);
    router.replace(`/launchpad?tab=${activeTab}`, { scroll: false });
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

  const handleTabChange = useCallback(
    (next: LaunchpadTab) => {
      setLiquidityOpen(false);
      if (next === activeTab) return;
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
  // navigating away from the DEX / Quick Trade board.
  const presaleEntries = useMemo(
    () => presales.map((l) => terminalEntryFromLaunch(l, "new")),
    [presales]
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
    }));
    const markets: CalloutSubject[] = predictionMarkets.map((m) => ({
      kind: "MARKET",
      id: m.id,
      name: m.question,
      sublabel: m.category,
      imageUrl: m.imageUrl,
    }));
    return [...tokens, ...markets];
  }, [fairLaunches, presales, predictionMarkets]);

  // Open the expanded trading view for a card.
  //
  // /trade-view-v2/[mint] is the official expanded view, but it is MINT-KEYED
  // and server-resolved: it can only render tokens that exist as TokenLaunch
  // rows. Several surfaces here are fixture-backed and have no row —
  // DexBoostRail's `<ticker>sigmadex` mints, and the whole terminal board when
  // NEXT_PUBLIC_TERMINAL_DATA_SOURCE is "mock" (the default). Sending those to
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
      if (!isLiveTerminal) return openTokenV2(entry);
      router.push(`/trade-view-v2/${encodeURIComponent(entry.launch.mint)}`);
    },
    [openTokenV2, router]
  );

  // Back to the board — drops the ?token param.
  const closeToken = useCallback(() => {
    router.push(`${pathname}?tab=${activeTab}`, { scroll: false });
  }, [activeTab, router, pathname]);

  // ── Fast Buy ───────────────────────────────────────────────────
  // Real on-chain buy ONLY when the program env is configured AND the
  // entry is a real DB-backed launch (mock-dataset entries have no
  // market). Otherwise keep the demo console stub so pre-deploy
  // behaviour is unchanged. The slippage guard reaches the chain as
  // min_tokens_out: the curve quote scaled by the ACTIVE trade
  // preset's tolerance (tradePresets store).
  const sigma = useSigma();
  const handleFastBuy = useCallback(
    (entry: TerminalEntry, solAmount: number) => {
      const isMockEntry = getTerminalEntryByMint(entry.launch.mint) !== null;
      if (!sigma.configured || isMockEntry || !(solAmount > 0)) {
        // Quick buy — stubbed for mock mints (no server buy path).
        // eslint-disable-next-line no-console
        console.info("[Sigma Terminal] Fast buy:", entry.launch.ticker);
        return;
      }
      void (async () => {
        const mint = new PublicKey(entry.launch.mint);
        const quote = await sigma.quoteBuy(mint, solAmount);
        const minTokensOut = applySlippage(quote, getActivePreset().slippagePct);
        await sigma.buy(mint, solAmount, { minTokensOut });
      })().catch((err) => {
        console.error("[Sigma Terminal] Fast buy failed:", err);
      });
    },
    [sigma]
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
  useEffect(() => {
    if (!createParam) return;
    let targetTab: LaunchpadTab = "dex";
    if (createParam === "coin") {
      targetTab = "dex"; // non-presale tab ⇒ FAIR_LAUNCH kind
      setCreateOpen(true);
    } else if (createParam === "presale") {
      targetTab = "presale"; // presale tab ⇒ PUMP_MAX kind
      setCreateOpen(true);
    } else if (createParam === "prediction") {
      targetTab = "predictions";
      setSuggestPrediction(true);
    } else if (createParam === "callout") {
      targetTab = "dex";
      setCalloutOpen(true);
    }
    setActiveTab(targetTab);
    router.replace(`/launchpad?tab=${targetTab}`, { scroll: false });
  }, [createParam, router]);

  /* ── Right rail (Q-card tabs only) + full-width board ──────────── */
  const { setRightRail, setWideMode } = useRightRailOverride();

  const railSource = isPresaleTab ? presales : fairLaunches;
  const railKey = isPresaleTab ? "presale" : "creator";
  const selectedMint = isPresaleTab
    ? selectedByTab.presale
    : selectedByTab.creator;
  const selectedLaunch = useMemo(
    () => railSource.find((l) => l.mint === selectedMint) ?? null,
    [railSource, selectedMint]
  );
  const clearSelection = useCallback(() => {
    setSelectedByTab((prev) => ({ ...prev, [railKey]: null }));
  }, [railKey]);

  // Round 29 (ws3, user): the Creators/Pre-Sales right column now carries
  // the expanded TradeView V2's OWN right-column components — the StatsCard
  // bubble + the TradePanel swap panel (reused, not re-implemented) inside
  // a Tv2TokenProvider built from the selected launch (falls back to the
  // top launch so the rail is never empty). Sized to fit without scrolling
  // at 1280+ (overflow-auto is only a safety net). The old
  // SharedLaunchRightRail (live chat / calls) is retired from this slot.
  const railLaunch = selectedLaunch ?? railSource[0] ?? null;
  const launchRailContent = useMemo(() => {
    if (!railLaunch) return null;
    return (
      <div
        className="flex shrink-0 w-[432px] sticky top-0 h-[calc(100vh-60px)] flex-col gap-4 overflow-y-auto p-4 pl-2"
        data-testid="launch-v2-rail"
      >
        <Tv2TokenProvider
          value={entryToTv2Token(terminalEntryFromLaunch(railLaunch))}
        >
          <StatsCard />
          <TradePanel />
        </Tv2TokenProvider>
      </div>
    );
  }, [railLaunch]);

  const railContent = launchRailContent;

  // Layout per tab:
  //   • Board tabs + the full-page token view → edge-to-edge (wide), no
  //     right rail (the parent owns it = null).
  //   • Q-card tabs (Creator / Pre-Sale) → wide + the shared launch rail.
  //   • Predictions tab → the embedded PredictionMarketsPageLayout runs
  //     edge-to-edge (wideMode true) so the cue-card grid can fan out
  //     to 4 columns in the middle. It OWNS its own right rail via the
  //     override context, so the parent must NOT touch the rail here
  //     (early-return without a cleanup so the child's registration
  //     survives this effect).
  //   • Create mode owns its own rail.
  useEffect(() => {
    if (createOpen) return;
    // The Liquidity view spans the full column and must NEVER have the Q-card
    // / Predictions right rail beside it. It can be opened from ANY tab — the
    // token-view "Add Liquidity" deep-link lands here with `activeTab` still
    // on whichever tab the token was opened from (often Creators / Pre-Sales,
    // a non-board tab). So force wide + no-rail whenever liquidity is open,
    // regardless of `activeTab`. Without this, a non-board `activeTab` mounts
    // the 432px rail under the liquidity view and squeezes the shared header
    // (overlapping search, mis-sized tabs).
    if (isPredictionsTab && !tokenMint && !liquidityOpen) {
      setWideMode(true);
      return;
    }
    if (onBoardTab || tokenMint || liquidityOpen) {
      setWideMode(true);
      setRightRail(null);
    } else {
      setWideMode(true);
      setRightRail(railContent);
    }
    return () => {
      setRightRail(null);
      setWideMode(false);
    };
  }, [
    createOpen,
    onBoardTab,
    tokenMint,
    isPredictionsTab,
    liquidityOpen,
    railContent,
    setRightRail,
    setWideMode,
  ]);

  /* ── Q-card grid (Creator / Pre-Sale) ──────────────────────────── */
  // liveFair/livePresales = the props plus any round-19 sim inserts
  // (identical to the props whenever the sim seam is off).
  const qCards = isPresaleTab ? livePresales : liveFair;
  const q = searchQuery.trim().toLowerCase();
  const searchedQ = q
    ? qCards.filter(
        (l) =>
          l.ticker.toLowerCase().includes(q) ||
          l.name.toLowerCase().includes(q) ||
          l.mint.toLowerCase().includes(q)
      )
    : qCards;

  // ── Creators filter bar (round 18) — the second centered nav under
  // the carousel on the CREATORS tab only. Contract features derive
  // deterministically per mint via the SAME terminalEntryFromLaunch
  // hashing the board uses (bigRed / goldenHour / tokenizedAgent), so
  // a token reads identically here and on the board. Watchlist reads
  // the REAL useLocalFavorites store.
  const creatorFeatures = useMemo(() => {
    const m = new Map<
      string,
      { bigRed: boolean; goldenHour: boolean; tokenizedAgent: boolean }
    >();
    for (const l of liveFair) {
      const f = terminalEntryFromLaunch(l).features;
      m.set(l.mint, {
        bigRed: f.bigRed,
        goldenHour: f.goldenHour,
        tokenizedAgent: f.tokenizedAgent,
      });
    }
    return m;
  }, [liveFair]);
  const creatorFavorites = useLocalFavorites();
  const visibleQ = useMemo(() => {
    if (isPresaleTab || creatorsFilter === "all") return searchedQ;
    const feat = (mint: string) => creatorFeatures.get(mint);
    switch (creatorsFilter) {
      case "watchlist":
        return searchedQ.filter((l) => creatorFavorites.has(l.mint));
      case "newpairs":
        // Newest launches first (pump.fun "New Pairs" order).
        return [...searchedQ].sort(
          (a, b) =>
            new Date(b.launchedAt).getTime() - new Date(a.launchedAt).getTime()
        );
      case "gainers":
        return searchedQ
          .filter((l) => (l.change24h ?? 0) > 0)
          .sort((a, b) => (b.change24h ?? 0) - (a.change24h ?? 0));
      case "bigred":
        return searchedQ.filter((l) => feat(l.mint)?.bigRed);
      case "golden":
        return searchedQ.filter((l) => feat(l.mint)?.goldenHour);
      case "agent":
        return searchedQ.filter((l) => feat(l.mint)?.tokenizedAgent);
      case "live":
        return searchedQ.filter((l) => Boolean(l.isLive));
      default:
        return searchedQ;
    }
  }, [
    searchedQ,
    isPresaleTab,
    creatorsFilter,
    creatorFeatures,
    creatorFavorites,
  ]);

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
            getTerminalEntryByMint(mint) ?? dexEntryByMint.get(mint) ?? null;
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
    [creatorFavorites.mints, dexEntryByMint, watchLaunchByMint]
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
  const liveSpaces = useMemo(
    () => (anchorLaunch ? buildLiveSpaces(anchorLaunch, liveRooms) : null),
    [anchorLaunch, liveRooms]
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
          if (c === "predictions") {
            handleTabChange("predictions");
            return;
          }
          setTopRailCategory(c);
        }}
      />
    ),
    [topRailCategory, handleTabChange]
  );
  const hideShellBar = Boolean(createOpen || v2Mint || tokenMint);
  const topBarSlots = useMemo<TopBarSlots>(
    () =>
      hideShellBar
        ? { hidden: true }
        : {
            search: liquidityOpen ? poolQuery : searchQuery,
            onSearchChange: liquidityOpen ? setPoolQuery : setSearchQuery,
            searchInputRef: topBarSearchRef,
            watchlist: topBarWatchlist,
            trendingSlot: trendingSlotNode,
            onBoost: () => setBoostsOpen(true),
            ...(liveSpaces
              ? {
                  liveSpacesCount: liveSpaces.totalListeners,
                  onLiveSpaces: () => setSpacesOpen((v) => !v),
                  liveSpacesButtonRef: liveSpacesBtnRef,
                }
              : {}),
            onGoLive: startLiveSpace,
          },
    [
      hideShellBar,
      liquidityOpen,
      poolQuery,
      searchQuery,
      setPoolQuery,
      setSearchQuery,
      topBarWatchlist,
      trendingSlotNode,
      liveSpaces,
      startLiveSpace,
    ]
  );
  useTopBarSlots(topBarSlots);

  /* ── Create mode ───────────────────────────────────────────────── */
  if (createOpen) {
    return (
      <Suspense fallback={null}>
        <LaunchCreateInline
          kind={isPresaleTab ? "PUMP_MAX" : "FAIR_LAUNCH"}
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
  // param and lands back on the DEX screener. Unresolvable mints fall
  // back to the $Bread design fixture rather than a dead end.
  if (v2Mint) {
    return (
      <Suspense fallback={null}>
        <TradeViewV2Preview
          token={v2Entry ? entryToTv2Token(v2Entry) : TV2_DEMO_TOKEN}
        />
      </Suspense>
    );
  }

  /* ── Cold deep-link states (?token set, entry not resolved yet) ── */
  // Rendered while the by-mint fetch is in flight, or when the mint
  // genuinely doesn't exist. Without this gate a real-launch deep link
  // silently fell through to the board.
  if (tokenMint && !activeTokenEntry) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-32 px-6 text-center">
        {deepLinkStatus === "notFound" || deepLinkStatus === "error" ? (
          <>
            <div className="text-white text-base font-extrabold">
              {deepLinkStatus === "notFound"
                ? "Token not found"
                : "Couldn't load this token"}
            </div>
            <div className="text-ink-400 text-sm max-w-sm break-all">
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
    return (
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
      isPredictionsTab={isPredictionsTab}
      onOpenSwap={() => openLiquidity("swap")}
      liquidityMode={liquidityOpen}
      liquidityTab={liquidityTab}
      onLiquidityTabChange={setLiquidityTab}
      onExitLiquidity={() => setLiquidityOpen(false)}
      liquidityControls={liquidityControls}
      liquidityTimeRange={poolTimeRange}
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
          ticker={anchorLaunch.ticker}
          spaces={liveSpaces}
          anchorRef={liveSpacesBtnRef}
          onJoin={(room) => {
            setSpacesOpen(false);
            router.push(room.streamId ? `/streams/${room.streamId}` : "/streams");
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
        <div className="flex h-[calc(100vh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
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
                // Round 15: DEX-tab clicks land on the NEW TradeView V2
                // (?v2= flow) — every other surface keeps ?token=.
                onOpen={openTokenV2}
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
                  <div className="text-sm font-semibold text-ink-200 mb-1">
                    DEX screener coming online
                  </div>
                  <div className="text-xs text-ink-400">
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
      ) : isPredictionsTab ? (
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
        <div className="flex h-[calc(100vh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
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
                autoSuggest={suggestPrediction}
                onSuggestConsumed={() => setSuggestPrediction(false)}
                wide
              />
            </Suspense>
          </div>
        </div>
      ) : activeTab === "perps" ? (
        // Perps (round 16) — perpetual futures. Universal chrome (header +
        // alternating carousel) over a clean placeholder in the DEX tab's
        // empty-state idiom. Content direction TBD by the user.
        <div className="flex h-[calc(100vh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
          {header}
          {/* Round 17: rail-card clicks land on TradeView V2 (the ?v2=
              flow the DEX screener uses) — was the classic ?token= view. */}
          <TerminalRailAlternator
            onOpen={openTokenV2}
            category={topRailCategory}
            presaleEntries={presaleEntries}
          />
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
        </div>
      ) : (
        // Fixed-height flex column so the Terminal header + Top
        // Communities carousel stay pinned while ONLY the Q-card grid
        // scrolls beneath them — matching the board tabs' behaviour.
        <div className="flex h-[calc(100vh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
          {header}
          {/* Round 12: the UNIVERSAL alternating carousel replaces the old
              standalone Dex Boost rail on Creators / Pre-Sales — the same
              Trending⇄Boost cycle as every other tab. */}
          {/* Round 17: rail-card clicks land on TradeView V2 (the ?v2=
              flow the DEX screener uses) — was the classic ?token= view. */}
          <TerminalRailAlternator
            onOpen={openTokenV2}
            category={topRailCategory}
            presaleEntries={presaleEntries}
          />
          {/* Round 18 — Creators-only second nav: centered filter bar
              directly BELOW the carousel, ABOVE the cue cards, in the
              DEX screener's sub-tab strip idiom. */}
          {!isPresaleTab && (
            <CreatorsFilterBar
              value={creatorsFilter}
              onChange={setCreatorsFilter}
            />
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {visibleQ.length === 0 ? (
              <div className="py-16 text-center text-sm text-ink-400">
                {searchQuery
                  ? `No ${isPresaleTab ? "presales" : "launches"} match "${searchQuery}".`
                  : !isPresaleTab && creatorsFilter !== "all"
                    ? creatorsFilter === "watchlist"
                      ? "Nothing starred yet — tap the ☆ on a token to add it."
                      : "Nothing matches this filter right now."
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
                onOpenLaunch={(l) => {
                  setSelectedByTab((prev) => ({ ...prev, [railKey]: l.mint }));
                  openToken(terminalEntryFromLaunch(l));
                }}
              />
            )}
          </div>
        </div>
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
function TerminalHeader({
  activeTab,
  onTabChange,
  isPredictionsTab,
  onOpenSwap,
  liquidityMode,
  liquidityTab,
  onLiquidityTabChange,
  onExitLiquidity,
  liquidityControls,
  liquidityTimeRange = "24h",
}: {
  activeTab: LaunchpadTab;
  onTabChange: (next: LaunchpadTab) => void;
  isPredictionsTab: boolean;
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
  /** Pool time range (parent-owned) — drives the corner Volume pill's
   *  label/multiplier in Swap mode. */
  liquidityTimeRange?: TimeRange;
}) {
  // Round 24: Row 1 (the SigmaTopBar kit) moved to the SHELL — the layout
  // registers its wiring via useTopBarSlots and this header keeps ONLY the
  // centered nav row (+ Swap sub-tabs/controls). The old in-header bar,
  // ⭐ watchlist memos, ⌘K handler and boost-modal mount all live at the
  // layout level now.
  //
  // Round 31 (item 4): r29 gated the TVL/Volume pills behind `@[940px]` —
  // but the Tailwind container-queries plugin is NOT registered in this
  // build (plugins: []), so the variant never matched and the `hidden`
  // base class display:none'd the pills on EVERY tab. Recreate the same
  // "bow out when the main column narrows" intent with viewport gates +
  // live rail state instead. Measured geometry: the widest centered group
  // (the board row with Predictions active) is ~738px, the pill pair is
  // ~198px + breathing room, so the pair clears the group once the main
  // column (viewport − 288px left nav − px-4 − 432px while an override
  // rail is slid out) reaches ~1150px → thresholds 1470px (rail in) /
  // 1900px (rail out). Reading railOpen/rightRail here is what makes the
  // pair bow out the moment the edge toggle slides the rail across.
  const { rightRail: cornerRail, railOpen: cornerRailOpen } =
    useRightRailOverride();
  const railOut = cornerRailOpen && cornerRail != null;
  // Round 31 (item 4): REMOVED on the All Pools / My Positions liquidity
  // sub-tabs — the pool tables carry their own stat strip; the pair stays
  // a constant fixture on Quick Trade / DEX / Swap / the cue-card tabs.
  const showCornerStats = !(liquidityMode && liquidityTab !== "swap");
  return (
    <div
      className={cn(
        "-mx-4 px-4 pt-2 pb-0.5 bg-ink-900",
        // On the Predictions tab the embedded experience has its OWN
        // sticky chrome, so keep this header non-sticky there. z-40 keeps
        // the row (and its dropdowns) above the carousels (z-30 / z-20).
        isPredictionsTab ? "relative z-40" : "sticky top-0 z-40"
      )}
    >

      {/* ── Row 2 — one cohesive CENTERED group on EVERY tab (user,
          2026-07-17): nav tabs · search pill · Trending-Now dropdown +
          gold Σ boost. Swap swaps in its own elements (liquidity
          sub-tabs + controls) but the remaining group stays centered
          the same way. mt-9 (round-6 review): ~30px more breathing room
          under Row 1 — the sticky header block simply grows taller. ── */}
      <div className="relative mt-1 flex items-center justify-center gap-2.5">
        {/* Round 27: the TVL + Volume pills right-pinned on the nav eye
            line (absolute right-0, vertically centered). Each pill is a
            FIXED h-8 (the TabButton height) × w-[96px] block, so the pair
            never moves or resizes when the nav group changes width; at
            1280 the two pills (198px incl. gap) clear the centered group's
            right edge with room to spare. Round 29 (user): rendered on
            EVERY tab — not just Swap — so the row geometry is identical
            across DEX ↔ Swap ↔ board switches (no jump). Round 31: gated
            by VIEWPORT width + live rail state (see showCornerStats /
            railOut above — the r29 container-query gate was inert and hid
            the pills everywhere), and removed on All Pools/My Positions. */}
        {showCornerStats && (
          <div
            className={cn(
              "absolute right-0 top-1/2 hidden -translate-y-1/2",
              railOut ? "min-[1900px]:block" : "min-[1470px]:block"
            )}
          >
            <SwapCornerStats timeRange={liquidityTimeRange} />
          </div>
        )}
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
              <TabButton
                // Round 25 rename: the ⚡ tab reads "Quick Trade" (was
                // "Trenches" — that name moved to the LeftSidebar's
                // Terminal entry). UI label ONLY: the tab key/URL param
                // stays `multidex` and /trenches-preview keeps its route.
                label="Quick Trade"
                icon={
                  <span className="text-[12px] leading-none" aria-hidden>
                    ⚡
                  </span>
                }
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
              <TabButton
                label="Pre-Sales"
                icon={<Flame size={13} />}
                active={activeTab === "presale"}
                onClick={() => onTabChange("presale")}
              />
              <TabButton
                label="Predictions"
                icon={<TrendingUp size={13} />}
                active={activeTab === "predictions"}
                onClick={() => onTabChange("predictions")}
              />
              {/* Perps (round 16) — perpetual futures. Placeholder surface
                  for now; content direction TBD by the user. */}
              <TabButton
                label="Perps"
                icon={<Gauge size={13} />}
                active={activeTab === "perps"}
                onClick={() => onTabChange("perps")}
              />
            </>
          )}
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
    question: `[LIVE ${n + 1}] ${base.question}`,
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

/* ── Creators filter bar (round 18) ──────────────────────────────
 * The Creators tab's SECOND centered nav — directly below the carousel,
 * above the cue-card grid. Visual recipe = the DEX screener's sub-tab
 * strip (rounded-xl ink plate + the green active pill buttons), adapted
 * rather than re-invented. "All" is the default (= the unfiltered
 * grid); "More" is a placeholder dropdown (no extra filters exist yet). */

type CreatorsFilter =
  | "all"
  | "watchlist"
  | "newpairs"
  | "gainers"
  | "bigred"
  | "golden"
  | "agent"
  | "live"
  | "more";

const CREATORS_FILTERS: {
  key: Exclude<CreatorsFilter, "more" | "all">;
  label: string;
  icon: React.ReactNode;
}[] = [
  { key: "watchlist", label: "Watchlist", icon: <Star size={13} /> },
  { key: "newpairs", label: "New Pairs", icon: <Sparkles size={13} /> },
  { key: "gainers", label: "Top Gainers", icon: <TrendingUp size={13} /> },
  { key: "bigred", label: "Big Red", icon: <Target size={13} /> },
  { key: "golden", label: "Golden Hour", icon: <AlarmClock size={13} /> },
  { key: "agent", label: "Agent Tokens", icon: <Bot size={13} /> },
  { key: "live", label: "Live", icon: <Radio size={13} /> },
];

/** Screener-strip button — the exact DexScreener sub-tab recipe
 *  (green active pill, uppercase 11px, raise on hover). */
function CreatorsFilterButton({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "px-3 h-8 rounded-lg text-[11px] uppercase font-extrabold tracking-wider inline-flex items-center gap-1.5 transition-all duration-200 ease-out active:scale-[0.96]",
        active
          ? "bg-green-500 text-black -translate-y-[3px] scale-[1.04]"
          : "text-ink-300 hover:-translate-y-0.5 hover:text-white hover:bg-green-500/10"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function CreatorsFilterBar({
  value,
  onChange,
}: {
  value: CreatorsFilter;
  onChange: (f: CreatorsFilter) => void;
}) {
  // "More" — placeholder dropdown (flagged non-functional: no further
  // filters exist yet; it never changes the grid).
  const [moreOpen, setMoreOpen] = useState(false);
  return (
    <div className="relative z-30 mt-1 mb-2 flex shrink-0 justify-center">
      <div
        role="tablist"
        aria-label="Creator token filters"
        className="inline-flex gap-1 rounded-xl border border-ink-700 bg-ink-800 p-1"
        data-testid="creators-filter-bar"
      >
        <CreatorsFilterButton
          label="All"
          icon={<LayoutGrid size={13} />}
          active={value === "all"}
          onClick={() => onChange("all")}
        />
        {CREATORS_FILTERS.map((f) => (
          <CreatorsFilterButton
            key={f.key}
            label={f.label}
            icon={f.icon}
            active={value === f.key}
            onClick={() => onChange(f.key)}
          />
        ))}
        <div className="relative">
          <CreatorsFilterButton
            label="More"
            // Round 22: vertical dots (was horizontal).
            icon={<EllipsisVertical size={13} />}
            active={moreOpen}
            onClick={() => setMoreOpen((o) => !o)}
          />
          {moreOpen && (
            <>
              <button
                type="button"
                aria-hidden
                tabIndex={-1}
                onClick={() => setMoreOpen(false)}
                className="fixed inset-0 z-40 cursor-default"
              />
              <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[210px] rounded-xl border border-ink-600 bg-ink-800 p-3 shadow-2xl">
                <div className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-400">
                  More filters
                </div>
                <p className="mt-1.5 text-[11.5px] leading-snug text-ink-400">
                  Additional filters land here as the screener grows —
                  nothing extra yet.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Top-rail category dropdown ──────────────────────────────────
 * The "Trending ▾" button next to the search bar. Opening it lists every
 * TRENDING_CATEGORIES signal — including "Trending Now" (blue world / multi-
 * DEX, blue label) and "Trending Sigma" (clean Σ badge) — alongside Top
 * Gainers, Top Volume, Golden Hour, etc. Picking one re-themes + re-ranks
 * the top carousel only. Closes on outside-click or Escape. */
// Round 30 (item 3): exported — For You registers the same dropdown into
// the shell bar's trending slot (it re-themes that page's carousel).
export function TopRailCategoryDropdown({
  value,
  onChange,
}: {
  value: TrendingCategory;
  onChange: (c: TrendingCategory) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const current =
    TRENDING_CATEGORIES.find((c) => c.id === value) ?? TRENDING_CATEGORIES[0];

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

  const CurrentIcon = current.icon;
  // The two "Trending" signals carry a colored label (blue / green); the rest
  // keep the neutral label + accent icon tile, exactly as before.
  const tintCurrent = current.id === "trending" || current.id === "sigma";

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={current.label}
        title={current.label}
        className={cn(
          // Icon-only closed state (round 16, in its top-header home): just
          // the selected category's glyph tile + the ▼ — no text label. The
          // open list keeps icon + name per row. h-10 matches the kit bar's
          // control height.
          "flex items-center gap-1.5 px-2.5 h-10 rounded-lg bg-ink-800 border transition-all duration-200 ease-out",
          open
            ? cn(current.accent.border, current.accent.text)
            : cn(
                "border-ink-700 hover:border-ink-600",
                tintCurrent ? current.accent.text : "text-ink-200 hover:text-white"
              )
        )}
      >
        {current.id === "sigma" ? (
          <SigmaBadge size={20} title={current.label} />
        ) : (
          <span
            className={cn(
              "inline-flex h-5 w-5 items-center justify-center rounded-md border",
              current.accent.border,
              current.accent.bg,
              current.accent.text
            )}
          >
            <CurrentIcon size={12} />
          </span>
        )}
        <ChevronDown
          size={14}
          className={cn(
            "text-ink-400 transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 overflow-hidden rounded-xl border border-ink-700 bg-ink-800 p-1 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]"
        >
          {TRENDING_CATEGORIES.map((c) => {
            const Icon = c.icon;
            const selected = c.id === value;
            const tint = c.id === "trending" || c.id === "sigma";
            return (
              <button
                key={c.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onChange(c.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] font-semibold transition-colors",
                  selected ? "bg-white/[0.06]" : "hover:bg-white/[0.04]"
                )}
              >
                {c.id === "sigma" ? (
                  <SigmaBadge size={22} title={c.label} />
                ) : (
                  <span
                    className={cn(
                      "inline-flex h-6 w-6 items-center justify-center rounded-md border",
                      c.accent.border,
                      c.accent.bg,
                      c.accent.text
                    )}
                  >
                    <Icon size={13} />
                  </span>
                )}
                <span
                  className={cn(
                    "flex-1",
                    tint ? c.accent.text : selected ? "text-white" : "text-ink-200"
                  )}
                >
                  {c.label}
                </span>
                {selected && <Check size={14} className={c.accent.text} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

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
  icon: React.ReactNode;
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
