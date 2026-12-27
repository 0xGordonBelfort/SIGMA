"use client";

// LiquiditySection — the full-width "Liquidity Pools" view (Phase 1, mock
// data). Opened by the water-droplet button in the DEX header; replaces the
// board area while the left nav + terminal header stay put.
//
// Structure mirrors a Raydium-style pools page (summary stats, tabs/filters,
// a clean table with Pool / Liquidity / 24h Volume / 24h Fees / APR /
// Actions) but is fully re-skinned in Sigma's dark-ink + BLUE aesthetic
// (this mode runs blue, not the terminal's green) with the same "alive"
// hover language as the Q cards (lift + glow).
//
// Two tabs:
//   • Explore Pools  — every graduated-token pool.
//   • My Positions   — only pools the user has staked in, with personal stats.
//
// Add / Remove open a bottom-sheet drawer. Everything is preview-only for now.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  DollarSign,
  Droplets,
  Loader2,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { applySlippage } from "@/lib/solana/dexPoolDecode";
import { NoWalletError, TxError } from "@/lib/solana/useSigma";
import { type LiquidityRepost } from "@/lib/liquidityReposts";
import { PoolEngagementRow, PoolItemMenu } from "./PoolEngagementRow";
import { SigmaCubeWatermark } from "./SigmaCubeWatermark";
import {
  getLiquiditySummary,
  getPositionsSummary,
  getSigmaPools,
  getSigmaPositions,
  MOCK_SOL_USD,
  type SigmaPool,
  type SigmaPosition,
} from "./liquidityMock";
import { feeLabel, lpAprPct } from "@/lib/launchpad/fees";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useLiquidityWatchlist } from "./liquidityWatchlist";
import { SwapPanel } from "./SwapPanel";
import { SwapChartPanel } from "./SwapChartPanel";
import { PoolChartModal } from "./PoolChartModal";
import { useRealSigmaLiquidity } from "./useRealSigmaLiquidity";
import { getConnection } from "@/lib/solanaConfig";
import { toast } from "@/lib/ui/toast";
import { isEvmMintParam } from "@/lib/launchpad/mintParam";

/* ── Formatters ──────────────────────────────────────────────────── */

function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return `$${Math.round(n).toLocaleString()}`;
}
function fmtUsdCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}
function fmtPct(n: number): string {
  return `${n.toFixed(2)}%`;
}

/** Build the For You feed Q-card payload for a pool repost/quote. Shared by
 *  every PoolEngagementRow so reposts and quotes post an identical card. A
 *  quote uses the user's `note` (falling back to a default caption). */
function poolRepostPayload(
  pool: SigmaPool,
  kind: "repost" | "quote" = "repost",
  note?: string
): Omit<LiquidityRepost, "id" | "createdAt"> {
  return {
    poolId: pool.id,
    ticker: pool.ticker,
    quote: pool.quote,
    emoji: pool.emoji,
    imageUrl: pool.imageUrl,
    feeBps: pool.lpFeeBps,
    tvlUsd: pool.tvlUsd,
    apr: pool.apr,
    volume24hUsd: pool.volume24hUsd,
    kind,
    note:
      kind === "quote"
        ? note?.trim() || `Providing liquidity on ${pool.ticker}-${pool.quote} 💧`
        : undefined,
  };
}

/* ── Tabs, chips & filters ───────────────────────────────────────── */

// Liquidity sub-tabs surfaced in the Sigma Terminal top nav when Swap is open.
// "Swap" leads, then the pool views (All Pools / My Positions).
export type LiquidityTab =
  | "swap"
  | "all"
  | "positions";
type MainTab = LiquidityTab;
export const LIQUIDITY_NAV_TABS: {
  key: LiquidityTab;
  label: string;
  icon: ReactNode;
}[] = [
  { key: "swap", label: "Swap", icon: <ArrowLeftRight size={13} /> },
  { key: "all", label: "All Pools", icon: <Droplets size={13} /> },
  { key: "positions", label: "My Positions", icon: <Wallet size={13} /> },
];
const MAIN_TABS = LIQUIDITY_NAV_TABS;

// Secondary filter chips. Pair/asset chips FILTER the list; the two "Top …"
// chips are quick SORT shortcuts.
export type ChipKey = "sol" | "usdc" | "lst" | "stable" | "apr" | "volume";
const FILTER_CHIPS: { key: ChipKey; label: string }[] = [
  { key: "sol", label: "SOL pairs" },
  { key: "usdc", label: "USDC pairs" },
  { key: "lst", label: "LSTs" },
  { key: "stable", label: "Stables" },
  { key: "apr", label: "Top APR" },
  { key: "volume", label: "Top Volume" },
];

// Filter-menu controls.
export type TimeRange = "24h" | "7d" | "30d";
export type SortKey = "volume" | "liquidity" | "apr";
export type SortDir = "desc" | "asc";
// Only 24H has a source: pools carry 24h volume / fees and nothing windowed.
// 7D / 30D stay visible but disabled until a real windowed figure exists —
// they used to multiply the 24h number by 7 / 30 and show it as fact.
const TIME_RANGES: { key: TimeRange; label: string; available: boolean }[] = [
  { key: "24h", label: "24H", available: true },
  { key: "7d", label: "7D", available: false },
  { key: "30d", label: "30D", available: false },
];
/** The range actually shown — an unavailable pick falls back to 24H. */
const resolveRange = (t: TimeRange) =>
  TIME_RANGES.find((r) => r.key === t && r.available) ?? TIME_RANGES[0];
const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "volume", label: "Volume" },
  { key: "liquidity", label: "Liquidity" },
  { key: "apr", label: "Yield / APR" },
];

/* ── Section ─────────────────────────────────────────────────────── */

export function LiquiditySection({
  onClose,
  initialTab = "swap",
  tab: controlledTab,
  onTabChange,
  chromeless = false,
  controls,
  addPoolId,
  onAddPoolConsumed,
  layout = "list",
}: {
  onClose: () => void;
  /** Tab to open on mount — the Swap top-nav tab opens straight to "swap";
   *  the bottom-bar Liquidity P&L drawer opens to "positions". */
  initialTab?: LiquidityTab;
  /** Controlled tab — when provided, the parent's top nav owns the tab state
   *  (the liquidity sub-tabs live in the shared Sigma Terminal header). */
  tab?: LiquidityTab;
  onTabChange?: (t: LiquidityTab) => void;
  /** Hide the in-section branding header + primary tab bar (the Sigma Terminal
   *  top nav provides them); render only the stats + content. */
  chromeless?: boolean;
  /** Controlled search / filter / sort state — when provided (chromeless), the
   *  search + Filter button live in the shared top nav (parent-owned) and this
   *  section just consumes the values to filter the pool list. */
  controls?: {
    query: string;
    chip: ChipKey | null;
    timeRange: TimeRange;
    sortKey: SortKey;
    sortDir: SortDir;
  };
  /** Deep-link: pool id to auto-open the Add Liquidity modal for (from the
   *  feed's "Add Liquidity" repost card). Consumed once on arrival. */
  addPoolId?: string | null;
  onAddPoolConsumed?: () => void;
  /** Pool list layout — "list" (default table) or "grid" (cue cards). */
  layout?: "list" | "grid";
}) {
  // Main category tab (Swap / All Pools / My Positions / Standard).
  const [internalTab, setInternalTab] = useState<MainTab>(
    controlledTab ?? initialTab
  );
  const tab = controlledTab ?? internalTab;
  const setTab = (t: MainTab) => {
    if (onTabChange) onTabChange(t);
    else setInternalTab(t);
  };
  // Search / filter / sort — controlled by the parent in chromeless mode,
  // otherwise owned here (the legacy in-section header still renders them).
  const [internalChip, setInternalChip] = useState<ChipKey | null>(null);
  const [internalQuery, setInternalQuery] = useState("");
  const [internalTimeRange, setInternalTimeRange] = useState<TimeRange>("24h");
  const [internalSortKey, setInternalSortKey] = useState<SortKey>("volume");
  const [internalSortDir, setInternalSortDir] = useState<SortDir>("desc");
  const query = controls?.query ?? internalQuery;
  const chip = controls?.chip ?? internalChip;
  const timeRange = controls?.timeRange ?? internalTimeRange;
  const sortKey = controls?.sortKey ?? internalSortKey;
  const sortDir = controls?.sortDir ?? internalSortDir;
  const [action, setAction] = useState<{
    mode: "add" | "remove";
    pool: SigmaPool;
  } | null>(null);

  // Pool → Swap hand-off: clicking a pool's Swap button jumps to the Swap tab
  // pre-filled with that pair (From = the token, To = its quote) and re-points
  // the chart to it (seeded by the pool's mint).
  const [swapSel, setSwapSel] = useState<{
    from: string;
    to: string;
    chart: { base: string; quote: string; seed: string };
  } | null>(null);
  const handleTradePool = (p: SigmaPool) => {
    setSwapSel({
      from: p.ticker,
      to: p.quote,
      chart: { base: p.ticker, quote: p.quote, seed: p.mint },
    });
    setTab("swap");
  };

  // Pool chart modal (Volume / Liquidity) opened by the per-row chart icon.
  const [chartPool, setChartPool] = useState<SigmaPool | null>(null);

  const showPositions = tab === "positions";
  const showSwap = tab === "swap";
  const range = resolveRange(timeRange);

  // The viewer's demo switch ON → the fixture universe (liquidityMock).
  // OFF → the REAL graduated Sigma DEX pools, read on chain, and the viewer's
  // real LP stakes from /api/portfolio/lp (useRealSigmaLiquidity). An empty
  // real list shows the tables' empty states and "—" stats, never "$0".
  const demo = useDemoMode();
  const { price: sectionSolUsd } = useSolUsd();
  const real = useRealSigmaLiquidity(!demo, sectionSolUsd);
  const demoPools = useMemo(() => getSigmaPools(demo), [demo]);
  const demoPositions = useMemo(() => getSigmaPositions(demo), [demo]);
  const pools = demo ? demoPools : real.pools;
  const positions = demo ? demoPositions : real.positions;
  const hasPools = pools.length > 0;

  // Deep-link arrival: open the Add Liquidity modal for the requested pool.
  // Real data loads asynchronously, so wait for it before deciding; a real
  // mint outside the listed rows is resolved on its own.
  useEffect(() => {
    if (!addPoolId) return;
    if (!demo && !real.loaded) return;
    // `addPoolId` may be a canonical pool id (`${mint}-${feeBps}-${type}`) from
    // the feed deep-link, OR a bare token mint from the token-view Add Liquidity
    // button — match either so both entry points open the right pool's modal.
    const pool = pools.find(
      (p) => p.id === addPoolId || p.mint === addPoolId
    );
    onAddPoolConsumed?.();
    if (pool) {
      setAction({ mode: "add", pool });
      return;
    }
    // An EVM-shaped id (a Robinhood token's droplet Add Liquidity) names a
    // token that exists, but the Sigma DEX runs on Solana only — say that,
    // not "Pool not found." (e2e 28).
    if (isEvmMintParam(addPoolId.split("-")[0])) {
      toast(
        phoneLayoutNow()
          ? "There is no Sigma pool for this coin."
          : "There is no Sigma DEX pool on this token's chain. Sigma DEX liquidity is on Solana only for now."
      );
      return;
    }
    // Not cancelled on cleanup: consuming the deep link (above) clears
    // addPoolId and re-runs this effect, which would drop the answer.
    // A link that opens no pool SAYS why instead of landing on the list in
    // silence (a coin still on its bonding curve, an unknown id).
    void real.resolvePool(addPoolId).then((r) => {
      if (r.pool) {
        // The demo is the fixture universe: a REAL pool never opens inside it.
        if (demo) {
          toast(
            phoneLayoutNow()
              ? `$${r.pool.ticker}'s pool can't be opened right now.`
              : `$${r.pool.ticker}'s pool is not part of the demo. Turn demo mode off to add liquidity.`
          );
          return;
        }
        setAction({ mode: "add", pool: r.pool });
        return;
      }
      const name = r.ticker ? `$${r.ticker}` : "This token";
      toast(
        r.reason === "not-graduated"
          ? `Liquidity opens after ${name} graduates. It is still ${
              r.phase === "presale" ? "in presale" : "on its bonding curve"
            }.`
          : r.reason === "no-pool"
            ? `${name} has no Sigma DEX pool to add liquidity to yet.`
            : r.reason === "dex-off"
              ? "Adding liquidity isn't available on this deployment."
              : r.reason === "unavailable"
                ? "Couldn't load that pool. Try again in a moment."
                : "Pool not found."
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addPoolId, demo, real.loaded]);
  const summary = useMemo(() => getLiquiditySummary(pools), [pools]);
  const posSummary = useMemo(() => getPositionsSummary(positions), [positions]);
  const maxApr = useMemo(() => Math.max(1, ...pools.map((p) => p.apr)), [pools]);

  const q = query.trim().toLowerCase();

  const visiblePools = useMemo(() => {
    let list = [...pools];
    // Chip → pair / asset-class filter.
    if (chip === "sol") list = list.filter((p) => p.quote === "SOL");
    else if (chip === "usdc") list = list.filter((p) => p.quote === "USDC");
    else if (chip === "lst") list = list.filter((p) => p.assetClass === "lst");
    else if (chip === "stable") list = list.filter((p) => p.assetClass === "stable");
    // Search.
    if (q)
      list = list.filter(
        (p) =>
          p.ticker.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)
      );
    // Sort: the "Top …" chips are quick-sort overrides; else the filter menu.
    const effKey: SortKey = chip === "apr" ? "apr" : chip === "volume" ? "volume" : sortKey;
    const effDir: SortDir = chip === "apr" || chip === "volume" ? "desc" : sortDir;
    const val = (p: SigmaPool) =>
      effKey === "volume" ? p.volume24hUsd : effKey === "liquidity" ? p.tvlUsd : p.apr;
    return [...list].sort((a, b) =>
      effDir === "desc" ? val(b) - val(a) : val(a) - val(b)
    );
  }, [pools, chip, q, sortKey, sortDir]);

  const visiblePositions = useMemo(() => {
    if (!q) return positions;
    return positions.filter(
      (p) =>
        p.pool.ticker.toLowerCase().includes(q) ||
        p.pool.name.toLowerCase().includes(q)
    );
  }, [positions, q]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* ── Mode header — branding matches the SIGMA TERMINAL header
          (same container padding, cube scale, gap + wordmark tracking),
          so the blue cube + "LIQUIDITY POOLS" sits in the exact spot the
          SIGMA TΣRMINAL logo occupies on the board. Stat cards + back
          button on the right.
          In `chromeless` mode the shared Sigma Terminal top nav provides the
          branding + tabs, so this whole block is skipped. ──────────── */}
      {!chromeless && (
      <div className="-mx-4 shrink-0 bg-ink-900 px-4 pt-2 pb-2">
        <div className="flex items-center">
          {/* Branding — flush left, identical layout to SIGMA TERMINAL. */}
          <div className="flex shrink-0 items-center gap-2.5">
            <SigmaCubeWatermark scale={0.85} className="shrink-0" />
            <div className="leading-none">
              <span className="block text-[22px] font-black leading-[1.05] tracking-[0.22em] text-[#bbf7d0]">
                LIQUIDITY
              </span>
              <span className="block text-[22px] font-black leading-[1.05] tracking-[0.22em] text-[#86efac]">
                POOLS
              </span>
            </div>
          </div>

          {/* Right: prominent stat cards + back button. */}
          <div className="ml-auto flex shrink-0 items-center gap-3">
            <BigStat label="TVL" value={hasPools ? fmtUsd(summary.tvlUsd) : "—"} />
            <BigStat
              label={`${range.label} Volume`}
              value={hasPools ? fmtUsd(summary.volume24hUsd) : "—"}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to board"
              title="Back to DEX"
              className="ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white"
            >
              <ArrowLeft size={18} />
            </button>
          </div>
        </div>
      </div>
      )}

      {chromeless ? (
        /* Chromeless: the Filter + Search live in the shared top nav (parent-
           owned, far right of the nav row). The TVL / Volume bubbles render
           here (pinned right, below that nav-row cluster) on the pool-list
           tabs only — on the SWAP sub-tab they moved UNDER the chart,
           bottom-right (round-11 review), so the zone right below the nav
           tabs stays clear. The strip is skipped entirely there (no orphan
           gap). They stack vertically when the row is tight (< ~1200px). */
        !showSwap && (
          <div className="flex shrink-0 justify-end px-1 pb-4 pt-2">
            {/* Fixed-width bubbles (280px each, 12px gap = 572px combined) so
                the nav-row control cluster above can match this width exactly —
                wide enough that the full-number values never break out. */}
            <div className="flex flex-col gap-2 min-[1200px]:flex-row min-[1200px]:gap-3">
              <BigStat
                label="TVL"
                value={hasPools ? fmtUsd(summary.tvlUsd) : "—"}
                className="w-[280px]"
              />
              <BigStat
                label={`${range.label} Volume`}
                value={hasPools ? fmtUsd(summary.volume24hUsd) : "—"}
                className="w-[280px]"
              />
            </div>
          </div>
        )
      ) : (
        /* Legacy in-section header: tabs + search + filter on one eyeline. */
        <div className="flex shrink-0 items-center gap-5 px-1 pb-6 pt-5">
          <div
            role="tablist"
            aria-label="Liquidity categories"
            className="inline-flex flex-wrap gap-1 rounded-xl border border-ink-700 bg-ink-800 p-1"
          >
            {MAIN_TABS.map((t) => (
              <ModeTab
                key={t.key}
                label={t.label}
                icon={t.icon}
                active={tab === t.key}
                onClick={() => setTab(t.key)}
              />
            ))}
          </div>
          {!showSwap && (
            <>
              <div className="flex h-10 w-[300px] shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 px-3 transition-colors focus-within:border-[#4ade80]/55">
                <Search size={14} className="shrink-0 text-ink-500" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setInternalQuery(e.target.value)}
                  placeholder="Search pools…"
                  aria-label="Search pools"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
                />
              </div>
              <FilterMenu
                chip={chip}
                onChip={(k) => setInternalChip((cur) => (cur === k ? null : k))}
                timeRange={timeRange}
                onTimeRange={setInternalTimeRange}
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={(k) => {
                  if (k === sortKey)
                    setInternalSortDir((d) => (d === "desc" ? "asc" : "desc"));
                  else {
                    setInternalSortKey(k);
                    setInternalSortDir("desc");
                  }
                }}
              />
            </>
          )}
        </div>
      )}

      {/* ── Personal summary (My Positions only) ────────────────── */}
      {showPositions && positions.length > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-2 px-1">
          <MiniStat label="My Liquidity" value={fmtUsd(posSummary.valueUsd)} />
          <MiniStat
            label="Fees Earned"
            value={fmtUsd(posSummary.feesEarnedUsd)}
            tone="green"
          />
          <MiniStat label="Avg APR" value={fmtPct(posSummary.weightedApr)} tone="green" />
        </div>
      )}

      {/* ── Content: Swap interface · My Positions · Pools table ── */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        {showSwap ? (
          // Raydium-style trade view: the Swap box on the LEFT and a SOL/USDC
          // chart directly to its RIGHT, top-aligned on the same eyeline. Both
          // wear the Sigma dark + green look. The chart hides on narrow screens
          // so the swap box re-centers on its own.
          <div className="flex min-h-full items-start justify-center gap-4 py-6">
            <div className="w-full max-w-[440px] shrink-0">
              <SwapPanel initialFrom={swapSel?.from} initialTo={swapSel?.to} />
            </div>
            <div className="hidden min-w-0 max-w-[880px] flex-1 lg:block">
              {/* Round 13: the r11 under-chart TVL/Volume placement moved
                  back UP — the compact SwapCornerStats now sit top-right in
                  the header's row-2 zone (rendered by TerminalHeader). */}
              <SwapChartPanel height={440} pair={swapSel?.chart} />
            </div>
          </div>
        ) : showPositions ? (
          <PositionsTable
            positions={visiblePositions}
            maxApr={maxApr}
            onAdd={(pool) => setAction({ mode: "add", pool })}
            onRemove={(pool) => setAction({ mode: "remove", pool })}
            onExplore={() => setTab("all")}
            onChart={setChartPool}
          />
        ) : layout === "grid" ? (
          <PoolsGrid
            pools={visiblePools}
            noPoolsYet={!hasPools}
            maxApr={maxApr}
            rangeLabel={range.label}
            onAdd={(pool) => setAction({ mode: "add", pool })}
            onTrade={handleTradePool}
            onChart={setChartPool}
          />
        ) : (
          <PoolsTable
            pools={visiblePools}
            noPoolsYet={!hasPools}
            maxApr={maxApr}
            rangeLabel={range.label}
            onAdd={(pool) => setAction({ mode: "add", pool })}
            onTrade={handleTradePool}
            onChart={setChartPool}
          />
        )}
      </div>

      {action && (
        <LiquidityActionDrawer
          mode={action.mode}
          pool={action.pool}
          onClose={() => setAction(null)}
        />
      )}

      <PoolChartModal pool={chartPool} onClose={() => setChartPool(null)} />
    </div>
  );
}

/* ── Building blocks ─────────────────────────────────────────────── */

function BigStat({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-[78px] flex-col justify-center gap-1 rounded-xl border border-[#4ade80]/20 bg-[#22c55e]/[0.06] px-5 py-2.5 shadow-[0_0_0_1px_rgba(74,222,128,0.05),0_10px_30px_-18px_rgba(74,222,128,0.5)] transition-colors hover:border-[#4ade80]/40",
        className
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#86efac]/80">
        <TrendingUp size={12} className="text-[#86efac]" />
        {label}
      </div>
      <div className="whitespace-nowrap text-[26px] font-black leading-none tabular-nums text-white">
        {value}
      </div>
    </div>
  );
}

/* ── Swap-tab corner stats (round 13) ────────────────────────────
 * Compact TVL + Volume pills for the Terminal header's top-right corner
 * (under the kit bar, right-aligned ABOVE the nav-tabs row, above the
 * carousel). Slim single-line variant of BigStat — same green-glow
 * idiom, compact-notation values so they stay legible at ~1/3 the
 * footprint and never crowd the centered row-2 group, even at 1280. */
function CornerStat({ label, value }: { label: string; value: string }) {
  // Round 27: FIXED footprint — h-8 matches the nav TabButton height and the
  // hard w-[96px] means the pair can sit right-pinned INSIDE row 2 without
  // ever shifting when the swap-mode nav buttons change width. Label stacks
  // over the value (two tight lines) so both pills stay narrow enough to
  // clear the centered nav group even at 1280.
  return (
    <div className="flex h-8 w-[96px] shrink-0 flex-col items-start justify-center gap-[3px] overflow-hidden rounded-lg border border-[#4ade80]/20 bg-[#22c55e]/[0.06] px-2.5 shadow-[0_0_0_1px_rgba(74,222,128,0.05),0_10px_30px_-18px_rgba(74,222,128,0.5)] transition-colors hover:border-[#4ade80]/40">
      <span className="flex items-center gap-1 whitespace-nowrap text-[8px] font-bold uppercase leading-none tracking-wide text-[#86efac]/80">
        <TrendingUp size={9} className="shrink-0 text-[#86efac]" />
        {label}
      </span>
      <span className="whitespace-nowrap text-[12.5px] font-black leading-none tabular-nums text-white">
        {value}
      </span>
    </div>
  );
}

/** The TVL + Volume pair, computed from the SAME pools source + time
 *  range the Liquidity section itself uses. Rendered by TerminalHeader
 *  (Swap mode only) in the row-2 zone's top-right corner. */
export function SwapCornerStats({ timeRange }: { timeRange: TimeRange }) {
  const demo = useDemoMode();
  const pools = useMemo(() => getSigmaPools(demo), [demo]);
  const summary = useMemo(() => getLiquiditySummary(pools), [pools]);
  const range = resolveRange(timeRange);
  // No pools (fixtures are demo-only) → "—", never a "$0" headline.
  const hasPools = pools.length > 0;
  return (
    <div className="flex items-center gap-1.5" data-testid="swap-corner-stats">
      <CornerStat label="TVL" value={hasPools ? fmtUsdCompact(summary.tvlUsd) : "—"} />
      <CornerStat
        label={`${range.label} Volume`}
        value={hasPools ? fmtUsdCompact(summary.volume24hUsd) : "—"}
      />
    </div>
  );
}

function MiniStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "green";
}) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-ink-800 px-3 py-2">
      <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 text-[15px] font-extrabold tabular-nums",
          tone === "green" ? "text-[#86efac]" : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

// Mode tab — identical style to the Terminal's DEX tabs (TabButton), blue
// tone, so Explore Pools / My Positions read as first-class section tabs.
function ModeTab({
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
        "px-3 h-8 rounded-lg text-[11px] uppercase font-extrabold tracking-wider inline-flex items-center gap-1.5 border transition-all duration-150 ease-out active:scale-[0.96]",
        active
          ? "bg-[#22c55e] text-white border-[#4ade80]/60 -translate-y-px"
          : "border-transparent text-ink-300 hover:-translate-y-px hover:bg-[#22c55e]/15 hover:text-white hover:border-[#4ade80]/50 hover:shadow-[0_8px_22px_-12px_rgba(74,222,128,0.8)]"
      )}
      style={active ? { boxShadow: "0 10px 28px -12px rgba(74,222,128,0.7)" } : undefined}
    >
      {icon}
      {label}
    </button>
  );
}

/** Secondary filter pill — rounded chip, Sigma-blue when active. */
function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-full border px-3 py-1.5 text-[11px] font-bold transition-all duration-150 ease-out active:scale-[0.97]",
        active
          ? "border-[#4ade80]/60 bg-[#22c55e]/15 text-[#bbf7d0]"
          : "border-ink-700 bg-ink-800 text-ink-300 hover:border-[#4ade80]/40 hover:text-white"
      )}
    >
      {label}
    </button>
  );
}

/** Filter menu (the sliders icon) — time range + sort-by controls with a
 *  per-key Desc/Asc direction. Exported so the shared Sigma Terminal top nav
 *  can render it on the right of the nav row in Swap mode (the section itself
 *  stays chromeless). */
export function FilterMenu({
  chip,
  onChip,
  timeRange,
  onTimeRange,
  sortKey,
  sortDir,
  onSort,
  disabled = false,
}: {
  chip: ChipKey | null;
  onChip: (k: ChipKey) => void;
  timeRange: TimeRange;
  onTimeRange: (t: TimeRange) => void;
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (k: SortKey) => void;
  /** Greyed-out, non-interactive (e.g. on the Swap tab where there's no pool
   *  list to filter). */
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => !disabled && setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open && !disabled}
        aria-label="Filters"
        title={disabled ? "Filters (not available on Swap)" : "Filters"}
        className={cn(
          "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors",
          disabled
            ? "cursor-not-allowed border-ink-800 bg-ink-800/60 text-ink-600"
            : open
              ? "border-[#4ade80]/55 bg-[#22c55e]/15 text-[#86efac]"
              : "border-ink-700 bg-ink-800 text-ink-300 hover:border-[#4ade80]/45 hover:text-white"
        )}
      >
        <SlidersHorizontal size={16} />
        {chip && !disabled && (
          <span
            aria-hidden
            className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#4ade80] ring-2 ring-ink-800"
          />
        )}
      </button>
      {open && !disabled && (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-2 w-64 rounded-xl border border-ink-700 bg-ink-800 p-3 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]"
        >
          {/* Filter by — the pair / asset / quick-sort chips */}
          <div className="mb-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[9.5px] font-bold uppercase tracking-wider text-ink-500">
                Filter by
              </span>
              {chip && (
                <button
                  type="button"
                  onClick={() => onChip(chip)}
                  className="text-[10px] font-bold text-ink-400 transition hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FILTER_CHIPS.map((c) => (
                <FilterChip
                  key={c.key}
                  label={c.label}
                  active={chip === c.key}
                  onClick={() => onChip(c.key)}
                />
              ))}
            </div>
          </div>

          {/* Time range */}
          <div className="mb-3">
            <div className="mb-1.5 text-[9.5px] font-bold uppercase tracking-wider text-ink-500">
              Time range
            </div>
            <div className="inline-flex w-full rounded-lg border border-ink-700 bg-ink-900 p-0.5">
              {TIME_RANGES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => r.available && onTimeRange(r.key)}
                  disabled={!r.available}
                  title={r.available ? undefined : `${r.label} volume isn't tracked yet — 24H only`}
                  className={cn(
                    "flex-1 rounded-md px-2 py-1.5 text-[11px] font-bold transition",
                    !r.available
                      ? "cursor-not-allowed text-ink-600"
                      : resolveRange(timeRange).key === r.key
                        ? "bg-[#22c55e] text-white"
                        : "text-ink-300 hover:text-white"
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {/* Sort by */}
          <div>
            <div className="mb-1.5 text-[9.5px] font-bold uppercase tracking-wider text-ink-500">
              Sort by
            </div>
            <div className="space-y-1">
              {SORT_OPTIONS.map((o) => {
                // A "Top …" chip is a quick-sort override: while one is on,
                // the list is sorted by it (desc), so that is what shows as
                // active here. Picking a sort hands control back to the menu
                // by clearing the chip (onChip toggles the same key off).
                const override: SortKey | null =
                  chip === "apr" ? "apr" : chip === "volume" ? "volume" : null;
                const active = (override ?? sortKey) === o.key;
                const dir: SortDir = override ? "desc" : sortDir;
                return (
                  <button
                    key={o.key}
                    type="button"
                    onClick={() => {
                      if (override && chip) {
                        // Land on exactly what the menu showed: o.key, Desc.
                        // onSort sets a new key to desc and toggles the
                        // current one, so a stored asc needs one toggle.
                        onChip(chip);
                        if (o.key !== sortKey || sortDir === "asc") onSort(o.key);
                        return;
                      }
                      onSort(o.key);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px] font-bold transition",
                      active
                        ? "border-[#4ade80]/45 bg-[#22c55e]/10 text-[#bbf7d0]"
                        : "border-ink-700 bg-ink-900 text-ink-200 hover:border-[#4ade80]/30 hover:text-white"
                    )}
                  >
                    <span>{o.label}</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-ink-400">
                      {active ? (
                        <>
                          {dir === "desc" ? "Desc" : "Asc"}
                          {dir === "desc" ? (
                            <ArrowDown size={12} className="text-[#86efac]" />
                          ) : (
                            <ArrowUp size={12} className="text-[#86efac]" />
                          )}
                        </>
                      ) : (
                        <ArrowDown size={12} className="text-ink-600" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PairAvatars({ pool, size = 8 }: { pool: SigmaPool; size?: 8 | 9 }) {
  // 20% larger than the prior 32px / 36px footprints (no overlaid badge now —
  // the fee/quote chip lives under the pool name in PoolCell instead).
  // Identical footprint for every avatar — emoji and graphic alike. Emoji
  // glyphs are sized to fill the same box so no avatar looks smaller.
  const dim =
    size === 9
      ? "h-[43px] w-[43px] text-[26px]"
      : "h-[38px] w-[38px] text-[23px]";
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-900 ring-1 ring-inset ring-white/10 leading-none",
        dim
      )}
    >
      {pool.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={pool.imageUrl}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ) : (
        <span aria-hidden className="leading-none">
          {pool.emoji}
        </span>
      )}
    </span>
  );
}

/** Quote-token symbol shown to the right of the fee chip. SOL → the Solana
 *  ◎ mark; USDC → the USDC $ mark. */
function QuoteSymbol({ quote }: { quote: SigmaPool["quote"] }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border border-[#4ade80]/40 bg-[#22c55e]/10 px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#86efac]"
      title={quote}
    >
      {quote === "USDC" ? (
        <DollarSign size={11} strokeWidth={2.75} />
      ) : (
        <span aria-hidden className="text-[11px] font-black">
          ◎
        </span>
      )}
      {quote}
    </span>
  );
}

/** Blue teardrop + LP-fee chip — the LP's share of every trade, from the
 *  master revenue model (0.20%, the same at both DEX tiers). */
function PoolFeeBadge({ pool }: { pool: SigmaPool }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border border-[#4ade80]/40 bg-[#22c55e]/10 px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#86efac]"
      title={`LP fee — your share of the ${feeLabel(pool.dexFeeBps)} DEX trade fee`}
    >
      <Droplets size={11} strokeWidth={2.5} />
      {feeLabel(pool.lpFeeBps)}
    </span>
  );
}

function PoolCell({ pool }: { pool: SigmaPool }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {/* Favorite star — pinned to the far left, beside the pool avatars. */}
      <StarToggle poolId={pool.id} />
      <PairAvatars pool={pool} />
      <div className="min-w-0">
        <div className="truncate text-[13.5px] font-extrabold text-white">
          {pool.ticker}-{pool.quote}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <PoolFeeBadge pool={pool} />
          <QuoteSymbol quote={pool.quote} />
        </div>
      </div>
    </div>
  );
}

function AprCell({ apr, maxApr }: { apr: number; maxApr: number }) {
  const w = Math.max(6, Math.min(100, (apr / maxApr) * 100));
  return (
    <div className="min-w-0">
      <div className="truncate text-[14px] font-extrabold tabular-nums text-[#86efac]">
        {fmtPct(apr)}
      </div>
      <div className="mt-1 h-1 w-full max-w-[120px] overflow-hidden rounded-full bg-ink-700">
        <div
          className="h-full rounded-full"
          style={{
            width: `${w}%`,
            background: "linear-gradient(90deg, #4ade80, #86efac)",
          }}
        />
      </div>
    </div>
  );
}

function IconTile({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-[#4ade80]/45 hover:bg-ink-700 hover:text-white"
    >
      {icon}
    </button>
  );
}

/** Star toggle that adds/removes a pool from the user's Liquidity watchlist
 *  (surfaced in the bottom-bar Watchlist drawer → "Liquidity Pools" tab). */
function StarToggle({ poolId }: { poolId: string }) {
  const { isStarred, toggle } = useLiquidityWatchlist();
  const on = isStarred(poolId);
  return (
    <button
      type="button"
      onClick={() => toggle(poolId)}
      aria-pressed={on}
      aria-label={on ? "Remove from watchlist" : "Add to watchlist"}
      title={on ? "In your Liquidity watchlist" : "Star this pool"}
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition",
        on
          ? "border-[#4ade80]/55 bg-[#22c55e]/15 text-[#86efac]"
          : "border-ink-700 bg-ink-800 text-ink-400 hover:border-[#4ade80]/45 hover:text-[#86efac]"
      )}
    >
      <Star size={13} fill={on ? "currentColor" : "none"} />
    </button>
  );
}

function GreenButton({
  children,
  onClick,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-lg bg-[#22c55e] px-3 text-[12px] font-bold text-white transition hover:bg-[#4ade80] active:scale-95",
        className
      )}
    >
      {children}
    </button>
  );
}

function RowShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="group/row rounded-xl border border-white/[0.06] bg-ink-800 px-3 py-2.5 transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-white/15 hover:bg-ink-700/70 hover:shadow-[0_14px_30px_-16px_rgba(0,0,0,0.75),0_0_0_1px_rgba(74,222,128,0.10)]">
      {children}
    </div>
  );
}

/* ── Explore Pools table ─────────────────────────────────────────── */

// The trailing actions column is a FIXED width (not `auto`) so the header row
// and each data row — which are separate grids — resolve identical column
// widths. With `auto`, the header's short "Actions" label and the rows' wide
// button cluster produced different column sizes, knocking the numeric headers
// out of alignment over their data.
// Every flexible column also has a FIXED floor (not the content's min-content),
// so on a narrow screen every row bottoms out at the same width and the
// columns stay aligned; the table wrapper (min-w-min) then grows to that width
// so each row's card spans its whole grid when the pane scrolls sideways. The
// floors sit at typical figure widths (the grid's minimum is no wider than the
// old content-sized one); a longer figure truncates inside its cell rather
// than pushing its row out of line.
const EXPLORE_GRID =
  "grid grid-cols-[minmax(150px,1.5fr)_minmax(80px,1fr)_minmax(80px,1fr)_minmax(64px,0.8fr)_minmax(64px,1.1fr)_280px] items-center gap-3";

function PoolsTable({
  pools,
  noPoolsYet = false,
  maxApr,
  rangeLabel,
  onAdd,
  onTrade,
  onChart,
}: {
  pools: SigmaPool[];
  /** True when there are no pools at all (not just none matching) — the
   *  empty copy then says so instead of blaming the filters. */
  noPoolsYet?: boolean;
  maxApr: number;
  /** "24h" / "7d" / "30d" — drives the volume + fees column headers. */
  rangeLabel: string;
  onAdd: (pool: SigmaPool) => void;
  /** Jump to the Swap tab pre-filled with this pool's pair. */
  onTrade: (pool: SigmaPool) => void;
  /** Open the Volume / Liquidity chart modal for this pool. */
  onChart: (pool: SigmaPool) => void;
}) {
  return (
    <div className="min-w-min space-y-1.5">
      <div
        className={cn(
          EXPLORE_GRID,
          "px-3 pb-1 text-[9.5px] font-bold uppercase tracking-wider text-ink-500"
        )}
      >
        <span>Pool</span>
        <span className="text-right">Liquidity</span>
        <span className="text-right">{rangeLabel} Volume</span>
        <span className="text-right">{rangeLabel} Fees</span>
        <span>APR</span>
        <span className="text-right">Actions</span>
      </div>
      {pools.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 py-10 text-center text-[12px] text-ink-500">
          {noPoolsYet ? "No pools yet." : "No pools match your filters."}
        </div>
      ) : (
        pools.map((p) => (
          <RowShell key={p.id}>
            <div className={EXPLORE_GRID}>
              <PoolCell pool={p} />
              <span className="min-w-0 truncate text-right text-[13px] font-bold tabular-nums text-white">
                {fmtUsd(p.tvlUsd)}
              </span>
              <span className="min-w-0 truncate text-right text-[13px] font-bold tabular-nums text-ink-100">
                {fmtUsd(p.volume24hUsd)}
              </span>
              <span className="min-w-0 truncate text-right text-[13px] font-bold tabular-nums text-ink-100">
                {fmtUsd(p.fees24hUsd)}
              </span>
              <AprCell apr={p.apr} maxApr={maxApr} />
              <div className="flex items-center justify-end gap-1.5">
                <PoolEngagementRow
                  poolId={p.id}
                  buildRepost={(kind, note) => poolRepostPayload(p, kind, note)}
                />
                <span className="mx-0.5 h-5 w-px bg-white/10" aria-hidden />
                <IconTile
                  icon={<Activity size={13} />}
                  label="Chart"
                  onClick={() => onChart(p)}
                />
                <IconTile
                  icon={<ArrowLeftRight size={13} />}
                  label="Swap"
                  onClick={() => onTrade(p)}
                />
                <GreenButton onClick={() => onAdd(p)}>
                  <Plus size={13} /> Add
                </GreenButton>
                {/* Round 36: THE standard ⋮ (six options), right of ＋ —
                    replaces the repost mini-menu. */}
                <PoolItemMenu
                  poolId={p.id}
                  label={`$${p.ticker}-${p.quote} pool`}
                  buildRepost={(kind, note) => poolRepostPayload(p, kind, note)}
                />
              </div>
            </div>
          </RowShell>
        ))
      )}
    </div>
  );
}

/* ── Explore Pools grid (cue cards) ──────────────────────────────── */

/** Small stat box inside a pool cue card. */
function GridStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/[0.05] bg-ink-900/60 px-2.5 py-1.5">
      <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div className="mt-0.5 text-[13px] font-extrabold tabular-nums text-white">
        {value}
      </div>
    </div>
  );
}

/** A single pool rendered as a Q-card (grid view) — mirrors the launchpad
 *  CreatorTokenCard layout: the pool graphic is the hero up top, with all the
 *  info (name, badges, metrics) below it and the actions pinned to the bottom.
 *  Same dark surface + hover-lift aesthetic + sigma-green accents. */
function PoolCueCard({
  pool,
  maxApr,
  rangeLabel,
  onAdd,
  onTrade,
  onChart,
}: {
  pool: SigmaPool;
  maxApr: number;
  rangeLabel: string;
  onAdd: (pool: SigmaPool) => void;
  onTrade: (pool: SigmaPool) => void;
  onChart: (pool: SigmaPool) => void;
}) {
  return (
    <div className="group/card flex h-full flex-col gap-2.5 rounded-2xl border border-white/[0.06] bg-ink-800 p-2.5 transition-all duration-200 ease-out hover:-translate-y-1.5 hover:border-white/15 hover:bg-ink-700/70 hover:shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72),0_0_0_1px_rgba(74,222,128,0.10)]">
      {/* ── Graphic (hero, top) ── */}
      <div className="relative w-full shrink-0 overflow-hidden rounded-xl bg-ink-950 ring-1 ring-inset ring-white/5 aspect-square">
        {pool.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={pool.imageUrl}
            alt=""
            aria-hidden
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover/card:scale-[1.04]"
          />
        ) : (
          <span
            className="absolute inset-0 flex items-center justify-center leading-none"
            style={{ fontSize: 64 }}
            aria-hidden
          >
            {pool.emoji}
          </span>
        )}
        {/* hover wash */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 to-transparent opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
        />
        {/* LP-fee pill (top-left) */}
        <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-bold text-[#86efac] backdrop-blur-sm">
          <Droplets size={10} strokeWidth={2.5} />
          {feeLabel(pool.lpFeeBps)}
        </span>
        {/* star (top-right) */}
        <div className="absolute right-1.5 top-1.5">
          <StarToggle poolId={pool.id} />
        </div>
        {/* quote-token chip (bottom-right) — conveys the pair */}
        <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
          {pool.quote === "USDC" ? (
            <DollarSign size={10} strokeWidth={2.75} />
          ) : (
            <span aria-hidden className="text-[11px] font-black">
              ◎
            </span>
          )}
          {pool.quote}
        </span>
      </div>

      {/* ── Info (below graphic) ── */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <h3 className="min-w-0 truncate text-[14px] font-extrabold leading-tight text-white">
          {pool.ticker}-{pool.quote}
        </h3>

        {/* metrics: TVL · Volume · Fees · APR */}
        <div className="grid grid-cols-2 gap-1.5">
          <GridStat label="TVL" value={fmtUsd(pool.tvlUsd)} />
          <GridStat
            label={`${rangeLabel} Vol`}
            value={fmtUsd(pool.volume24hUsd)}
          />
          <GridStat
            label={`${rangeLabel} Fees`}
            value={fmtUsd(pool.fees24hUsd)}
          />
          <div className="rounded-xl border border-white/[0.05] bg-ink-900/60 px-2.5 py-1.5">
            <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
              APR
            </div>
            <AprCell apr={pool.apr} maxApr={maxApr} />
          </div>
        </div>
      </div>

      {/* ── Actions (bottom): ♥ ◆ ⇄ metrics, tools, ＋ Add, then the
          standard ⋮ (round 36 — replaces the repost mini-menu). ── */}
      <div className="flex items-center gap-1.5">
        <PoolEngagementRow
          poolId={pool.id}
          buildRepost={(kind, note) => poolRepostPayload(pool, kind, note)}
        />
        <IconTile
          icon={<Activity size={13} />}
          label="Chart"
          onClick={() => onChart(pool)}
        />
        <IconTile
          icon={<ArrowLeftRight size={13} />}
          label="Swap"
          onClick={() => onTrade(pool)}
        />
        <GreenButton
          onClick={() => onAdd(pool)}
          className="flex-1 justify-center"
        >
          <Plus size={13} /> Add
        </GreenButton>
        <PoolItemMenu
          poolId={pool.id}
          label={`$${pool.ticker}-${pool.quote} pool`}
          buildRepost={(kind, note) => poolRepostPayload(pool, kind, note)}
        />
      </div>
    </div>
  );
}

function PoolsGrid({
  pools,
  noPoolsYet = false,
  maxApr,
  rangeLabel,
  onAdd,
  onTrade,
  onChart,
}: {
  pools: SigmaPool[];
  /** Same as PoolsTable's: no pools at all, not just none matching. */
  noPoolsYet?: boolean;
  maxApr: number;
  rangeLabel: string;
  onAdd: (pool: SigmaPool) => void;
  onTrade: (pool: SigmaPool) => void;
  onChart: (pool: SigmaPool) => void;
}) {
  if (pools.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-white/10 py-10 text-center text-[12px] text-ink-500">
        {noPoolsYet ? "No pools yet." : "No pools match your filters."}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 pb-2 md:grid-cols-3 xl:grid-cols-4">
      {pools.map((p) => (
        <PoolCueCard
          key={p.id}
          pool={p}
          maxApr={maxApr}
          rangeLabel={rangeLabel}
          onAdd={onAdd}
          onTrade={onTrade}
          onChart={onChart}
        />
      ))}
    </div>
  );
}

/* ── My Positions table ──────────────────────────────────────────── */

const POSITIONS_GRID =
  "grid grid-cols-[minmax(150px,1.4fr)_1fr_1fr_0.9fr_0.8fr_156px] items-center gap-3";

function PositionsTable({
  positions,
  maxApr,
  onAdd,
  onRemove,
  onExplore,
  onChart,
}: {
  positions: SigmaPosition[];
  maxApr: number;
  onAdd: (pool: SigmaPool) => void;
  onRemove: (pool: SigmaPool) => void;
  onExplore: () => void;
  /** Open the Volume / Liquidity chart modal for this position's pool. */
  onChart: (pool: SigmaPool) => void;
}) {
  if (positions.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-white/10 py-14 text-center">
        <div className="text-[13px] font-bold text-white">No liquidity positions yet</div>
        <div className="mt-1 text-[12px] text-ink-400">
          Provide liquidity to a pool to start earning a share of trading fees.
        </div>
        <button
          type="button"
          onClick={onExplore}
          className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#22c55e] px-4 text-[12.5px] font-bold text-white transition hover:bg-[#4ade80]"
        >
          <Droplets size={14} /> Browse Pools
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div
        className={cn(
          POSITIONS_GRID,
          "px-3 pb-1 text-[9.5px] font-bold uppercase tracking-wider text-ink-500"
        )}
      >
        <span>Pool</span>
        <span className="text-right">My Liquidity</span>
        <span className="text-right">Fees Earned</span>
        <span className="text-right">P&amp;L</span>
        <span>APR</span>
        <span className="text-right">Actions</span>
      </div>
      {positions.map((pos) => {
        const up = pos.pnlUsd >= 0;
        return (
          <RowShell key={pos.pool.id}>
            <div className={POSITIONS_GRID}>
              <PoolCell pool={pos.pool} />
              <div className="flex flex-col items-end">
                <div className="text-[13px] font-bold tabular-nums text-white">
                  {fmtUsd(pos.myValueUsd)}
                </div>
                <div className="text-[10px] text-ink-500">
                  {pos.sharePct.toFixed(2)}% share
                </div>
              </div>
              <span className="text-right text-[13px] font-bold tabular-nums text-[#86efac]">
                {fmtUsd(pos.feesEarnedUsd)}
              </span>
              <span
                className={cn(
                  "text-right text-[13px] font-bold tabular-nums",
                  up ? "text-[#4ade80]" : "text-rose-400"
                )}
              >
                {up ? "+" : "−"}
                {fmtUsd(Math.abs(pos.pnlUsd)).slice(1)}
              </span>
              <AprCell apr={pos.apr} maxApr={maxApr} />
              <div className="flex items-center justify-end gap-1.5">
                <IconTile
                  icon={<Activity size={13} />}
                  label="Chart"
                  onClick={() => onChart(pos.pool)}
                />
                <IconTile
                  icon={<Minus size={13} />}
                  label="Remove liquidity"
                  onClick={() => onRemove(pos.pool)}
                />
                <GreenButton onClick={() => onAdd(pos.pool)}>
                  <Plus size={13} /> Add
                </GreenButton>
              </div>
            </div>
          </RowShell>
        );
      })}
    </div>
  );
}

/* ── Add / Remove drawer (bottom sheet, preview-only) ────────────── */

// Slippage tolerance applied to the on-chain LP min-outs. Matches the swap
// path's default in useSigmaDex and the +1% ratio-drift buffer used on
// max_token_in below, so both legs of a deposit tolerate the same drift.
const LP_SLIPPAGE_PCT = 1;

function LiquidityActionDrawer({
  mode,
  pool,
  onClose,
}: {
  mode: "add" | "remove";
  pool: SigmaPool;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(mode === "add" ? "" : "50");
  const [done, setDone] = useState(false);
  const dex = useSigmaDex();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const { price: liveSolUsd } = useSolUsd();
  const solUsd = liveSolUsd ?? MOCK_SOL_USD;
  const isAdd = mode === "add";

  // ── LP economics — single source of truth: fees.ts ───────────────────
  // Full-range constant-product only. The LP fee comes from the pool's DEX
  // tier (0.20%, the same in the standard and the large tier) via
  // resolveDexTier;
  // the APR is the canonical full-range lpAprPct(...) (identical to the
  // pool/table value).
  const lpFeeBps = pool.lpFeeBps;
  const estAprPct = lpAprPct(pool.volume24hUsd, pool.tvlUsd, lpFeeBps);
  // Live pool share from the entered deposit (USDC 1:1; SOL via the oracle
  // price, mock constant as the pre-load fallback).
  // USD-first (founder 2026-08-23): the deposit is TYPED in dollars;
  // the quote-asset leg is derived at the live rate (fail closed for
  // SOL pools when the oracle is down — never the mock rate on-chain).
  const depositUsd = Number(amount) || 0;
  const depositQuote =
    pool.quote === "SOL"
      ? liveSolUsd != null && liveSolUsd > 0
        ? depositUsd / liveSolUsd
        : null
      : depositUsd;
  const poolSharePct =
    depositUsd > 0 ? (depositUsd / (pool.tvlUsd + depositUsd)) * 100 : 0;
  // Wallet balance. Demo switch ON → the fixture figure (matches the SwapPanel
  // mocks). OFF → the connected wallet's REAL SOL balance at the live rate;
  // null (renders "—", MAX disabled) when there is no wallet, the read failed
  // or the oracle is down — never an invented balance on a real pool.
  const demoDrawer = useDemoMode();
  const [walletSol, setWalletSol] = useState<number | null>(null);
  useEffect(() => {
    if (demoDrawer || !dex.walletAddress) {
      setWalletSol(null);
      return;
    }
    let cancelled = false;
    getConnection()
      .getBalance(new PublicKey(dex.walletAddress), "confirmed")
      .then((l) => {
        if (!cancelled) setWalletSol(l / LAMPORTS_PER_SOL);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [demoDrawer, dex.walletAddress, signature]);
  const balanceUsd: number | null = demoDrawer
    ? (pool.quote === "SOL" ? 4.218 : 820.5) * (pool.quote === "SOL" ? solUsd : 1)
    : pool.quote === "SOL" && walletSol != null && liveSolUsd != null && liveSolUsd > 0
      ? walletSol * liveSolUsd
      : null;
  // Add: the CTA only arms for a positive amount the wallet can cover (when
  // the balance is known). The input is sanitized to a decimal below.
  const overBalance = isAdd && balanceUsd != null && depositUsd > balanceUsd;
  const amountInvalid = isAdd && (!(depositUsd > 0) || overBalance);
  // The amount gate only applies once a wallet is connected: before that the
  // CTA is "Connect wallet" and must stay clickable with an empty amount.
  const amountBlocks = amountInvalid && dex.configured && dex.ready;
  // Escape closes the modal, like every other dialog in the app — but only
  // while THIS card is the top-most dialog. The Connect-wallet CTA opens the
  // wallet's own modal on top of it (portalled elsewhere in the DOM); an
  // Escape meant for that modal must not tear this one down underneath it.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const card = cardRef.current;
      if (!card) return;
      // Focus inside some OTHER dialog means the key belongs to that dialog.
      // Focus left on the page behind (e.g. the pool row's Add/Remove button
      // that opened this card) does not: Escape still closes the card.
      const active = document.activeElement;
      if (active && !card.contains(active)) {
        const owner = active.closest('[role="dialog"], [aria-modal="true"], dialog[open]');
        if (owner && owner !== card && !owner.contains(card)) return;
      }
      // Any open dialog that is not this card and sits after it in the DOM
      // (portals append, so later = on top) owns the Escape.
      const dialogs = document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [aria-modal="true"], dialog[open]'
      );
      for (const d of Array.from(dialogs)) {
        if (d === card || card.contains(d) || d.contains(card)) continue;
        // A mounted-but-hidden dialog shell is not on top of anything.
        if (d.getClientRects().length === 0) continue;
        if (card.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const presets = [25, 100, 250];
  const usd2 = (n: number) =>
    `$${n.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  // Wire the modal to the on-chain sigma-dex AMM (full-range constant-product).
  // add_liquidity is two-sided (we derive the token side from the live pool
  // ratio); remove_liquidity is %-based (against the wallet's actual LP balance).
  async function handleConfirm() {
    if (done || submitting) return;
    if (!dex.configured) {
      setError(`DEX not configured (${dex.missingEnvKeys.join(", ")}).`);
      return;
    }
    if (!dex.ready) {
      try {
        await dex.connect();
      } catch (e) {
        setError(
          e instanceof Error
            ? `Wallet connect failed: ${e.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }
    if (amountInvalid) return;
    setSubmitting(true);
    setError(null);
    try {
      const mint = new PublicKey(pool.mint);
      if (isAdd) {
        // sigma-dex pools are SOL-paired; the modal's USDC pools can't use them.
        if (pool.quote !== "SOL") {
          setError("On-chain liquidity on the Sigma DEX is SOL-paired only.");
          return;
        }
        if (depositQuote == null) {
          setError("Live price unavailable — try again in a moment.");
          return;
        }
        const sol = depositQuote;
        if (!Number.isFinite(sol) || sol <= 0) {
          setError("Enter a deposit amount.");
          return;
        }
        const solIn = BigInt(Math.round(sol * LAMPORTS_PER_SOL));
        // Derive the token side from the live pool ratio (token = solIn ×
        // tokenReserves / solReserves) and pass it as max_token_in with a 1%
        // buffer for ratio drift between read and fill.
        const onchain = await dex.fetchPool(mint);
        if (!onchain) {
          setError("No on-chain pool for this token yet.");
          return;
        }
        if (onchain.lpSupply === 0n || onchain.solReserves <= 0n) {
          setError("Pool isn't seeded yet — available after graduation/migration.");
          return;
        }
        const needed = (solIn * onchain.tokenReserves) / onchain.solReserves;
        const maxTokenIn = needed + needed / 100n; // +1% ratio-drift buffer
        // Floor the LP mint too. The program mints min(solIn·lpSupply/solRes,
        // tokenIn·lpSupply/tokenRes) against the reserves AT FILL TIME, so
        // min_lp_out: 0 accepts any amount — a reserve shift between this read
        // and the fill silently under-mints. Derive it from the same snapshot.
        const expectedLpOut = (solIn * onchain.lpSupply) / onchain.solReserves;
        const minLpOut = applySlippage(expectedLpOut, LP_SLIPPAGE_PCT);
        if (minLpOut <= 0n) {
          setError("Deposit too small — it rounds below the protectable minimum.");
          return;
        }
        const res = await dex.addLiquidity(mint, solIn, maxTokenIn, { minLpOut });
        setSignature(res.signature);
      } else {
        // Remove is a percentage of the wallet's actual LP position.
        const pct = Math.min(100, Math.max(0, Number(amount) || 0));
        const lpBal = await dex.fetchLpBalance(mint);
        if (lpBal <= 0n) {
          setError("No LP position to remove for this pool.");
          return;
        }
        const lpIn = (lpBal * BigInt(Math.round(pct))) / 100n;
        if (lpIn <= 0n) {
          setError("Increase the percentage — that rounds to zero LP.");
          return;
        }
        // Both withdrawal legs need a floor. The program pays out
        // lp_in × reserve / lp_supply at fill time, so zero min-outs make the
        // exit sandwichable: an attacker imbalances the pool, the LP takes the
        // skewed payout, the attacker restores it. Quote the pro-rata share off
        // the live reserves and let the on-chain guard revert on a real skew.
        const onchain = await dex.fetchPool(mint);
        if (!onchain || onchain.lpSupply <= 0n) {
          setError("No on-chain pool for this token yet.");
          return;
        }
        const minSolOut = applySlippage(
          (lpIn * onchain.solReserves) / onchain.lpSupply,
          LP_SLIPPAGE_PCT
        );
        const minTokenOut = applySlippage(
          (lpIn * onchain.tokenReserves) / onchain.lpSupply,
          LP_SLIPPAGE_PCT
        );
        // Fail closed rather than submit an unprotected withdrawal — a leg that
        // rounds to zero is dust anyway.
        if (minSolOut <= 0n || minTokenOut <= 0n) {
          setError("Increase the percentage — that rounds below the protectable minimum.");
          return;
        }
        const res = await dex.removeLiquidity(mint, lpIn, { minSolOut, minTokenOut });
        setSignature(res.signature);
      }
      setDone(true);
    } catch (e) {
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Transaction failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    // Centered modal (was a bottom sheet). The left offset keeps it centered in
    // the content area rather than under the left nav — which is 288px wide only
    // while LeftSidebar is expanded. At ≤1440 it collapses to 76px and stamps
    // `sigma-nav-collapsed` on itself, so a hard lg:left-72 shifted this box
    // 212px too far right. Read the rail's own state class off <body>.
    <div className="fixed inset-0 left-0 z-[200] flex items-center justify-center p-4 lg:left-72 lg:[body:has(.sigma-nav-collapsed)_&]:left-[76px]">
      {/* backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/45 backdrop-blur-sm"
      />
      {/* card */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${isAdd ? "Add" : "Remove"} liquidity, ${pool.ticker}-${pool.quote}`}
        className="relative flex max-h-[85vh] w-full max-w-[460px] flex-col overflow-y-auto rounded-2xl border border-white/10 bg-ink-900/95 p-4 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <PairAvatars pool={pool} size={9} />
            <div>
              <div className="text-[15px] font-extrabold text-white">
                {isAdd ? "Add" : "Remove"} Liquidity
              </div>
              <div className="text-[11px] text-ink-400">
                {pool.ticker}-{pool.quote} · {feeLabel(lpFeeBps)} LP · Full range
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {isAdd ? (
          <>
            {/* Large amount input — dark inset card, big centered value. */}
            <div className="mt-1 rounded-2xl bg-ink-950 px-4 pb-4 pt-5 ring-1 ring-inset ring-white/[0.06] transition focus-within:ring-[#4ade80]/40">
              <div className="text-center text-[10px] font-bold uppercase tracking-wide text-ink-500">
                Deposit
              </div>
              <div className="mt-2 flex items-baseline justify-center gap-2">
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => {
                    // Decimal only: digits and a single point ("-3", "abc"
                    // never reach the amount).
                    const [whole, ...frac] = e.target.value.replace(/[^\d.]/g, "").split(".");
                    setAmount(frac.length ? `${whole}.${frac.join("")}` : whole);
                  }}
                  placeholder="0"
                  aria-label="Deposit amount in USD"
                  className="min-w-0 flex-1 bg-transparent text-center text-[44px] font-extrabold leading-none tabular-nums text-white placeholder:text-ink-700 focus:outline-none"
                />
                <span className="shrink-0 text-[16px] font-bold text-ink-400">
                  USD
                </span>
              </div>
              <div className="mt-2 text-center text-[12px] font-semibold text-ink-500">
                {pool.quote === "SOL" && depositQuote == null
                  ? "Live price pending — deposits paused"
                  : `Deposits as ${pool.quote}`}
              </div>

              {/* Quick-amount presets */}
              <div className="mt-4 grid grid-cols-3 gap-2">
                {presets.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setAmount(String(p))}
                    className="rounded-xl bg-white/[0.04] py-2 text-[13px] font-bold text-ink-200 transition hover:bg-white/[0.09] hover:text-white active:scale-95"
                  >
                    {`$${p}`}
                  </button>
                ))}
              </div>

              {/* Balance + MAX */}
              <div className="mt-3 flex items-center justify-between text-[11px]">
                <span className="text-ink-500">
                  Balance{" "}
                  <span className="font-bold text-ink-300">{balanceUsd == null ? "\u2014" : usd2(balanceUsd)}</span>
                </span>
                <button
                  type="button"
                  disabled={balanceUsd == null}
                  onClick={() => {
                    if (balanceUsd != null) setAmount(String(Math.floor(balanceUsd * 100) / 100));
                  }}
                  className="font-extrabold text-[#86efac] transition hover:text-[#4ade80] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  MAX
                </button>
              </div>
            </div>

            {/* Summary stats */}
            <div className="mt-3 rounded-2xl bg-white/[0.02] px-3 py-2 ring-1 ring-inset ring-white/[0.05]">
              <PreviewRow
                label="Pool share"
                value={depositUsd > 0 ? fmtPct(poolSharePct) : "—"}
              />
              <PreviewRow label="LP fee" value={feeLabel(lpFeeBps)} />
              <PreviewRow
                label="Est. APR"
                value={fmtPct(estAprPct)}
                tone="green"
              />
            </div>
          </>
        ) : (
          <>
            <label className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-500">
              Amount to remove ({amount}%)
            </label>
            <input
              type="range"
              min={0}
              max={100}
              value={Number(amount) || 0}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full accent-[#22c55e]"
            />
            <div className="mt-2 flex gap-1.5">
              {["25", "50", "75", "100"].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setAmount(p)}
                  className={cn(
                    "flex-1 rounded-md py-1 text-[11px] font-bold transition",
                    amount === p
                      ? "bg-[#22c55e] text-white"
                      : "bg-white/[0.06] text-ink-200 hover:bg-white/[0.12]"
                  )}
                >
                  {p === "100" ? "Max" : `${p}%`}
                </button>
              ))}
            </div>
            <PreviewRow label="You receive" value={`~ ${pool.ticker} + ${pool.quote}`} />
            <PreviewRow label="Incl. fees earned" value="yes" tone="green" />
          </>
        )}

        {error && (
          <div className="mt-3 rounded-lg border border-rose-400/45 bg-rose-500/10 px-3 py-2 text-[11px] font-bold text-rose-200">
            {error}
          </div>
        )}
        <button
          type="button"
          onClick={handleConfirm}
          disabled={submitting || done || amountBlocks}
          className={cn(
            "mt-4 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-extrabold transition active:scale-[0.99]",
            done
              ? "bg-[#22c55e]/15 text-[#86efac] ring-1 ring-inset ring-[#4ade80]/40"
              : submitting || amountBlocks
                ? "cursor-not-allowed bg-ink-800 text-ink-500 ring-1 ring-inset ring-ink-700"
                : "bg-[#22c55e] text-white hover:bg-[#4ade80]"
          )}
        >
          {submitting ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Sending tx…
            </>
          ) : done ? (
            isAdd ? (
              "Liquidity added ✓"
            ) : (
              "Liquidity removed ✓"
            )
          ) : dex.configured && !dex.ready ? (
            <>
              <Wallet size={14} />
              Connect wallet
            </>
          ) : amountBlocks && overBalance ? (
            "Insufficient balance"
          ) : amountBlocks ? (
            "Enter an amount"
          ) : !dex.ready ? (
            <>
              <Wallet size={14} />
              Connect wallet
            </>
          ) : isAdd ? (
            "Add Liquidity"
          ) : (
            "Remove Liquidity"
          )}
        </button>
        {done && signature ? (
          <p className="mt-2 break-all text-center font-mono text-[10px] text-green-100/90">
            tx: {signature.slice(0, 28)}…
          </p>
        ) : (
          <p className="mt-2 text-center text-[10px] text-ink-500">
            {isAdd
              ? "Full-range constant-product deposit on the Sigma DEX."
              : "Withdraws your share of both sides of the Sigma DEX pool."}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
}

function PreviewRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "green";
}) {
  return (
    <div className="mt-2 flex items-center justify-between text-[12px]">
      <span className="text-ink-400">{label}</span>
      <span
        className={cn(
          "font-bold tabular-nums",
          tone === "green" ? "text-[#86efac]" : "text-white"
        )}
      >
        {value}
      </span>
    </div>
  );
}
