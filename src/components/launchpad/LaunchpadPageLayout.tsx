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
//   • Sigma Creator → the EXISTING CreatorTokenCard ("Q-card") grid of
//     live fair launches, with the shared right rail. Untouched.
//   • Sigma Pre-Sale → the EXISTING presale Q-card grid, with the shared
//     right rail. Untouched.
//
// STRICT: the Q-cards, presale cards, live modals and token detail views
// are NOT modified here. The dense board + its card are a separate
// surface layered on top.

import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  ChevronDown,
  Droplets,
  Flame,
  Gauge,
  Layers,
  LayoutGrid,
  List,
  Repeat,
  Search,
  SlidersHorizontal,
  TrendingUp,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { useTerminalMode } from "@/components/nav/TerminalModeContext";
import { SigmaCubeWatermark } from "@/components/launchpad/SigmaCubeWatermark";
import { cn } from "@/lib/utils";
// LaunchCreateInline is only rendered in create mode (?create=…), yet it
// statically pulls in the whole Solana stack (launchPipeline → @solana/web3.js
// + @coral-xyz/anchor + wallet adapters). Loading it lazily keeps that large
// module graph OUT of the default Sigma Terminal bundle, which is the single
// biggest contributor to the route's dev compile time / first load.
const LaunchCreateInline = lazy(() =>
  import("./LaunchCreateInline").then((m) => ({ default: m.LaunchCreateInline }))
);
import { CreatorTokenCard } from "./CreatorTokenCard";
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
import { TerminalBoard } from "./TerminalBoard";
import { DexScreener } from "./DexScreener";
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
  TrendingCueRail,
  TRENDING_CATEGORIES,
  type TrendingCategory,
} from "./TrendingCueRail";
import { TrendingCommunitiesRail } from "./TrendingCommunitiesRail";
import { PortfolioPanel } from "./PortfolioPanel";
import {
  getTerminalEntryByMint,
  terminalEntryFromLaunch,
} from "./terminalData";
import type { TerminalEntry, TerminalTab } from "./terminalData";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import {
  CreateCalloutComposer,
  type CalloutSubject,
} from "./CreateCalloutComposer";
import { PriorityFeeModal } from "./PriorityFeeModal";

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
  | "predictions";

const BOARD_TABS: readonly LaunchpadTab[] = ["trending", "dex", "multidex"];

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
}

export function LaunchpadPageLayout({
  fairLaunches,
  presales,
  predictionMarkets = [],
  initialTab = "trending",
  viewer = null,
}: LaunchpadPageLayoutProps) {
  const router = useRouter();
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
  // (Swap / My Positions / Concentrated / Standard) while the Swap view is open.
  // The Swap top-nav tab opens to "swap"; the bottom-bar P&L drawer to
  // "positions"; the DEX water-droplet to "standard".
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
      router.replace(`/launchpad?tab=${next}`, { scroll: false });
    },
    [activeTab, router]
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

  // Open the full-page trading view for a card. Cache the entry for an
  // instant first paint, then push the mint into the URL (push — not
  // replace — so browser-back returns to the board).
  const openToken = useCallback(
    (entry: TerminalEntry) => {
      setEntryCache((prev) => ({ ...prev, [entry.launch.mint]: entry }));
      router.push(`/launchpad?tab=${activeTab}&token=${entry.launch.mint}`, {
        scroll: false,
      });
    },
    [activeTab, router]
  );

  // Back to the board — drops the ?token param.
  const closeToken = useCallback(() => {
    router.push(`/launchpad?tab=${activeTab}`, { scroll: false });
  }, [activeTab, router]);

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

  const launchRailContent = useMemo(
    () => (
      <div className="hidden xl:flex shrink-0 w-[432px] sticky top-0 h-screen p-4 pl-2">
        <SharedLaunchRightRail
          selectedLaunch={selectedLaunch}
          onClearSelection={clearSelection}
          context={isPresaleTab ? "presale" : "launchpad"}
        />
      </div>
    ),
    [selectedLaunch, isPresaleTab, clearSelection]
  );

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
    if (isPredictionsTab && !tokenMint) {
      setWideMode(true);
      return;
    }
    if (onBoardTab || tokenMint) {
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
    railContent,
    setRightRail,
    setWideMode,
  ]);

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

  /* ── Q-card grid (Creator / Pre-Sale) ──────────────────────────── */
  const qCards = isPresaleTab ? presales : fairLaunches;
  const q = searchQuery.trim().toLowerCase();
  const visibleQ = q
    ? qCards.filter(
        (l) =>
          l.ticker.toLowerCase().includes(q) ||
          l.name.toLowerCase().includes(q) ||
          l.mint.toLowerCase().includes(q)
      )
    : qCards;

  // Pool Filter + Search, rendered on the far right of the shared top-nav row
  // in Swap mode. Built here (state lives here) and handed to TerminalHeader as
  // a node — Filter first, then Search. Filter is hidden on the Swap tab (no
  // pool list to filter there); Search stays visible on every tab.
  const liquidityControls = (
    <>
      {/* List / Grid layout toggle — pool-list tabs only. */}
      {(liquidityTab === "all" ||
        liquidityTab === "concentrated" ||
        liquidityTab === "standard") && (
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
      {/* Search flexes to fill the rest of the cluster (it shortens to make room
          for the priority-fee button), stretching LEFT since the cluster is
          pinned right by ml-auto. */}
      <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg bg-ink-800 border border-ink-700 px-3 transition-colors focus-within:border-green-400/55">
        <Search size={14} className="shrink-0 text-ink-500" />
        <input
          type="search"
          value={poolQuery}
          onChange={(e) => setPoolQuery(e.target.value)}
          placeholder={liquidityTab === "swap" ? "Search tokens..." : "Search pools..."}
          aria-label="Search"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
        />
      </div>
    </>
  );

  const header = (
    <TerminalHeader
      activeTab={activeTab}
      onTabChange={handleTabChange}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      isPredictionsTab={isPredictionsTab}
      topRailCategory={topRailCategory}
      onTopRailCategoryChange={setTopRailCategory}
      onOpenLiquidity={() => openLiquidity("all")}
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
      {liquidityOpen ? (
        // Liquidity = Swap mode. It now shares the SAME Sigma Terminal top nav
        // (the header just turns blue and swaps its tabs for the liquidity
        // sub-tabs), then renders the section CHROMELESS below it — no second
        // header / tab bar. The left nav (AppShell) stays put; the DEX tab
        // returns to the board.
        <div className="flex h-[calc(100vh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
          {header}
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
        // Board tabs fill the viewport as a fixed-height flex column so the
        // page never parallax-scrolls: header + pinned trending carousel
        // stay put while the three board columns scroll internally.
        <div className="flex h-[calc(100vh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
          {header}
          <TrendingCueRail
            onOpen={openToken}
            category={topRailCategory}
            presaleEntries={presaleEntries}
          />
          <TrendingCommunitiesRail onOpen={openToken} />
          {activeTab === "dex" ? (
            // Redesigned DEX tab: second nav bar + full-width screener table.
            // The top search bar is context-aware: on the DEX tab its query
            // filters this table (threaded via searchQuery).
            <DexScreener
              searchQuery={searchQuery}
              onOpen={openToken}
              onAddLiquidity={(mint) => {
                // Same deep-link the token-view Add Liquidity uses: opens the
                // liquidity view + auto-pops the Add modal for this token's pool.
                router.push(`/launchpad?tab=${activeTab}&liquidityPool=${mint}`, {
                  scroll: false,
                });
              }}
            />
          ) : (
            <div className="min-h-0 flex-1 pt-2">
              <TerminalBoard
                tab={activeTab as TerminalTab}
                searchQuery={searchQuery}
                onOpen={openToken}
                onFastBuy={(entry) => {
                  // Quick buy — stubbed for mock mints (no server buy path).
                  // eslint-disable-next-line no-console
                  console.info("[Sigma Terminal] Fast buy:", entry.launch.ticker);
                }}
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
          {/* Top Communities stays visible on Predictions (Trending Now is
              hidden here — it's board-tab-only). */}
          <TrendingCommunitiesRail onOpen={openToken} />
          <div className="min-h-0 flex-1 -mx-4 px-4 overflow-y-auto">
            <Suspense fallback={null}>
              <PredictionMarketsPageLayout
                markets={predictionMarkets}
                autoSuggest={suggestPrediction}
                onSuggestConsumed={() => setSuggestPrediction(false)}
                wide
              />
            </Suspense>
          </div>
        </div>
      ) : (
        // Fixed-height flex column so the Terminal header + Top
        // Communities carousel stay pinned while ONLY the Q-card grid
        // scrolls beneath them — matching the board tabs' behaviour.
        <div className="flex h-[calc(100vh-5.5rem)] flex-col lg:h-[calc(100vh-2.5rem)]">
          {header}
          {/* Top Communities stays visible on Sigma Creators / Pre-Sale
              (Trending Now is hidden here — it's board-tab-only). */}
          <TrendingCommunitiesRail onOpen={openToken} />
          <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="py-3 grid grid-cols-2 gap-3 @[820px]:grid-cols-3 @[1180px]:grid-cols-4">
            {visibleQ.length === 0 ? (
              <div className="col-span-full py-16 text-center text-sm text-ink-400">
                {searchQuery
                  ? `No ${isPresaleTab ? "presales" : "launches"} match "${searchQuery}".`
                  : isPresaleTab
                    ? "No active presales. Be the first to start one."
                    : "No launches yet. Be the first to launch one."}
              </div>
            ) : (
              visibleQ.map((l) => {
              const isSelected = l.mint === selectedMint;
              // New rule: clicking a Q-card opens the large expanded token
              // view (TokenTradingView) — the same destination as the board
              // rows — never the live room directly. (It also keeps the
              // right-rail selection in sync for the rail's own preview.)
              const openLaunch = () => {
                setSelectedByTab((prev) => ({ ...prev, [railKey]: l.mint }));
                openToken(terminalEntryFromLaunch(l));
              };
              return (
                <div
                  key={l.mint}
                  role="button"
                  tabIndex={0}
                  onClick={openLaunch}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openLaunch();
                    }
                  }}
                  className={cn(
                    // Borderless, Pump.fun-style card that blends seamlessly
                    // with the page at rest (no surface, no outline). On hover
                    // the whole card — image + every metric below it — lifts
                    // dramatically while a soft surface + deep shadow fade in
                    // for a premium feel. Selection keeps that raised surface
                    // persistently instead of using a border.
                    "w-full block rounded-2xl overflow-hidden transition-all duration-200 ease-out active:scale-[0.99] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70",
                    isSelected
                      ? "-translate-y-1.5 bg-ink-800 shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72)]"
                      : "hover:-translate-y-1.5 hover:bg-ink-800 hover:shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72)]"
                  )}
                >
                  <CreatorTokenCard launch={l} dense />
                </div>
              );
            })
          )}
          </div>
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

function TerminalHeader({
  activeTab,
  onTabChange,
  searchQuery,
  onSearchChange,
  isPredictionsTab,
  topRailCategory,
  onTopRailCategoryChange,
  onOpenLiquidity,
  onOpenSwap,
  liquidityMode,
  liquidityTab,
  onLiquidityTabChange,
  onExitLiquidity,
  liquidityControls,
}: {
  activeTab: LaunchpadTab;
  onTabChange: (next: LaunchpadTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  isPredictionsTab: boolean;
  /** Current top-carousel signal + its setter. The dropdown that drives
   *  these renders only on the board tabs (where Trending Now shows). */
  topRailCategory: TrendingCategory;
  onTopRailCategoryChange: (c: TrendingCategory) => void;
  /** Opens the full-width Liquidity section (DEX tab water-droplet). */
  onOpenLiquidity: () => void;
  /** Opens the Liquidity section defaulted to the Swap interface. */
  onOpenSwap: () => void;
  /** Liquidity (Swap) mode: the header turns blue and swaps its main tabs for
   *  the liquidity sub-tabs (Swap / My Positions / Concentrated / Standard). */
  liquidityMode: boolean;
  liquidityTab: LiquidityTab;
  onLiquidityTabChange: (t: LiquidityTab) => void;
  /** Leave Swap mode and return to the board (the DEX tab). */
  onExitLiquidity: () => void;
  /** Filter + Search controls, rendered on the far right of the nav row in
   *  Swap mode (parent owns the state). */
  liquidityControls?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "-mx-4 px-4 pt-2 pb-2 bg-ink-900",
        // On the Predictions tab the embedded experience has its OWN
        // sticky chrome (category tabs + search), so keep this header
        // non-sticky to avoid two headers fighting for top-0. Every
        // other tab keeps the sticky Terminal header.
        //
        // z-40 keeps the header (and the category dropdown menu it hosts)
        // stacked ABOVE the trending carousels below it (z-30 / z-20) —
        // otherwise the open dropdown would be occluded by the cue cards.
        isPredictionsTab ? "relative z-40" : "sticky top-0 z-40"
      )}
    >
      {/* Single horizontal row — everything sits on the SAME eyeline as
          "TERMINAL": wordmark (left) → tabs (center) → search (right).
          The row never wraps and the search keeps a fixed width + fixed
          position, so the top bar reads identically on every tab and the
          search bar doesn't shift when switching sections. The shortened
          tab labels keep all three blocks comfortably on one line. */}
      <div className="flex items-center">
        {/* Wordmark — the live-modal rotating 3D Sigma cube acts as the
            logo, sized so its box matches the combined height of the
            stacked "SIGMA / TERMINAL" text (two 22px lines at 1.05
            leading ≈ 46px → cube scale ≈ 0.85). It sits immediately to
            the left of the text. Both lines share the same font +
            tracking and are left-aligned, so the "T" of TERMINAL sits
            directly under the "S" of SIGMA. The "E" in TERMINAL is
            swapped for the green Sigma Σ glyph. */}
        <div className="flex items-center gap-2.5 shrink-0">
          {/* SIGMA TERMINAL logo — the cube + Σ glyph stay Sigma green on every
              page (including Swap). */}
          <SigmaCubeWatermark scale={0.85} className="shrink-0" />
          <div className="leading-none">
            <span className="block text-[22px] font-black text-white tracking-[0.22em] leading-[1.05]">
              SIGMA
            </span>
            <span className="block text-[22px] font-black text-white tracking-[0.22em] leading-[1.05]">
              T
              <span className="text-green-400">
                Σ
              </span>
              RMINAL
            </span>
          </div>
        </div>

        {/* Tabs — center group. Comfortable gap after the wordmark
            (ml-8). Nudged down a few px (translate-y) so the pill row
            sits centered on the lower "TERMINAL" line rather than the
            full two-line wordmark's mid-point (which read slightly
            high against TERMINAL). */}
        <div
          role="tablist"
          aria-label="Sigma Terminal sections"
          className="inline-flex p-1 ml-3 translate-y-[12px] rounded-xl bg-ink-800 border border-ink-700 gap-1 shrink-0"
        >
          {liquidityMode ? (
            // Swap mode — the nav adapts: keep DEX (returns to the board) +
            // Swap, then replace the rest with the liquidity sub-tabs. Green
            // like the rest of the app.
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
              {/* Predictions — fully functional, but dressed with a hand-drawn
                  "Coming Soon" doodle treatment: a yellow scribbled cross-out
                  through the label, a curved dashed arrow rising from the
                  top-left, and "Coming Soon" scrawled above in a marker font.
                  Every doodle layer is pointer-events-none + aria-hidden so the
                  underlying tab stays clickable and accessible. */}
              <span className="relative inline-flex">
                <TabButton
                  label="Predictions"
                  icon={<TrendingUp size={13} />}
                  active={activeTab === "predictions"}
                  onClick={() => onTabChange("predictions")}
                />
                <PredictionsComingSoonDoodle />
              </span>
            </>
          )}
        </div>

        {/* Swap mode: Filter + Search pushed to the far right of the nav row,
            on the same eyeline as the tabs (translate-y matches the tab pill
            row). The TVL / Volume bubbles render just below this, in the
            section body. */}
        {liquidityMode && (
          // Width matches the TVL + 24h Volume bubbles below (2 × 280px + 12px
          // gap = 572px) so the Filter + Search cluster lines up with them.
          <div className="ml-auto flex w-[572px] shrink-0 items-center gap-2 translate-y-[12px]">
            {liquidityControls}
          </div>
        )}

        {/* Search — sits just to the right of the tabs (small ml-3 gap)
            on the same eyeline. Its LEFT edge stays pinned next to the
            tabs. On the board tabs (DEX / Quick Trade) it FLEXES to fill
            whatever space is left between the tabs and the trailing
            control cluster (Trending dropdown → Filter → Portfolio),
            capped so it never gets absurdly wide; on the Q-card / Predictions
            tabs (which carry the wider right panel and no trailing cluster)
            it keeps a fixed 312px. `transition-all` animates the change.
            Hidden in Swap mode — the liquidity view owns its own pool search. */}
        {!liquidityMode && (
        <div
          className={cn(
            "ml-2 translate-y-[12px] flex items-center gap-2 px-2.5 h-[42px] rounded-lg bg-ink-800 border border-ink-700 focus-within:border-green-400/55 transition-all duration-200 ease-out",
            isBoardTab(activeTab)
              ? "flex-1 min-w-[64px] max-w-[360px]"
              : // Creators / Pre-Sales / Predictions carry the 432px right
                // panel, which narrows the main column. Stay flexible (NOT a
                // fixed shrink-0 width) so the search reflows within the
                // narrowed column instead of overflowing under that panel —
                // mirroring how the trending carousels make room for the rail.
                "flex-1 min-w-[120px] max-w-[312px]"
          )}
        >
          <Search size={13} className="text-ink-500 shrink-0" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={
              activeTab === "dex"
                ? "Search DEX tokens..."
                : "Search name, ticker, @creator..."
            }
            className="flex-1 min-w-0 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
            aria-label="Search tokens"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
              className="shrink-0 text-ink-500 hover:text-white transition"
            >
              <X size={12} />
            </button>
          )}
        </div>
        )}

        {/* Trailing control cluster — tab-aware. It only appears on the
            board tabs (alongside the Trending carousel) and tailors which
            controls show per tab:
              • DEX          → Trending → Filter → Portfolio → Liquidity
              • Quick Trade  → Trending → Portfolio  (no Filter / Liquidity)
              • Creators / Pre-Sales / Predictions → nothing (cluster hidden)
            The flexible search bar absorbs the freed space so the buttons
            appear / disappear cleanly when switching tabs. Hidden in Swap
            mode (the liquidity view has no board controls). */}
        {!liquidityMode && isBoardTab(activeTab) && (
          <>
            <TopRailCategoryDropdown
              value={topRailCategory}
              onChange={onTopRailCategoryChange}
            />
            {activeTab === "dex" && <TerminalFilterDropdown />}
            <TerminalPortfolioDropdown />
            {activeTab === "dex" && (
              <TerminalLiquidityButton onClick={onOpenLiquidity} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ── Top-rail category dropdown ──────────────────────────────────
 * A compact "Trending Now ▾" button next to the search bar. Opening it
 * lists every TRENDING_CATEGORIES signal; picking one re-themes + re-
 * ranks the top carousel only. Closes on outside-click or Escape. */
function TopRailCategoryDropdown({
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

  return (
    <div ref={wrapRef} className="relative ml-1.5 translate-y-[12px] shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          "flex items-center gap-1.5 px-3 h-[42px] rounded-lg bg-ink-800 border text-[12px] font-bold transition-all duration-200 ease-out",
          open
            ? cn(current.accent.border, current.accent.text)
            : "border-ink-700 text-ink-200 hover:border-ink-600 hover:text-white"
        )}
      >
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
        <span className="whitespace-nowrap">{current.label}</span>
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
                  selected
                    ? "bg-white/[0.06] text-white"
                    : "text-ink-200 hover:bg-white/[0.04] hover:text-white"
                )}
              >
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
                <span className="flex-1">{c.label}</span>
                {selected && (
                  <Check size={14} className={current.accent.text} />
                )}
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
    <div ref={wrapRef} className="relative ml-1.5 translate-y-[12px] shrink-0">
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

/* ── Portfolio dropdown ──────────────────────────────────────────
 * Wallet button + the shared <PortfolioPanel> popover (balance, address,
 * quick actions). The same panel is reused by the left-nav bottom wallet
 * trigger so both surfaces stay identical. */
function TerminalPortfolioDropdown() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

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

  return (
    <div ref={wrapRef} className="relative ml-1.5 translate-y-[12px] shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Portfolio"
        className={cn(
          "flex items-center gap-1.5 px-3 h-[42px] rounded-lg border text-[12px] font-bold transition-all duration-200 ease-out",
          open
            ? "bg-ink-800 border-green-400/55 text-white"
            : "bg-ink-800 border-ink-700 text-ink-200 hover:border-ink-600 hover:text-white"
        )}
      >
        <Wallet size={15} className="text-green-400" />
        <ChevronDown
          size={14}
          className={cn(
            "text-ink-400 transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <PortfolioPanel className="absolute right-0 top-[calc(100%+6px)]" />
      )}
    </div>
  );
}

/* ── Liquidity button (DEX only) ─────────────────────────────────
 * Water-droplet button to the right of Portfolio. Clicking it opens the
 * full-width Liquidity section (Explore Pools / My Positions). */
function TerminalLiquidityButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Liquidity"
      title="Liquidity pools"
      className="ml-1.5 translate-y-[12px] shrink-0 inline-flex items-center justify-center px-3 h-[42px] rounded-lg border border-green-400/40 bg-green-500/10 text-green-200 transition-all duration-200 ease-out hover:-translate-y-px hover:border-green-400/60 hover:bg-green-500/15 hover:text-white"
    >
      <Droplets size={16} className="text-green-300" />
    </button>
  );
}

/* ── "Coming Soon" doodle overlay ───────────────────────────────────
 * A purely decorative hand-drawn treatment layered over the Predictions
 * tab. Three pieces, all absolutely positioned, pointer-events-none and
 * aria-hidden so they never intercept clicks or pollute the a11y tree:
 *   1. A yellow two-pass scribble struck through the label (cross-out).
 *   2. "Coming Soon" scrawled just above the button in a marker font.
 *   3. A curved dashed arrow rising from the top-left of the button and
 *      curving up-and-right to point at the "Coming Soon" text.
 * Yellow (#fde047) throughout to read like a felt-pen scribble on the UI.
 */
const DOODLE_YELLOW = "#fde047";

function PredictionsComingSoonDoodle() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 z-10 select-none"
    >
      {/* 1 — cross-out: a single thin, light-yellow line with only a
            very slight squiggle, spanning the button width and centered
            over the label so "Predictions" stays readable underneath. */}
      <svg
        className="absolute inset-0 h-full w-full overflow-visible"
        viewBox="0 0 138 32"
        preserveAspectRatio="none"
        fill="none"
      >
        <path
          d="M6 17 C 40 14, 70 19, 100 15 S 128 17, 132 16"
          stroke={DOODLE_YELLOW}
          strokeWidth="1.3"
          strokeLinecap="round"
          opacity="0.85"
        />
      </svg>

      {/* 2 — "Coming Soon" scrawl, centered just above the button with a
            small gap, tilted slightly for a hand-written feel. A small,
            simple dashed arrow (→) sits directly to its left, pointing at
            the text. */}
      <span
        className="absolute bottom-full left-1/2 mb-1.5 flex -translate-x-1/2 -rotate-[7deg] items-center gap-1 whitespace-nowrap text-[15px] leading-none text-yellow-300 drop-shadow-[0_1px_0_rgba(0,0,0,0.4)]"
        style={{ fontFamily: "'Permanent Marker', cursive" }}
      >
        {/* small dashed arrow pointing right at the text */}
        <svg
          aria-hidden
          width="16"
          height="9"
          viewBox="0 0 16 9"
          fill="none"
          className="shrink-0"
        >
          <path
            d="M1 4.5 H 12"
            stroke={DOODLE_YELLOW}
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeDasharray="2.5 2.5"
          />
          <path
            d="M11 1.5 L 14.5 4.5 L 11 7.5"
            stroke={DOODLE_YELLOW}
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Coming Soon
      </span>
    </span>
  );
}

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
