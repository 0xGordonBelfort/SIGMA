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
  Check,
  ChevronDown,
  ChevronLeft,
  ClipboardList,
  Flame,
  Gauge,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Repeat,
  Search,
  Mic,
  Plus,
  SlidersHorizontal,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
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
import { SharedLaunchRightRail } from "./SharedLaunchRightRail";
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
import { DexBoostRail } from "./DexBoostRail";
import { TerminalRailAlternator } from "./TerminalRailAlternator";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { PortfolioPanel } from "./PortfolioPanel";
import {
  getTerminalEntryByMint,
  terminalEntryFromLaunch,
} from "./terminalData";
import type {
  TerminalBucket,
  TerminalEntry,
  TerminalTab,
} from "./terminalData";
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
  /** REVIEW-ONLY injection seam: forwarded to TerminalBoard so the
   *  /trenches-preview route can feed the board a deterministic dataset.
   *  Omitted (every real caller) → the board's env-selected mock/live
   *  feed exactly as before. */
  boardColumnsOverride?: Record<TerminalBucket, TerminalEntry[]>;
}

export function LaunchpadPageLayout({
  fairLaunches,
  presales,
  predictionMarkets = [],
  initialTab = "trending",
  viewer = null,
  boardColumnsOverride,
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

  // Open the full-page trading view for a card. Cache the entry for an
  // instant first paint, then push the mint into the URL (push — not
  // replace — so browser-back returns to the board).
  const openToken = useCallback(
    (entry: TerminalEntry) => {
      setEntryCache((prev) => ({ ...prev, [entry.launch.mint]: entry }));
      router.push(`${pathname}?tab=${activeTab}&token=${entry.launch.mint}`, {
        scroll: false,
      });
    },
    [activeTab, router, pathname]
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
      onTopRailCategoryChange={(c) => {
        // Predictions isn't a token-carousel signal — jump to the Predictions
        // tab (its proper rich view) instead of re-theming the rail.
        if (c === "predictions") {
          handleTabChange("predictions");
          return;
        }
        setTopRailCategory(c);
      }}
      onOpenSwap={() => openLiquidity("swap")}
      liquidityMode={liquidityOpen}
      liquidityTab={liquidityTab}
      onLiquidityTabChange={setLiquidityTab}
      onExitLiquidity={() => setLiquidityOpen(false)}
      liquidityControls={liquidityControls}
      anchorLaunch={fairLaunches[0] ?? presales[0] ?? null}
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
          <TerminalRailAlternator
            onOpen={openToken}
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
            DEMO_MODE ? (
              <DexScreener
                searchQuery={searchQuery}
                onOpen={openToken}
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
          {/* Top Communities stays visible on Predictions (Trending Now is
              hidden here — it's board-tab-only). */}
          <DexBoostRail onOpen={openToken} />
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
          <DexBoostRail onOpen={openToken} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {visibleQ.length === 0 ? (
              <div className="py-16 text-center text-sm text-ink-400">
                {searchQuery
                  ? `No ${isPresaleTab ? "presales" : "launches"} match "${searchQuery}".`
                  : isPresaleTab
                    ? "No active presales. Be the first to start one."
                    : "No launches yet. Be the first to launch one."}
              </div>
            ) : (
              // The LOCKED cue-card grid (V15 grammar) — replaces the old
              // dense CreatorTokenCard map. Clicking a tile still opens the
              // large expanded token view (TokenTradingView) — the same
              // destination as the board rows — and keeps the right-rail
              // selection in sync for the rail's own preview.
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
const HEADER_SQUARE_BTN =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-ink-700 bg-ink-800 text-ink-400 transition hover:border-white/20 hover:text-white active:scale-95";

function TerminalHeader({
  activeTab,
  onTabChange,
  searchQuery,
  onSearchChange,
  isPredictionsTab,
  topRailCategory,
  onTopRailCategoryChange,
  onOpenSwap,
  liquidityMode,
  liquidityTab,
  onLiquidityTabChange,
  onExitLiquidity,
  liquidityControls,
  anchorLaunch,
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
  /** Anchor launch for the Live Spaces cluster (the top trending token —
   *  same adapter idea as CommunitiesTopBar). null hides the cluster. */
  anchorLaunch: FakeSigmaLaunch | null;
}) {
  const [boostsOpen, setBoostsOpen] = useState(false);
  // ⌘K / Ctrl+K — focus the search pill (the Terminal's search is a live
  // board filter, so the Communities keycap affordance focuses it here
  // rather than routing to /search).
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div
      className={cn(
        "-mx-4 px-4 pt-2 pb-2 bg-ink-900",
        // On the Predictions tab the embedded experience has its OWN
        // sticky chrome (category tabs + search), so keep this header
        // non-sticky to avoid two headers fighting for top-0. Every
        // other tab keeps the sticky Terminal header.
        //
        // z-40 keeps the header (and the dropdown menus it hosts) stacked
        // ABOVE the trending carousels below it (z-30 / z-20).
        isPredictionsTab ? "relative z-40" : "sticky top-0 z-40"
      )}
    >
      {/* ── Row 1 — the slim trade-page top bar (user reference,
          2026-07-17): ‹ back · SOL-balance dropdown pill · clipboard ·
          … · Live Spaces cluster. The SIGMA TΣRMINAL wordmark is
          removed; the search pill lives in Row 2's centered group. ── */}
      <div className="flex h-14 items-center gap-2.5">
        {/* Back — standard history back (CommunitiesTopBar). */}
        <button
          type="button"
          aria-label="Back"
          onClick={() => window.history.back()}
          className={HEADER_SQUARE_BTN}
        >
          <ChevronLeft size={18} />
        </button>

        {/* SOL balance pill — the old Portfolio wallet button folded in:
            green dot + balance + chevron opens the same PortfolioPanel. */}
        <TerminalPortfolioDropdown />

        {/* Clipboard → the real /bookmarks page (CommunitiesTopBar).
            Hidden in Swap mode with the rest of the board chrome. */}
        {!liquidityMode && (
          <Link
            href="/bookmarks"
            aria-label="Bookmarks"
            title="Bookmarks"
            className={HEADER_SQUARE_BTN}
          >
            <ClipboardList size={16} />
          </Link>
        )}

        {/* Live Spaces cluster — far right (the REAL Communities/trade-view
            composition: useLiveRooms + buildLiveSpaces + drawer + "+"). */}
        {anchorLaunch && (
          <div className="ml-auto shrink-0">
            <TerminalLiveSpaces launch={anchorLaunch} />
          </div>
        )}
      </div>

      {/* ── Row 2 — one cohesive CENTERED group on EVERY tab (user,
          2026-07-17): nav tabs · search pill · Trending-Now dropdown +
          gold Σ boost. Swap swaps in its own elements (liquidity
          sub-tabs + controls) but the remaining group stays centered
          the same way. mt-9 (round-6 review): ~30px more breathing room
          under Row 1 — the sticky header block simply grows taller. ── */}
      <div className="mt-9 flex items-center justify-center gap-2.5">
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
                label="Trenches"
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
            </>
          )}
        </div>

        {/* Swap mode: Filter + Search sit inside the centered group,
            right of the liquidity sub-tabs (parent owns the state). */}
        {liquidityMode && (
          <div className="flex w-[572px] shrink-0 items-center gap-2">
            {liquidityControls}
          </div>
        )}

        {/* Search pill — the middle of the centered group. SAME wiring
            as always: binds searchQuery (live board/Q-grid filter), ⌘K
            focuses, X clears. Fixed width keeps the group cohesive
            (no w-full — it would stretch the group edge-to-edge). */}
        {!liquidityMode && (
          <div className="flex h-[42px] w-[320px] shrink-0 items-center gap-2.5 rounded-xl border border-ink-700 bg-ink-800 px-3 transition hover:border-white/20 focus-within:border-white/20">
            <Search size={15} className="shrink-0 text-ink-400" />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search for coins and users..."
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-400 focus:outline-none"
              aria-label="Search for coins and users"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
                className="shrink-0 text-ink-500 hover:text-white transition"
              >
                <X size={12} />
              </button>
            ) : (
              <span className="flex shrink-0 items-center gap-1">
                <kbd className="rounded border border-ink-600 px-1 text-[11px] text-ink-400">
                  ⌘
                </kbd>
                <kbd className="rounded border border-ink-600 px-1.5 text-[11px] text-ink-400">
                  K
                </kbd>
              </span>
            )}
          </div>
        )}

        {/* Board tabs: Trending-Now category dropdown + gold Σ boost
            button — the right edge of the centered group, identical
            behavior (the Portfolio button lives in Row 1's balance
            pill). */}
        {!liquidityMode && isBoardTab(activeTab) && (
          <div className="flex shrink-0 items-center">
            <TopRailCategoryDropdown
              value={topRailCategory}
              onChange={onTopRailCategoryChange}
            />
            <button
              type="button"
              onClick={() => setBoostsOpen(true)}
              aria-label="Purchase Dex Boosts"
              title="Purchase Dex Boosts"
              className="ml-1.5 inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg transition-transform hover:scale-105 active:scale-95"
            >
              <SigmaBadge
                gold
                size={40}
                title="Purchase Dex Boosts"
                className="shadow-[0_0_16px_-1px_rgba(250,204,21,0.75)]"
              />
            </button>
            <PurchaseDexBoostsModal
              open={boostsOpen}
              onClose={() => setBoostsOpen(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** The REAL Live Spaces cluster (button + pulsing listener badge + drawer +
 *  "+" start) — the same useLiveRooms + buildLiveSpaces + LiveSpacesDrawer
 *  composition CommunitiesTopBar/TokenTradingView mount, anchored on the
 *  Terminal's top launch. */
function TerminalLiveSpaces({ launch }: { launch: FakeSigmaLaunch }) {
  const router = useRouter();
  const live = useLiveRooms(launch.mint, launch.creator);
  const spaces = useMemo(() => buildLiveSpaces(launch, live), [launch, live]);
  const [spacesOpen, setSpacesOpen] = useState(false);
  const liveSpacesBtnRef = useRef<HTMLButtonElement>(null);
  const totalListeners = spaces.totalListeners;
  const hasLiveSpaces = !!spaces.creator || spaces.community.length > 0;

  // "+" → the Create Live Space form pre-filled for the anchor token
  // (same URLSearchParams recipe as TokenTradingView / CommunitiesTopBar).
  const startLiveSpace = () => {
    const params = new URLSearchParams({
      tagMint: launch.mint,
      tagHandle: launch.creator,
      tagTicker: launch.ticker,
    });
    router.push(`/streams/new?${params.toString()}`);
  };

  if (!hasLiveSpaces) return null;

  return (
    <>
      <div className="flex h-11 items-stretch gap-2">
        <div className="relative">
          <button
            ref={liveSpacesBtnRef}
            type="button"
            onClick={() => setSpacesOpen((v) => !v)}
            aria-label={`Live Spaces — ${totalListeners} listening for $${launch.ticker}`}
            title={`${totalListeners} listening in live spaces for $${launch.ticker}`}
            className="relative inline-flex h-full items-center gap-2 whitespace-nowrap rounded-xl border border-ink-700 bg-ink-800 px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={17} className="shrink-0 text-white" />
            <span className="whitespace-nowrap">Live Spaces</span>
          </button>
          {totalListeners > 0 && (
            <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
              <span
                className="absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-60 motion-safe:animate-ping"
                aria-hidden
              />
              <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
                {totalListeners > 999 ? "999+" : totalListeners}
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={startLiveSpace}
          aria-label={`Start a Live Space for $${launch.ticker}`}
          title={`Start a Live Space for $${launch.ticker}`}
          className="inline-flex aspect-square h-full shrink-0 items-center justify-center rounded-xl border border-ink-700 bg-ink-800 text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Plus size={18} />
        </button>
      </div>
      <LiveSpacesDrawer
        open={spacesOpen}
        onClose={() => setSpacesOpen(false)}
        ticker={launch.ticker}
        spaces={spaces}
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
    </>
  );
}


/* ── Top-rail category dropdown ──────────────────────────────────
 * The "Trending ▾" button next to the search bar. Opening it lists every
 * TRENDING_CATEGORIES signal — including "Trending Now" (blue world / multi-
 * DEX, blue label) and "Trending Sigma" (clean Σ badge) — alongside Top
 * Gainers, Top Volume, Golden Hour, etc. Picking one re-themes + re-ranks
 * the top carousel only. Closes on outside-click or Escape. */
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
        className={cn(
          "flex items-center gap-1.5 px-3 h-[42px] rounded-lg bg-ink-800 border text-[12px] font-bold transition-all duration-200 ease-out",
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

/* ── SOL balance dropdown pill ───────────────────────────────────
 * The old Portfolio wallet button, folded into the trade-bar's balance
 * pill (user reference, 2026-07-17): green dot + "12.48 SOL" + chevron.
 * Opens the SAME shared <PortfolioPanel> popover (balance, address, quick
 * actions) the left-nav bottom wallet trigger reuses — nothing lost.
 * 12.48 is the demo balance (the panel itself is demo-backed); a real
 * wallet feed slots into the label without touching the dropdown. */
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
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Portfolio — 12.48 SOL"
        className={cn(
          "flex items-center gap-2 px-3.5 h-11 rounded-xl border text-[13.5px] font-bold tabular-nums transition-all duration-200 ease-out",
          open
            ? "bg-ink-800 border-green-400/55 text-white"
            : "bg-ink-800 border-ink-700 text-white hover:border-white/20"
        )}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full bg-green-400"
          style={{ boxShadow: "0 0 8px rgba(74,222,128,0.8)" }}
          aria-hidden
        />
        12.48 SOL
        <ChevronDown
          size={14}
          className={cn(
            "text-ink-400 transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <PortfolioPanel className="absolute left-0 top-[calc(100%+6px)]" />
      )}
    </div>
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
