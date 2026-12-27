"use client";

// TerminalBoard — the dense 3-column board (New / Rising / Graduated)
// for the Sigma Terminal's DEX / Multi-DEX tabs. Each column is its own
// bordered box that scrolls INTERNALLY (the page itself never parallax-
// scrolls), with its own search field + a toolbar of trade controls
// (quick-buy amount, presets, filters, sound alerts, exit strategy).
//
// Toolbar wiring: the quick-buy amount is column state threaded down to
// every row's Fast Buy button, and P1/P2/P3 read/write the shared
// tradePresets store (whose active slippage the Fast Buy path applies).
// Filtering is Sigma Filters (docs/sigma-filters-design-2026-11-04.md): each
// column's [Filter][switch] pair opens the one app-wide modal on that
// column's tab and reads the one shared store, so the DEX board and all three
// columns follow the same filters and the same on/off switch. Sound alerts +
// exit strategy have no engine yet and say so honestly (house toast /
// coming-soon caption).
// The trending cue rail is owned by the parent (pinned above the board),
// not rendered here.

import { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Coins,
  GraduationCap,
  Search,
  Zap,
  BellOff,
  LogOut,
  ListChecks,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaFiltersButton } from "@/components/filters/SigmaFiltersButton";
import { TERMINAL_BUCKET_TAB } from "@/lib/filters/fields";
import { filterTerminalColumn } from "@/lib/filters/predicate";
import { useSigmaFilters, useSigmaFiltersModal } from "@/lib/filters/sigmaFilters";
import {
  QUICK_BUY_MAX_USD,
  QUICK_BUY_PRESETS,
  useQuickBuy,
  writeQuickBuy,
} from "@/lib/quickbuy";
import { flashItemToast } from "./standardItemActions";
import { TerminalTokenRow } from "./TerminalTokenRow";
import {
  TERMINAL_BUCKET_LABELS,
  type TerminalBucket,
  type TerminalEntry,
  type TerminalTab,
} from "./terminalData";
import { useTerminalColumns } from "@/lib/terminal/useTerminalColumns";
import { EmptyMark } from "@/components/ui/EmptyList";
import {
  PRESET_IDS,
  setActivePreset,
  useTradePresets,
} from "@/lib/launchpad/tradePresets";

const COLUMN_META: Record<
  TerminalBucket,
  { icon: React.ReactNode; iconRight?: React.ReactNode; tint: string; dot: string }
> = {
  new: {
    icon: <Coins size={13} />,
    tint: "text-green-300",
    dot: "bg-green-400",
  },
  mid: {
    // "Rising" — green label + token symbol to match "New" (icon + text
    // green only; the header background stays neutral).
    icon: <Coins size={13} />,
    tint: "text-green-300",
    dot: "bg-green-400",
  },
  graduated: {
    // Token symbol on the LEFT of the label, graduation cap on the RIGHT.
    icon: <Coins size={13} />,
    iconRight: <GraduationCap size={13} />,
    tint: "text-amber-300",
    dot: "bg-amber-400",
  },
};

const ORDER: TerminalBucket[] = ["new", "mid", "graduated"];

// DOLLARS (USD-first 2026-08-23).
/* The local QUICK_BUY_PRESETS ladder that used to sit here ([10, 100, 500,
   1000]) is gone. It shadowed the store's own export, so this panel and the
   trade-settings panel offered DIFFERENT ladders for editing ONE saved value,
   and this one could not even select the $50 default. The store's ladder is
   now imported above. */

/* ⚠️ The per-column Filters popover (Hide bundled / Hide dev-sold / Pro
   holders only, unpersisted useState per column) is GONE — Sigma Filters
   replaces it (founder 2026-11-04; doc §3.10). On live data none of the three
   was honest: bundlePct is hardcoded 0 and devSoldAgoMin always null by the
   board route, so two did nothing, and proHolders is hardcoded 0, so "Pro
   holders only" emptied every column. They fold in as the modal's Audit →
   Bundle % and Hide dev-sold, both shown disabled ("No data yet") until real
   data exists; Pro holders only is retired (§5 Q11). */

export function TerminalBoard({
  tab,
  searchQuery,
  onOpen,
  onFastBuy,
  columnsOverride,
}: {
  tab: TerminalTab;
  searchQuery: string;
  onOpen: (entry: TerminalEntry) => void;
  /** Fast Buy — receives the column toolbar's active quick-buy amount,
   *  in DOLLARS (USD-first 2026-08-23). */
  onFastBuy: (entry: TerminalEntry, usdAmount: number) => void;
  /** REVIEW-ONLY injection seam: when provided, render these columns
   *  instead of the env-selected mock/live feed (the /trenches-preview
   *  route feeds a deterministic dataset through here). Omitted →
   *  behavior is exactly as before. */
  columnsOverride?: Record<TerminalBucket, TerminalEntry[]>;
}) {
  // Data source is resolved here via the env-flag-aware hook: "mock"
  // returns the dev dataset synchronously, "live" fetches the real board
  // feed. Both yield the identical column shape, so this component never
  // changes when we flip NEXT_PUBLIC_TERMINAL_DATA_SOURCE to "live".
  const fetched = useTerminalColumns(tab);
  const cols = columnsOverride ?? fetched.columns;
  const loading = columnsOverride ? false : fetched.loading;
  const error = columnsOverride ? false : fetched.error;
  const globalQ = searchQuery.trim().toLowerCase();

  // Provenance chip. Only meaningful for the LIVE source — the pure-mock
  // source is mock on purpose and says so via `source`, and an explicit
  // columnsOverride (deterministic preview routes) is not a data state.
  const dataState =
    columnsOverride || fetched.source !== "live" ? null : fetched.dataState;
  const standIn = dataState === "demo-outage" || dataState === "demo-empty";

  // The columns' own error+Retry row stays for the production posture (no
  // stand-in, nothing to show). When the stand-in IS showing rows, the chip
  // below owns the message instead — otherwise a bucket that happens to be
  // empty in the demo set would shout "couldn't load" beside two full ones.
  const columnError = error && dataState !== "demo-outage";

  return (
    // Natural-height columns — the PAGE scrolls (user review 2026-07-17);
    // items-start lets each column grow to its own content height.
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-3">
      {standIn && (
        <div
          role="status"
          className="lg:col-span-3 flex max-lg:hidden flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] font-semibold text-amber-200"
        >
          <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
            Demo data
          </span>
          <span className="text-amber-100/90">
            {dataState === "demo-outage"
              ? "The live token feed didn't respond — these rows are a stand-in, not the market."
              : "The live token feed returned no tokens — these rows are a stand-in, not the market."}
          </span>
          {dataState === "demo-outage" && (
            <button
              type="button"
              onClick={fetched.refresh}
              className="ml-auto h-6 rounded-lg border border-amber-400/40 px-2 text-[11px] font-bold text-amber-100 transition hover:bg-amber-400/15"
            >
              Retry
            </button>
          )}
        </div>
      )}
      {ORDER.map((bucket) => (
        <BoardColumn
          key={bucket}
          bucket={bucket}
          entries={cols[bucket]}
          loading={loading}
          error={columnError}
          onRetry={fetched.refresh}
          globalQ={globalQ}
          onOpen={onOpen}
          onFastBuy={onFastBuy}
        />
      ))}
    </div>
  );
}

/** The column width (CSS px) a TerminalTokenRow is designed at: art,
 *  name + ticker, the right cluster (liquidity, community, diamonds, hearts,
 *  ⋮) and the footer's links + Fast Buy all fit with the name readable. */
const ROW_DESIGN_W = 460;

/** One scale factor for a column's rows (the app-wide responsive rule):
 *  below ROW_DESIGN_W the SAME row renders smaller — k = width / design,
 *  clamped to [0.5, 1], applied as CSS zoom — instead of the shrink-0 right
 *  cluster crushing the name to nothing, clipping the heart and ⋮, and the
 *  Fast Buy pill painting over the links (three columns at 1024–1280 px). */
function useRowScale() {
  const ref = useRef<HTMLDivElement>(null);
  // The factor is written straight to the row list's style, never held in
  // React state: it is pure layout (no render reads it), so a resize costs
  // no re-render of the column, and TerminalBoard keeps no state beyond its
  // non-filter set (verify-sigma-filters §B). Layout effect: measured and
  // applied before paint, so a column never flashes at k=1 (the crushed
  // layout) and then jumps on mount or a tab switch.
  useLayoutEffect(() => {
    const list = ref.current;
    const col = list?.parentElement;
    if (!list || !col) return;
    let cur = 1;
    const measure = () => {
      const w = col.clientWidth;
      if (w <= 0) return;
      const next = Math.max(0.5, Math.min(1, w / ROW_DESIGN_W));
      if (Math.abs(cur - next) <= 0.005) return;
      cur = next;
      list.style.zoom = next < 1 ? String(next) : "";
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(col);
    return () => ro.disconnect();
  }, []);
  return ref;
}

function BoardColumn({
  bucket,
  entries,
  loading,
  error,
  onRetry,
  globalQ,
  onOpen,
  onFastBuy,
}: {
  bucket: TerminalBucket;
  entries: TerminalEntry[];
  loading: boolean;
  /** Live feed fetch failed (see useTerminalColumns) — render the error +
   *  retry row instead of the ambiguous "Nothing here yet." empty state. */
  error: boolean;
  onRetry: () => void;
  globalQ: string;
  onOpen: (entry: TerminalEntry) => void;
  onFastBuy: (entry: TerminalEntry, usdAmount: number) => void;
}) {
  const meta = COLUMN_META[bucket];
  const [colQ, setColQ] = useState("");
  /* ── QUICK-BUY AMOUNT — READ FROM THE SHARED STORE, NOT OWNED HERE ──
     This was `useState(100)`, and that was a real-funds bug rather than a
     display one. The trade-settings panel writes `amountUsd` into
     `sigma:quickbuy`; this column never read it, so a user who saved $50 saw
     — and SPENT — $100 on every Fast Buy pill. The two numbers in the report
     were literally these two unconnected constants: 100 was this initial
     value and 50 is QUICK_BUY_DEFAULTS.amountUsd.

     Note the amount is now APP-WIDE rather than per column, which is the
     correct scope: it is one saved setting, and three columns quietly holding
     three different spend amounts was the same class of bug one level down. */
  const quickBuyState = useQuickBuy();
  const quickBuy = quickBuyState.amountUsd;
  const setQuickBuy = useCallback(
    (v: number) => {
      // Same guard as the trade-settings panel: refuse anything not positive
      // and finite rather than writing 0/NaN and arming a bolt that would
      // trade nothing, and clamp to the ceiling so the field can never SHOW a
      // number the store would silently reduce on its next read.
      if (!Number.isFinite(v) || v <= 0) return;
      writeQuickBuy({
        ...quickBuyState,
        amountUsd: Math.min(QUICK_BUY_MAX_USD, v),
      });
    },
    [quickBuyState]
  );
  // Sigma Filters — the ONE shared store (DEX board + all three columns).
  const sigmaFilters = useSigmaFilters();

  // Pinned row callbacks — TerminalTokenRow is memoized, so its props
  // must be referentially stable across search keystrokes. The refs track
  // the parent's latest handlers without widening the identity deps;
  // handleFastBuy re-pins only when the saved quick-buy amount changes (the
  // rows re-render then anyway — the pill shows the amount).
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const onFastBuyRef = useRef(onFastBuy);
  onFastBuyRef.current = onFastBuy;
  const handleOpen = useCallback(
    (entry: TerminalEntry) => onOpenRef.current(entry),
    []
  );
  const handleFastBuy = useCallback(
    (entry: TerminalEntry) => onFastBuyRef.current(entry, quickBuy),
    [quickBuy]
  );

  const q = `${globalQ} ${colQ.trim().toLowerCase()}`.trim();
  const terms = q.split(/\s+/).filter(Boolean);
  const searched = terms.length
    ? entries.filter((e) => {
        const hay =
          `${e.launch.ticker} ${e.launch.name} ${e.launch.creator}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
    : entries;
  // Sigma Filters, ANDed after the searches (which stay where they are, doc
  // §3.3 #6). The column is the routing unit: New → New Pairs, Rising → Final
  // Stretch, Graduated → Migrated — the tab the DEX board also reads, so the
  // baseline's $3K Market Cap floor applies here too (founder accepted §5 Q4).
  // With the master switch off this returns `searched` itself.
  const items = filterTerminalColumn(searched, sigmaFilters, bucket);
  // "Did the filters hide anything", not "is a filter set": the baseline sets
  // the $3K floor on Graduated from the first visit, so a set-ness test would
  // turn that column's feed-outage row into a misleading "No matches.".
  const filtersHid = items.length < searched.length;
  const rowScaleRef = useRowScale();

  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-ink-900/40">
      {/* Header — toolbar at the top of the column; the column grows to
          its content and the PAGE scrolls (user review 2026-07-17). */}
      <div className="shrink-0 border-b border-white/10 bg-ink-900/80 px-2.5 py-2 backdrop-blur-sm">
        <div className="flex items-center justify-between gap-2">
          <div
            className={cn(
              "flex items-center gap-1.5 text-[12px] font-extrabold uppercase tracking-wider",
              meta.tint
            )}
          >
            <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
            {meta.icon}
            {TERMINAL_BUCKET_LABELS[bucket]}
            {meta.iconRight}
          </div>
          <span className="rounded bg-ink-800 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink-500">
            {items.length}
          </span>
        </div>

        {/* Search + trade controls toolbar. ⚠️ It WRAPS when the column is
            narrow: the Sigma Filters [Filter][switch] pair is ~46px wider
            than the Filters chip it replaced, and at lg with the nav rail a
            column is ~300px, which crushed the search to 0px. The search
            keeps a usable 80px basis; past that the toolbar drops under it,
            right-aligned. On a wide column it is one line, as before. */}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <div className="flex min-w-0 grow basis-20 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2 py-1 transition-colors focus-within:border-green-400/55">
            <Search size={12} className="shrink-0 text-ink-500" />
            <input
              type="search"
              value={colQ}
              onChange={(e) => setColQ(e.target.value)}
              placeholder="Search"
              aria-label={`Search ${TERMINAL_BUCKET_LABELS[bucket]}`}
              className="min-w-0 flex-1 bg-transparent text-[11px] text-white placeholder:text-ink-500 focus:outline-none"
            />
            {colQ && (
              <button
                type="button"
                onClick={() => setColQ("")}
                aria-label="Clear column search"
                className="shrink-0 text-ink-500 transition hover:text-white"
              >
                <X size={11} />
              </button>
            )}
          </div>
          <ColumnToolbar
            bucket={bucket}
            quickBuy={quickBuy}
            onQuickBuy={setQuickBuy}
          />
        </div>
      </div>

      <div ref={rowScaleRef} className="flex flex-col gap-2 p-2">
        {items.length === 0 ? (
          error && !loading && !q && !filtersHid ? (
            // Feed outage ≠ empty market. Button grammar copies the deep-link
            // gate's "Back to the board" (LaunchpadPageLayout), column-sized.
            <div className="flex flex-col items-center gap-2 py-10 text-center text-[12px] text-ink-500">
              <span>Couldn&apos;t load live tokens.</span>
              <button
                type="button"
                onClick={onRetry}
                className="h-8 rounded-xl border border-ink-600 bg-ink-800 px-4 text-[12px] font-bold text-white transition hover:bg-ink-700"
              >
                Retry
              </button>
            </div>
          ) : (
            <div className="py-10 text-center text-[12px] text-ink-500">
              {loading ? null : <EmptyMark className="mb-6 lg:hidden" />}
              {loading
                ? "Loading live tokens…"
                : q || filtersHid
                  ? "No matches."
                  : "Nothing here yet."}
            </div>
          )
        ) : (
          items.map((entry) => (
            <TerminalTokenRow
              key={entry.launch.mint}
              entry={entry}
              quickBuyUsd={quickBuy}
              onOpen={handleOpen}
              onFastBuy={handleFastBuy}
            />
          ))
        )}
      </div>
    </div>
  );
}

/* ── Per-column trade controls ──────────────────────────────────────── */

function ColumnToolbar({
  bucket,
  quickBuy,
  onQuickBuy,
}: {
  /** Which column this toolbar sits in — picks the Sigma Filters tab its
   *  Filter button opens on (TERMINAL_BUCKET_TAB). */
  bucket: TerminalBucket;
  /** Active quick-buy amount (SOL) — owned by the column so the rows'
   *  Fast Buy buttons read the same value. */
  quickBuy: number;
  onQuickBuy: (v: number) => void;
}) {
  // Each control's state is held here and persists for the session.
  const [open, setOpen] = useState<null | "buy" | "presets" | "exit">(null);
  // ⚠️ The Sigma Filters modal sits at z-[200], but these popovers portal at
  // 2147483646/7 (below), so an open one would cover the modal. Opening the
  // modal closes it — the effect clears the state, and the render guard on the
  // portal keeps it off screen for the frame before the effect runs.
  const sigmaFiltersModal = useSigmaFiltersModal();
  useEffect(() => {
    if (sigmaFiltersModal) setOpen(null);
  }, [sigmaFiltersModal]);
  // P1/P2/P3 read + write the shared tradePresets store, so the active
  // preset's slippage is what the Fast Buy path applies as min_tokens_out.
  const { active: preset, presets } = useTradePresets();
  const [exit, setExit] = useState({ takeProfit: 100, stopLoss: 30 });

  const toggle = (k: typeof open) => setOpen((cur) => (cur === k ? null : k));

  // Popover positioning. The panel is rendered in a body PORTAL and opens
  // UPWARD (anchored above the toolbar), so it's never clipped by the
  // column's overflow and never sits behind the Q cards below it. Position
  // is recomputed whenever a panel opens.
  const barRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ right: number; bottom: number } | null>(
    null
  );
  useEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    const el = barRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setMenuPos({
      right: Math.max(8, window.innerWidth - r.right),
      bottom: window.innerHeight - r.top + 8,
    });
  }, [open]);

  return (
    // ml-auto right-aligns the toolbar once it wraps under the search;
    // max-w-full + flex-wrap let its own chips wrap rather than be clipped
    // by the column's overflow-hidden when even a whole line is too narrow
    // (a clipped Exit strategy chip would be a dead control).
    <div
      ref={barRef}
      className="relative ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1"
    >
      {/* Quick buy amount */}
      <ToolButton
        label={`Quick buy $${quickBuy}`}
        active={open === "buy"}
        onClick={() => toggle("buy")}
      >
        <Zap size={12} />
        <span className="text-[9.5px] font-bold tabular-nums">{quickBuy}</span>
      </ToolButton>

      {/* Trade presets */}
      <ToolButton
        label="Trade presets"
        active={open === "presets"}
        onClick={() => toggle("presets")}
      >
        <ListChecks size={12} />
        <span className="text-[9px] font-bold">{preset}</span>
      </ToolButton>

      {/* Sigma Filters — [Filter][switch]. Opens the one modal on this
          column's tab; the switch is the store's single master flag, so all
          three columns' switches (and the DEX board's) move together. */}
      <SigmaFiltersButton
        surface="terminal"
        tab={TERMINAL_BUCKET_TAB[bucket]}
        size="toolbar"
      />

      {/* Sound alerts — no alert engine exists yet, so this is an honest
          "coming soon" (the house toast the board's unwired ⋮ actions use)
          rather than a toggle that flips on and never plays a sound. */}
      <ToolButton
        deskOnly
        label="Sound alerts — coming soon"
        onClick={() => flashItemToast("Sound alerts — coming soon")}
      >
        <BellOff size={12} />
      </ToolButton>

      {/* Exit strategy */}
      <ToolButton
        deskOnly
        label="Exit strategy"
        active={open === "exit"}
        onClick={() => toggle("exit")}
      >
        <LogOut size={12} />
      </ToolButton>

      {open &&
        menuPos &&
        !sigmaFiltersModal &&
        createPortal(
          <>
            <button
              type="button"
              aria-label="Close"
              className="fixed inset-0 cursor-default"
              style={{ zIndex: 2147483646 }}
              onClick={() => setOpen(null)}
            />
            {/* Opens UPWARD via fixed positioning in a body portal — always
                above every element (header, search, cards), never clipped. */}
            <div
              style={{
                position: "fixed",
                right: menuPos.right,
                bottom: menuPos.bottom,
                zIndex: 2147483647,
              }}
              className="w-56 rounded-xl border border-ink-700 bg-ink-800 p-2.5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)] backdrop-blur-md"
            >
            {open === "buy" && (
              <ToolPanel title="Quick buy amount">
                {/* cols-5: the store's ladder has five rungs, not four. */}
                <div className="grid grid-cols-5 gap-1">
                  {QUICK_BUY_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => onQuickBuy(amt)}
                      className={cn(
                        "rounded-md py-1 text-[11px] font-bold tabular-nums transition",
                        quickBuy === amt
                          ? "bg-green-500 text-black"
                          : "bg-white/[0.06] text-ink-200 hover:bg-white/[0.12]"
                      )}
                    >
                      {amt}
                    </button>
                  ))}
                </div>
                <label className="mt-2 flex items-center gap-2">
                  <span className="text-[10px] text-ink-400">Custom</span>
                  <input
                    type="number"
                    min={0}
                    step={5}
                    value={quickBuy}
                    onChange={(e) => onQuickBuy(Number(e.target.value) || 0)}
                    className="w-full rounded-md border border-ink-700 bg-ink-800 px-2 py-1 text-[11px] tabular-nums text-white focus:border-green-400/55 focus:outline-none"
                  />
                  <span className="text-[10px] font-bold text-ink-300">USD</span>
                </label>
              </ToolPanel>
            )}

            {open === "presets" && (
              <ToolPanel title="Trade presets">
                <div className="space-y-1">
                  {PRESET_IDS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setActivePreset(p)}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[11px] font-semibold transition",
                        preset === p
                          ? "bg-green-500/15 text-green-300"
                          : "text-ink-200 hover:bg-white/[0.06]"
                      )}
                    >
                      <span>{p}</span>
                      <span className="text-[9px] tabular-nums text-ink-500">
                        {`$${presets[p].amountUsd} · ${presets[p].slippagePct}% slip`}
                      </span>
                    </button>
                  ))}
                </div>
              </ToolPanel>
            )}

            {open === "exit" && (
              <ToolPanel title="Exit strategy">
                <NumRow
                  label="Take profit"
                  value={exit.takeProfit}
                  suffix="%"
                  onChange={(v) => setExit((e) => ({ ...e, takeProfit: v }))}
                />
                <NumRow
                  label="Stop loss"
                  value={exit.stopLoss}
                  suffix="%"
                  onChange={(v) => setExit((e) => ({ ...e, stopLoss: v }))}
                />
                {/* No exit-order engine exists yet — say so (caption grammar
                    from TokenTradingView's TradeSettingsMenu explainer). */}
                <p className="mt-1 text-[9.5px] leading-snug text-ink-500">
                  Coming soon — saved here, but exit orders aren&apos;t placed
                  yet.
                </p>
              </ToolPanel>
            )}
            </div>
          </>,
          document.body
        )}
    </div>
  );
}

function ToolButton({
  label,
  active,
  onClick,
  children,
  deskOnly = false,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  /** A tool with nothing behind it yet: a phone does not show it. */
  deskOnly?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        // Real, tactile button: a defined bordered surface at rest (no more
        // washed-out gray icon), a strong green-accented hover with a subtle
        // lift + shadow, and a green-filled active state — matching the app's
        // premium interactive language.
        "inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition-all duration-150 ease-out active:scale-95",
        active
          ? "border-green-400/60 bg-green-400/15 text-green-200 shadow-[0_0_0_1px_rgba(74,222,128,0.12),0_6px_16px_-8px_rgba(74,222,128,0.55)]"
          : "border-ink-700 bg-ink-800 text-ink-200 hover:-translate-y-px hover:border-green-400/45 hover:bg-ink-700 hover:text-white hover:shadow-[0_8px_18px_-10px_rgba(0,0,0,0.85)]",
        deskOnly && "max-lg:hidden"
      )}
    >
      {children}
    </button>
  );
}

function ToolPanel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {title}
      </div>
      {children}
    </div>
  );
}

function NumRow({
  label,
  value,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  suffix: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="mb-1 flex items-center justify-between gap-2">
      <span className="text-[11px] text-ink-300">{label}</span>
      <span className="flex items-center gap-1">
        <input
          type="number"
          value={value}
          onChange={(e) => onChange(Number(e.target.value) || 0)}
          className="w-16 rounded-md border border-ink-700 bg-ink-800 px-2 py-1 text-right text-[11px] tabular-nums text-white focus:border-green-400/55 focus:outline-none"
        />
        <span className="text-[10px] font-bold text-ink-400">{suffix}</span>
      </span>
    </label>
  );
}
