"use client";

// LaunchCandleChart — the launchpad modal's chart. Drop-in replacement
// for LaunchMiniChart's call API (mint · height · range/onRangeChange ·
// showTimeframeTabs), but renders the real TradingView candlestick chart
// (candles + volume bars + crosshair + zoom) instead of the SVG
// sparkline, matching the Pump.fun look. Surrounding layout (MC, 24h %,
// buttons, the timeframe dropdown/tabs) is untouched.
//
// Candles are synthetic + deterministic per mint (anchored to the
// token's market cap so the axis reads like Pump.fun's MCap view) — demo
// content, so they render only with the viewer's demo switch on
// (useDemoMode). Otherwise the slot shows an honest "No trades yet" chart:
// this engine has no real-series input (TradeViewV2's Tv2Chart reads the
// indexer's /api/launchpad/[mint]/chart).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eraser,
  Magnet,
  Minus,
  Palette,
  Square,
  Triangle,
  TrendingUp,
  Type,
} from "lucide-react";
import type {
  ChartType,
  ChartIndicators,
} from "@/components/charts/TradingViewCandles";
import { ChartTimeframeTabs } from "./LaunchMiniChart";
import { FAKE_SIGMA_LAUNCHES } from "./fakeLaunches";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cn } from "@/lib/utils";
import { PhoneWords } from "@/components/ui/PhoneWords";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";

// Lazy-load the candlestick engine + its `lightweight-charts` (~3 MB
// unminified) dep so the launchpad modal doesn't pay the chart cost
// until a chart actually mounts. SSR off — the engine is client-only
// (DOM measurement + canvas). While the chunk streams in, the slot
// holds its height and shows the same three pulsing green orbs Max AI
// uses as its "thinking" indicator (animate-max-think keyframe +
// staggered delays + green drop-shadow glow), so the rest of the
// modal — video, swap, chat — can paint immediately and the chart
// area reads as "actively loading" rather than blank.
const TradingViewCandles = dynamic(
  () =>
    import("@/components/charts/TradingViewCandles").then((m) => ({
      default: m.TradingViewCandles,
    })),
  {
    ssr: false,
    loading: () => (
      <div
        className="absolute inset-0 flex items-center justify-center bg-ink-900/40"
        aria-label="Loading chart"
        role="status"
      >
        <div className="flex items-center gap-2">
          {[0, 180, 360].map((delay) => (
            <span
              key={delay}
              className="block rounded-full bg-green-400 animate-max-think"
              style={{
                width: 10,
                height: 10,
                animationDelay: `${delay}ms`,
                filter:
                  "drop-shadow(0 0 5px rgba(74, 222, 128, 0.75)) drop-shadow(0 0 10px rgba(74, 222, 128, 0.4))",
              }}
            />
          ))}
        </div>
      </div>
    ),
  }
);

const CHART_TYPE_OPTIONS: Array<{ id: ChartType; label: string }> = [
  { id: "candles", label: "Candles" },
  { id: "line", label: "Line" },
];

// All line-indicators default to OFF so the chart stays uncluttered
// until the user opts in. Volume is intentionally absent — the
// candle histogram is always on for the candle view, not user-
// toggleable; see the showVolume derivation in the JSX below.
// Exported so the live-room v2 ContentSlot chart reuses the same defaults.
export const DEFAULT_INDICATORS_STATE: ChartIndicators = {
  rsi: false,
  ema21: false,
  ema50: false,
  ema200: false,
  ema9: false,
};

// Ordered for the Chart Tools dropdown so the menu reads
// predictably (RSI, then EMAs 21 → 50 → 200 → 9). Swatches map 1:1
// to the per-indicator line colour in TradingViewCandles
// (INDICATOR_COLORS) so the dropdown's swatch matches the chart
// line.
const CHART_TOOLS_OPTIONS: Array<{
  id: keyof ChartIndicators;
  label: string;
  swatch: string;
}> = [
  { id: "rsi", label: "RSI", swatch: "#22d3ee" },
  { id: "ema21", label: "21 EMA", swatch: "#fde047" },
  { id: "ema50", label: "50 EMA", swatch: "#fb923c" },
  { id: "ema200", label: "200 EMA", swatch: "#c084fc" },
  { id: "ema9", label: "9 EMA", swatch: "#f472b6" },
];

export function LaunchCandleChart({
  mint,
  height = 280,
  initialRange = "24h",
  showTimeframeTabs = false,
  range: controlledRange,
  onRangeChange,
  vivid = false,
  minimal = false,
  showChartTypeSelector = false,
  chartType: controlledChartType,
  onChartTypeChange,
  indicators: controlledIndicators,
  onIndicatorsChange,
  bgColor,
  gridColor,
}: {
  mint: string;
  height?: number;
  initialRange?: ChartRange;
  /** Render the sigma-green pill timeframe tabs under the chart. When
   *  false the caller drives the range via a controlled `range`. */
  showTimeframeTabs?: boolean;
  range?: ChartRange;
  onRangeChange?: (range: ChartRange) => void;
  /** Brighter candles + bolder volume — used by the on-video DEX
   *  Overlay chart so the lines pop against the footage. */
  vivid?: boolean;
  /** Strip the axes (bottom time labels + price labels) + grid — just
   *  candles + volume. Used by the on-video Overlay chart. */
  minimal?: boolean;
  /** Render a small Candles/Line selector pinned to the top-right of the
   *  chart area. Opt-in so non-live surfaces keep their current chrome. */
  showChartTypeSelector?: boolean;
  /** Controlled chart-type. Pair with `onChartTypeChange` to keep the
   *  selector in sync with a sibling chart (e.g. the live Trading
   *  View's video-overlay copy of the same chart). Falls back to
   *  internal state when omitted. */
  chartType?: ChartType;
  onChartTypeChange?: (t: ChartType) => void;
  /** Controlled indicator-toggle state. Lifted by the modal so the
   *  Chart Tools dropdown drives both the main chart and the video
   *  overlay together. Internal state used when omitted. */
  indicators?: ChartIndicators;
  onIndicatorsChange?: (next: ChartIndicators) => void;
  /** Override the chart canvas background + grid colors (e.g. a muted
   *  charcoal on the Swap page so the chart blends with the page surface). */
  bgColor?: string;
  gridColor?: string;
}) {
  // Range is controlled when the parent passes `range` + `onRangeChange`
  // (e.g. the DEX detail's dropdown); otherwise owned internally.
  const [internalRange, setInternalRange] = useState<ChartRange>(initialRange);
  const range = controlledRange ?? internalRange;
  const setRange = onRangeChange ?? setInternalRange;
  // Chart-type is controlled the same way as range — the modal lifts it
  // so the main chart and the video-overlay chart show the same type.
  const [internalChartType, setInternalChartType] =
    useState<ChartType>("candles");
  const chartType = controlledChartType ?? internalChartType;
  const setChartType = onChartTypeChange ?? setInternalChartType;
  // Indicators — same controlled / internal pattern as chartType.
  const [internalIndicators, setInternalIndicators] = useState<ChartIndicators>(
    DEFAULT_INDICATORS_STATE
  );
  const indicators = controlledIndicators ?? internalIndicators;
  const setIndicators = onIndicatorsChange ?? setInternalIndicators;

  // The viewer's demo switch — the synthetic candles render only with it on.
  const demo = useDemoMode();
  // Look up the token to anchor candles to its market cap + direction (a
  // fixture lookup, so demo only).
  const launch = demo
    ? FAKE_SIGMA_LAUNCHES.find((l) => l.mint === mint)
    : undefined;
  const up = (launch?.change24h ?? 0) >= 0;

  // ── Drawing tools (Candles mode) ──
  // Lifted here so the dropdown trigger and the overlay layer (on
  // top of the chart canvas) share one source of truth. State is
  // local to this chart instance — each chart keeps its own
  // drawings. Reset whenever the mint changes so a fresh chart
  // paints clean.
  const [drawingTool, setDrawingTool] = useState<DrawingTool>("crosshair");
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [magnet, setMagnet] = useState(false);
  const [drawingColor, setDrawingColor] =
    useState<string>(DEFAULT_DRAWING_COLOR);
  useEffect(() => {
    setDrawings([]);
    setDrawingTool("crosshair");
  }, [mint]);
  // The drawing dropdown mounts only on Candlestick mode; Line
  // mode skips it (drawing on a smooth area series doesn't map to
  // anything meaningful).
  const showDrawingTools =
    demo && showChartTypeSelector && chartType === "candles";

  return (
    <div className="space-y-2">
      <div
        className="relative w-full"
        style={{
          height,
          // Create a new stacking context so the drawing layer
          // (z-[100] below) reliably wins hit-testing over any
          // canvases lightweight-charts injects with internal
          // z-index values. Without isolation, the chart's
          // canvas siblings can compete in the parent's
          // stacking context and intermittently swallow pointer
          // events meant for the overlay.
          isolation: "isolate",
        }}
      >
        {/* Candles are synthetic (the real per-mint chart API is wired in a
            later pass), so they draw only behind the viewer's demo switch;
            otherwise the slot keeps its height and says the chart is not
            wired yet — asserting nothing about the market (the token may
            well have trades) — rather than drawing a shape a tester could
            mistake for live market data. */}
        {!demo ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-xl border border-ink-800/70 bg-ink-950/40 text-center">
            <span className="text-[12px] text-ink-500">
              <PhoneWords desk="Price chart isn't live yet" phone="No chart right now" />
            </span>
          </div>
        ) : (
          <TradingViewCandles
            seed={mint}
            up={up}
            priceUsd={launch?.marketCapUsd}
            timeframe={range}
            bgColor={bgColor}
            gridColor={gridColor}
            // Volume histogram rides with the candles view; the
            // line view never renders it.
            showVolume={chartType !== "line"}
            interactive
            compactPrice
            vivid={vivid}
            minimal={minimal}
            chartType={chartType}
            indicators={indicators}
          />
        )}
        {/* Drawing surface — mounts on Candles mode only (Line
            skips it). The drawing layer is a full-bleed SVG
            overlay at z-[100] so it reliably wins hit-testing for
            shape tools; the selectors above it sit at z-[110] so
            the dropdown never gets blocked by the layer. */}
        {showDrawingTools && (
          <ChartDrawingLayer
            activeTool={drawingTool}
            drawingColor={drawingColor}
            magnet={magnet}
            drawings={drawings}
            onDrawingsChange={setDrawings}
            className="absolute inset-0 z-[100]"
          />
        )}
        {demo && showChartTypeSelector && (
          <div className="absolute top-2 left-2 z-[110] flex items-center gap-1.5">
            {/* Drawing-tools menu — leftmost in the cluster so it
                anchors the chart-control row. Same dropdown chrome
                as the two selectors to its right so the cluster
                reads as a single control group. Skipped on Line
                mode (no shape tools to surface there). */}
            {showDrawingTools && (
              <ChartDrawingToolsDropdown
                activeTool={drawingTool}
                onSelectTool={setDrawingTool}
                magnet={magnet}
                onToggleMagnet={() => setMagnet((v) => !v)}
                drawingColor={drawingColor}
                onChangeColor={setDrawingColor}
                onClearDrawings={() => setDrawings([])}
              />
            )}
            <ChartTypeSelector value={chartType} onChange={setChartType} />
            <ChartToolsSelector
              value={indicators}
              onChange={setIndicators}
            />
          </div>
        )}
      </div>
      {showTimeframeTabs && (
        <ChartTimeframeTabs value={range} onChange={setRange} />
      )}
    </div>
  );
}

/** Compact Candles/Line dropdown pinned to the top-right of the chart
 *  area. Mirrors the styling of the timeframe dropdown so the two
 *  controls feel like siblings. */
// Exported for reuse by the live-room v2 ContentSlot chart.
export function ChartTypeSelector({
  value,
  onChange,
  className,
  openUp,
  hideChevron,
  timeframes,
  timeframeValue,
  onTimeframeChange,
  triggerClassName,
  menuClassName,
  portalMenu = false,
}: {
  value: ChartType;
  onChange: (t: ChartType) => void;
  className?: string;
  /** Open the menu UPWARD (for a bottom-anchored placement). Default down. */
  openUp?: boolean;
  /** Hide the trailing dropdown-arrow glyph. Default shows it. */
  hideChevron?: boolean;
  /** When provided, the menu also offers a single timeframe + cycle arrow and
   *  the chart-type picks no longer auto-close (so both can be set). */
  timeframes?: { label: string; value: string }[];
  timeframeValue?: string;
  onTimeframeChange?: (value: string) => void;
  /** Extra classes on the trigger button (e.g. opacity). */
  triggerClassName?: string;
  /** Extra classes on the popover menu (e.g. opacity). */
  menuClassName?: string;
  /** PORTAL the panel to <body> as `fixed z-[210]`, anchored to the trigger,
   *  instead of leaving it in flow as `absolute z-30`.
   *
   *  For hosts where the in-flow panel is unreachable: the deck drawer's card
   *  detail is a `flex-1 min-h-0 overflow-y-auto` chart region with the Buy CTA
   *  as a `shrink-0` footer BELOW it, so the bottom of the menu falls outside
   *  the scroll region (clipped) and under the footer (which paints later in
   *  the same z-30 drawer context). At 1440x790 that put the timeframe row
   *  under the Buy button — `elementFromPoint` on it returned "Buy $WIF", i.e.
   *  a dead option sitting on top of a purchase CTA. z-index alone can never
   *  fix an overflow clip; escaping to <body> does. Same recipe as
   *  ItemActionsMenu / RepostEntryMenu / SigmaTopBar's panels.
   *
   *  Off by default — the room's own Chart mode has no clipping ancestor and
   *  keeps the in-flow panel exactly as before. */
  portalMenu?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // The portaled panel. Its node is handed to the outside-click listener
  // below — a portal escapes `ref`'s subtree, so without this the very first
  // pointerdown ON an option would read as "outside", close the menu, and the
  // option's click would never land (the classic dead-portaled-menu bug).
  const menuRef = useRef<HTMLDivElement>(null);
  // Portals need a DOM target, so only after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Viewport-space anchor for the portaled panel. `scale` mirrors any ancestor
  // transform — the docked live room is uniformly scaled, and a `fixed` child
  // of <body> does NOT inherit that — so the panel keeps the chart's own size.
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    scale: number;
  } | null>(null);

  /* Read the trigger (and, once it exists, the panel) and park the panel under
     it — flipped ABOVE when it would spill past the bottom edge, clamped
     inside the viewport. Layout READS only; `setPos` no-ops when nothing
     moved, so this is safe to call every frame. */
  const place = () => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const scale = el.offsetHeight ? r.height / el.offsetHeight : 1;
    const menu = menuRef.current;
    // offsetWidth/Height are UNSCALED layout px; the panel draws at `scale`.
    const h = menu ? menu.offsetHeight * scale : 0;
    const w = menu ? menu.offsetWidth * scale : 0;
    const gap = 4 * scale;
    // Before the panel exists (the click that opens it) there is nothing to
    // measure, so start below the trigger and let the next frame correct it.
    let top = openUp && h ? r.top - h - gap : r.bottom + gap;
    if (h) {
      if (!openUp && top + h > window.innerHeight - 8) top = r.top - h - gap;
      if (top < 8)
        top = Math.max(8, Math.min(r.bottom + gap, window.innerHeight - h - 8));
    }
    const left = w
      ? Math.max(8, Math.min(r.left, window.innerWidth - w - 8))
      : r.left;
    setPos((p) =>
      p && p.top === top && p.left === left && p.scale === scale
        ? p
        : { left, top, scale }
    );
  };

  /* Keep the anchor honest while the panel is up. A `fixed` panel does not
     follow its trigger the way the in-flow one did, and the trigger DOES move
     under it — the room re-lays out (video board, super-chat rail) and the
     docked room's scale changes with the window. One post-open measurement
     left the panel stranded where the trigger used to be, so track per frame
     instead. Bounded by the menu being open (a click closes it), and rAF is
     already suspended while the tab is hidden — nothing runs at rest. */
  useEffect(() => {
    if (!portalMenu || !open) return;
    let raf = 0;
    const tick = () => {
      place();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalMenu, open, openUp]);

  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      const t = e.target as Node;
      // Inside the trigger OR inside the portaled panel → not an outside click.
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // A viewport-anchored panel goes stale the moment its trigger moves, so
  // close on resize / on a scroll that can actually move the trigger. The
  // target guard is ItemActionsMenu's: this is a capture-phase window
  // listener, so it also sees every unrelated scroller on the page (the live
  // room's chat auto-scrolls on its own) and those must NOT close the menu.
  useEffect(() => {
    if (!portalMenu || !open) return;
    const close = () => setOpen(false);
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target))
        return;
      const trigger = ref.current;
      if (trigger && e.target instanceof Node && !e.target.contains(trigger)) return;
      close();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [portalMenu, open]);

  const activeLabel =
    CHART_TYPE_OPTIONS.find((o) => o.id === value)?.label ?? "Candles";

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => {
          // Anchor BEFORE the first paint of the panel so it never flashes at
          // a stale spot; the rAF loop refines it from the next frame on.
          if (!open && portalMenu) place();
          setOpen((o) => !o);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Chart type — ${activeLabel}`}
        className={cn(
          "flex items-center gap-1 px-2 h-7 rounded-lg bg-black/70 backdrop-blur-md border border-ink-700 text-[10px] font-extrabold uppercase tracking-wider text-ink-100 hover:border-white/30 transition",
          triggerClassName
        )}
      >
        {value === "candles" ? <CandlestickIcon /> : activeLabel}
        {!hideChevron && (
          <ChevronDown
            className={cn("w-3 h-3 transition-transform", open && "rotate-180")}
          />
        )}
      </button>
      {open &&
        (() => {
          // ONE panel, two placements. The options below are identical either
          // way — only the box they sit in changes (in-flow absolute vs.
          // portaled fixed), so a fix to a row can never drift between hosts.
          const panel = (
            <>
              {CHART_TYPE_OPTIONS.map((opt) => {
                const selected = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onChange(opt.id);
                      // In combined mode keep the menu open so the timeframe
                      // can also be picked; otherwise close as before.
                      if (!timeframes) setOpen(false);
                    }}
                    className={cn(
                      "w-full text-left px-2.5 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider transition",
                      selected
                        ? "bg-green-500/20 text-green-200"
                        : "text-ink-400 hover:text-white hover:bg-ink-800"
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
              {timeframes && timeframes.length > 0 && (
                <>
                  <div
                    className="my-1 mx-1 h-px bg-white/10"
                    role="separator"
                    aria-hidden
                  />
                  {/* Single timeframe + a small arrow — tap to CYCLE through
                      the options (no big all-at-once list). */}
                  <button
                    type="button"
                    onClick={() => {
                      const idx = timeframes.findIndex(
                        (t) => t.value === timeframeValue
                      );
                      const next =
                        timeframes[(idx + 1) % timeframes.length] ??
                        timeframes[0];
                      onTimeframeChange?.(next.value);
                    }}
                    aria-label={`Timeframe ${
                      timeframes.find((t) => t.value === timeframeValue)
                        ?.label ?? timeframes[0].label
                    }, tap to cycle`}
                    title="Cycle timeframe"
                    className="w-full flex items-center gap-1 text-left px-2.5 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider text-ink-200 hover:text-white hover:bg-ink-800 transition"
                  >
                    <span className="tabular-nums text-green-200">
                      {timeframes.find((t) => t.value === timeframeValue)
                        ?.label ?? timeframes[0].label}
                    </span>
                    <ChevronRight size={13} className="text-ink-400 shrink-0" />
                  </button>
                </>
              )}
            </>
          );
          const boxClass =
            "p-1 rounded-xl bg-black/90 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[96px]";
          if (!portalMenu) {
            return (
              <div
                role="listbox"
                aria-label="Chart type"
                className={cn(
                  "absolute left-0 z-30",
                  boxClass,
                  openUp ? "bottom-full mb-1" : "top-full mt-1",
                  menuClassName
                )}
              >
                {panel}
              </div>
            );
          }
          if (!mounted || !pos) return null;
          return createPortal(
            <div
              ref={menuRef}
              role="listbox"
              aria-label="Chart type"
              // z-[210] — the app's overlay tier (ItemActionsMenu,
              // PostActionsMenu, SigmaTopBar panels). Above the drawer's z-30
              // world and its Buy footer; still under the reward flyer.
              //
              // w-24 = the 96px this panel already renders at in flow. At
              // <body> level the rows' `w-full` inside a shrink-to-fit box
              // hits the cyclic-percentage fallback and stretches the panel
              // (129px measured) — the same trap ItemActionsMenu documents.
              // Pinning the width keeps the portaled panel pixel-identical to
              // the one it replaces; the labels need 54px at most.
              className={cn("fixed z-[210] w-24", boxClass, menuClassName)}
              style={{
                left: pos.left,
                top: pos.top,
                // Match the host's render scale (docked room), top-left so the
                // panel still hangs off the trigger's own corner.
                transform: pos.scale === 1 ? undefined : `scale(${pos.scale})`,
                transformOrigin: "top left",
              }}
            >
              {panel}
            </div>,
            document.body
          );
        })()}
    </div>
  );
}

/** Two-candle pictogram tinted to the Pump.fun palette (toxic
 *  green up + red down) — matches the actual candle colors the
 *  Candles chart now renders. Sits on the trigger's ink-100 text
 *  color, no inherited color (each candle uses its own hex). */
function CandlestickIcon() {
  return (
    <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden="true">
      {/* Up candle — toxic green */}
      <line
        x1="3.5"
        y1="0.5"
        x2="3.5"
        y2="9.5"
        stroke="#1EFF8A"
        strokeWidth="1"
      />
      <rect x="2" y="2" width="3" height="5.5" fill="#1EFF8A" />
      {/* Down candle — Pump.fun red */}
      <line
        x1="10.5"
        y1="1.5"
        x2="10.5"
        y2="8.5"
        stroke="#E64C4C"
        strokeWidth="1"
      />
      <rect x="9" y="3" width="3" height="4.5" fill="#E64C4C" />
    </svg>
  );
}

/* ── Drawing tools (Candles mode) ─────────────────────────────── */

/** Drawing-tool union — every value is a tool that can be set as
 *  the layer's ACTIVE tool (the one whose gesture the overlay
 *  captures):
 *    • crosshair — default no-op (chart owns pointer events)
 *    • trend / horizontal / vertical / fib / rectangle / text —
 *      shape tools that paint via the SVG overlay
 *  Magnet, Color, and Clear All live inside the drawing-tools
 *  dropdown as inline toggles / pickers / actions — they're never
 *  the "active" tool, so they're not in the union. */
export type DrawingTool =
  | "crosshair"
  | "trend"
  | "horizontal"
  | "vertical"
  | "fib"
  | "rectangle"
  | "text";

/** Single drawing — stored in chart-pixel coords (relative to the
 *  drawing layer's bounding rect). `color` is baked in at create
 *  time so changing the active annotation color later doesn't
 *  retroactively repaint existing shapes. */
export interface Drawing {
  id: string;
  type:
    | "trend"
    | "horizontal"
    | "vertical"
    | "fib"
    | "rectangle"
    | "text";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  text?: string;
  color: string;
}

export const DEFAULT_DRAWING_COLOR = "#fde047"; // neon yellow

/** Five-swatch annotation palette surfaced in the Color popover.
 *  Chosen so each swatch reads against a dark chart canvas without
 *  collision with Pump.fun's green/red candle palette. */
const DRAWING_COLORS = [
  "#fde047", // yellow
  "#67e8f9", // cyan
  "#f0abfc", // pink
  "#4ade80", // green
  "#f9fafb", // white
] as const;

/** Snap pointer coords to a 10px grid when magnet is on. Mirrors
 *  the spirit of TradingView's magnet feature without needing the
 *  chart's time/price coord API: a coarse fixed grid still gives a
 *  visible "click-to-snap" feel for the user. */
function snapCoord(value: number, magnet: boolean, grid = 10): number {
  if (!magnet) return value;
  return Math.round(value / grid) * grid;
}

/** Shape-tool catalog — every entry in this array is a tool that
 *  can be set as the "active" drawing tool (the one whose gesture
 *  the overlay layer captures). Magnet / Color / Clear are NOT
 *  here; they live inline in the dropdown menu as toggles /
 *  pickers / actions, not radio-selectable modes. */
const DRAWING_TOOLS: Array<{
  id: DrawingTool;
  label: string;
  Icon: typeof Crosshair;
}> = [
  { id: "crosshair", label: "Crosshair", Icon: Crosshair },
  { id: "trend", label: "Trend line", Icon: TrendingUp },
  { id: "horizontal", label: "Horizontal line", Icon: Minus },
  { id: "vertical", label: "Vertical line", Icon: Minus },
  { id: "fib", label: "Fib retracement", Icon: Triangle },
  { id: "rectangle", label: "Rectangle", Icon: Square },
  { id: "text", label: "Text", Icon: Type },
];

/** Drawing-tools dropdown — sits in the chart's top-left selector
 *  cluster next to the Chart Type + Chart Tools selectors. Same
 *  pill chrome as those two so the cluster reads as one control
 *  group. The button shows the active tool's icon (or the current
 *  annotation color when the user picks Color); the popover lists
 *  all shape tools + a Magnet toggle + a 5-swatch color row + a
 *  destructive "Clear all drawings" action. */
// Exported for reuse by the live-room v2 ContentSlot chart.
export function ChartDrawingToolsDropdown({
  activeTool,
  onSelectTool,
  magnet,
  onToggleMagnet,
  drawingColor,
  onChangeColor,
  onClearDrawings,
  hideChevron,
  triggerClassName,
  menuClassName,
  showTradeBubbles,
  onToggleTradeBubbles,
}: {
  activeTool: DrawingTool;
  onSelectTool: (tool: DrawingTool) => void;
  magnet: boolean;
  onToggleMagnet: () => void;
  drawingColor: string;
  onChangeColor: (color: string) => void;
  onClearDrawings: () => void;
  /** Buy/Sell bubble overlay state. OPTIONAL: omit both and the toggle row
   *  is not rendered at all, so every existing launchpad mount of this
   *  dropdown is byte-identical to before. Only the live room passes them. */
  showTradeBubbles?: boolean;
  onToggleTradeBubbles?: () => void;
  /** Hide the trailing dropdown-arrow glyph. Default shows it. */
  hideChevron?: boolean;
  /** Extra classes on the trigger button (e.g. opacity). */
  triggerClassName?: string;
  /** Extra classes on the popover menu (e.g. opacity). */
  menuClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  // Outside-click + Esc dismiss.
  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Trigger glyph follows the active tool so the user can see at
  // a glance which mode they're in.
  const activeMeta = DRAWING_TOOLS.find((t) => t.id === activeTool);
  const TriggerIcon = activeMeta?.Icon ?? Crosshair;
  const triggerLabel = activeMeta?.label ?? "Crosshair";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Drawing tool — ${triggerLabel}`}
        title="Drawing tools"
        className={cn(
          "flex items-center gap-1 px-2 h-7 rounded-lg bg-black/70 backdrop-blur-md border border-ink-700 text-[10px] font-extrabold uppercase tracking-wider text-ink-100 hover:border-white/30 transition",
          triggerClassName
        )}
      >
        <TriggerIcon
          size={12}
          strokeWidth={1.8}
          style={
            activeTool === "vertical"
              ? { transform: "rotate(90deg)" }
              : undefined
          }
        />
        {!hideChevron && (
          <ChevronDown
            className={cn("w-3 h-3 transition-transform", open && "rotate-180")}
          />
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Drawing tools"
          className={cn(
            "absolute left-0 top-full mt-1 z-30 p-0.5 rounded-xl bg-black/95 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[190px] max-h-[130px] overflow-y-auto",
            menuClassName
          )}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* ── Buy/Sell bubbles — FIRST ROW, above the shape tools. A
              checkbox, not a radio: it is a persistent overlay, not one of
              the mutually-exclusive drawing modes below, and the menu stays
              OPEN on click so it can be toggled and seen. Rendered only when
              the host wires it (live room). ── */}
          {onToggleTradeBubbles && (
            <>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={!!showTradeBubbles}
                onClick={() => onToggleTradeBubbles()}
                data-testid="chart-bubbles-toggle"
                className={cn(
                  "w-full flex items-center gap-2 px-2.5 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider transition text-left",
                  showTradeBubbles
                    ? "bg-white/15 text-white"
                    : "text-ink-300 hover:bg-white/10 hover:text-white"
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border text-[9px] leading-none",
                    showTradeBubbles
                      ? "border-green-400 bg-green-400/20 text-green-300"
                      : "border-ink-600 text-transparent"
                  )}
                >
                  ✓
                </span>
                Show Buy/Sell Bubbles
              </button>
              <div className="my-0.5 h-px bg-white/10" />
            </>
          )}

          {/* Shape tools — radio-style: clicking selects + closes. */}
          {DRAWING_TOOLS.map(({ id, label, Icon }) => {
            const selected = id === activeTool;
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onSelectTool(id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full flex items-center gap-2 px-2.5 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider transition text-left",
                  selected
                    ? "bg-white/15 text-white"
                    : "text-ink-300 hover:text-white hover:bg-ink-800"
                )}
              >
                <Icon
                  size={12}
                  strokeWidth={1.8}
                  style={
                    id === "vertical"
                      ? { transform: "rotate(90deg)" }
                      : undefined
                  }
                />
                <span className="flex-1">{label}</span>
                {selected && <Check size={12} className="text-green-300" />}
              </button>
            );
          })}

          {/* Divider */}
          <div className="my-0.5 mx-2 h-px bg-ink-800" aria-hidden />

          {/* Magnet snap — toggle. Stays open so the user can flip
              it without re-opening the menu. */}
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={magnet}
            onClick={onToggleMagnet}
            className={cn(
              "w-full flex items-center gap-2 px-2.5 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider transition text-left",
              magnet
                ? "bg-white/15 text-white"
                : "text-ink-300 hover:text-white hover:bg-ink-800"
            )}
          >
            <Magnet size={12} strokeWidth={1.8} />
            <span className="flex-1">Magnet snap</span>
            <span
              className={cn(
                "h-3.5 w-7 rounded-full inline-flex items-center transition px-0.5",
                magnet ? "bg-green-500/40" : "bg-ink-800"
              )}
              aria-hidden
            >
              <span
                className={cn(
                  "h-2.5 w-2.5 rounded-full bg-white transition-transform",
                  magnet && "translate-x-3"
                )}
              />
            </span>
          </button>

          {/* Annotation color — 5 swatches inline. Click sets the
              color and closes the menu. */}
          <div className="px-2.5 py-1 flex items-center gap-2">
            <Palette size={12} strokeWidth={1.8} className="text-ink-300" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-ink-300">
              Color
            </span>
            <div className="ml-auto flex items-center gap-1">
              {DRAWING_COLORS.map((c) => {
                const isActive = c === drawingColor;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      onChangeColor(c);
                      setOpen(false);
                    }}
                    aria-label={`Use color ${c}`}
                    aria-pressed={isActive}
                    className={cn(
                      "h-3.5 w-3.5 rounded-sm ring-1 transition hover:scale-110",
                      isActive
                        ? "ring-white"
                        : "ring-white/20 hover:ring-white/60"
                    )}
                    style={{ backgroundColor: c }}
                  />
                );
              })}
            </div>
          </div>

          {/* Divider */}
          <div className="my-0.5 mx-2 h-px bg-ink-800" aria-hidden />

          {/* Clear all — destructive action. Snaps the active
              tool back to crosshair so the chart stays usable. */}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClearDrawings();
              onSelectTool("crosshair");
              setOpen(false);
            }}
            className="w-full flex items-center gap-2 px-2.5 h-8 rounded-lg text-[11px] font-extrabold uppercase tracking-wider text-rose-300 hover:text-rose-200 hover:bg-rose-500/10 transition text-left"
          >
            <Eraser size={12} strokeWidth={1.8} />
            Clear all drawings
          </button>
        </div>
      )}
    </div>
  );
}

/** Drawing overlay — an SVG layer parked over the chart canvas.
 *  Pointer-events-auto only when a shape tool is active; otherwise
 *  pointer-events-none so the chart's own crosshair + scroll/zoom
 *  pass straight through. Each tool has its own gesture:
 *    • trend / fib / rectangle — drag from anchor to release
 *    • horizontal / vertical    — click to drop a single line
 *    • text                     — click + prompt for content
 *  Uses native DOM event listeners (not React handlers) on the
 *  layer ref so the listeners aren't subject to React's synthetic
 *  event batching or capture/bubbling quirks that can swallow
 *  events when a sibling sets pointer-events on the same frame as
 *  the click. The handler closes over an `activeToolRef` mirror
 *  of the prop so it always sees the LATEST tool without
 *  re-binding. */
// Exported for reuse by the live-room v2 ContentSlot chart.
export function ChartDrawingLayer({
  activeTool,
  drawingColor,
  magnet,
  drawings,
  onDrawingsChange,
  className,
}: {
  activeTool: DrawingTool;
  drawingColor: string;
  magnet: boolean;
  drawings: Drawing[];
  onDrawingsChange: (next: Drawing[]) => void;
  className?: string;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef<Drawing | null>(null);
  const [draft, setDraft] = useState<Drawing | null>(null);

  // Stable refs to the latest active tool + drawings + callback so
  // the native pointer handlers don't need to re-bind every render
  // (re-binding mid-drag would drop pointer capture).
  const activeToolRef = useRef(activeTool);
  const drawingsRef = useRef(drawings);
  const onDrawingsChangeRef = useRef(onDrawingsChange);
  const drawingColorRef = useRef(drawingColor);
  const magnetRef = useRef(magnet);
  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);
  useEffect(() => {
    drawingsRef.current = drawings;
  }, [drawings]);
  useEffect(() => {
    onDrawingsChangeRef.current = onDrawingsChange;
  }, [onDrawingsChange]);
  useEffect(() => {
    drawingColorRef.current = drawingColor;
  }, [drawingColor]);
  useEffect(() => {
    magnetRef.current = magnet;
  }, [magnet]);

  // Tools that need pointer input on the overlay. Crosshair (and
  // the toggle/no-op tools) leave the layer transparent so chart
  // interactions pass through.
  const isShapeTool =
    activeTool === "trend" ||
    activeTool === "horizontal" ||
    activeTool === "vertical" ||
    activeTool === "fib" ||
    activeTool === "rectangle" ||
    activeTool === "text";

  // Native pointer-event wiring. Bound once on mount; the
  // handlers read the LATEST tool / drawings / callback via the
  // refs above so we never need to re-bind. setPointerCapture on
  // pointerdown keeps the gesture flowing even if the cursor
  // leaves the layer.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;

    function coords(e: PointerEvent) {
      const rect = layer!.getBoundingClientRect();
      const m = magnetRef.current;
      return {
        x: snapCoord(e.clientX - rect.left, m),
        y: snapCoord(e.clientY - rect.top, m),
      };
    }

    function down(e: PointerEvent) {
      const tool = activeToolRef.current;
      const shape =
        tool === "trend" ||
        tool === "horizontal" ||
        tool === "vertical" ||
        tool === "fib" ||
        tool === "rectangle" ||
        tool === "text";
      if (!shape) return;
      e.preventDefault();
      try {
        layer!.setPointerCapture(e.pointerId);
      } catch {
        /* setPointerCapture can throw on some browsers if the
           pointer isn't active yet — safe to ignore. */
      }
      const { x, y } = coords(e);
      const list = drawingsRef.current;
      const cb = onDrawingsChangeRef.current;
      const color = drawingColorRef.current;

      // Single-click tools — append immediately.
      if (tool === "horizontal") {
        cb([
          ...list,
          {
            id: `d-${Date.now()}`,
            type: "horizontal",
            x1: 0,
            y1: y,
            x2: 0,
            y2: y,
            color,
          },
        ]);
        return;
      }
      if (tool === "vertical") {
        cb([
          ...list,
          {
            id: `d-${Date.now()}`,
            type: "vertical",
            x1: x,
            y1: 0,
            x2: x,
            y2: 0,
            color,
          },
        ]);
        return;
      }
      if (tool === "text") {
        const text = window.prompt("Annotation text:");
        if (!text) return;
        cb([
          ...list,
          {
            id: `d-${Date.now()}`,
            type: "text",
            x1: x,
            y1: y,
            x2: x,
            y2: y,
            text,
            color,
          },
        ]);
        return;
      }

      // Two-step (drag) tools — open a draft, finalize on
      // pointer-up. Keep the draft in BOTH a ref (so the move /
      // up handlers can read it without a re-render) and React
      // state (so the SVG paints the in-progress shape).
      const next: Drawing = {
        id: `d-${Date.now()}`,
        type: tool as Drawing["type"],
        x1: x,
        y1: y,
        x2: x,
        y2: y,
        color,
      };
      draftRef.current = next;
      setDraft(next);
    }

    function move(e: PointerEvent) {
      if (!draftRef.current) return;
      const { x, y } = coords(e);
      const updated: Drawing = { ...draftRef.current, x2: x, y2: y };
      draftRef.current = updated;
      setDraft(updated);
    }

    function up(e: PointerEvent) {
      if (!draftRef.current) return;
      try {
        layer!.releasePointerCapture(e.pointerId);
      } catch {
        /* releasePointerCapture is safe to ignore on error. */
      }
      const final = draftRef.current;
      draftRef.current = null;
      setDraft(null);
      const dx = Math.abs(final.x2 - final.x1);
      const dy = Math.abs(final.y2 - final.y1);
      // Discard zero-length drags (treat as a click).
      if (dx + dy > 4) {
        onDrawingsChangeRef.current([...drawingsRef.current, final]);
      }
    }

    layer.addEventListener("pointerdown", down);
    layer.addEventListener("pointermove", move);
    layer.addEventListener("pointerup", up);
    layer.addEventListener("pointercancel", up);
    return () => {
      layer.removeEventListener("pointerdown", down);
      layer.removeEventListener("pointermove", move);
      layer.removeEventListener("pointerup", up);
      layer.removeEventListener("pointercancel", up);
    };
  }, []);

  return (
    <div
      ref={layerRef}
      // touch-none disables the browser's default touch gestures
      // (scroll/zoom) while a shape tool is active so a finger
      // drag draws instead of panning.
      className={cn(
        "touch-none",
        isShapeTool ? "pointer-events-auto" : "pointer-events-none",
        className
      )}
      data-active-tool={activeTool}
      style={{
        cursor: isShapeTool ? "crosshair" : "default",
      }}
    >
      <svg
        className="absolute inset-0 w-full h-full"
        style={{ overflow: "visible" }}
        pointerEvents="none"
      >
        {drawings.map((d) => (
          <DrawingShape key={d.id} drawing={d} />
        ))}
        {draft && <DrawingShape drawing={draft} preview />}
      </svg>
    </div>
  );
}

function DrawingShape({
  drawing,
  preview,
}: {
  drawing: Drawing;
  preview?: boolean;
}) {
  // Each drawing carries its own color (baked in at create time)
  // so historical shapes don't repaint when the user picks a new
  // color for future ones. Default-fallback for legacy entries.
  const stroke = drawing.color ?? DEFAULT_DRAWING_COLOR;
  const strokeOpacity = preview ? 0.65 : 1;
  switch (drawing.type) {
    case "trend":
      return (
        <line
          x1={drawing.x1}
          y1={drawing.y1}
          x2={drawing.x2}
          y2={drawing.y2}
          stroke={stroke}
          strokeWidth={1.5}
          strokeOpacity={strokeOpacity}
        />
      );
    case "horizontal":
      return (
        <line
          x1="0"
          y1={drawing.y1}
          x2="100%"
          y2={drawing.y1}
          stroke={stroke}
          strokeWidth={1}
          strokeDasharray="4,4"
          strokeOpacity={strokeOpacity}
        />
      );
    case "vertical":
      return (
        <line
          x1={drawing.x1}
          y1="0"
          x2={drawing.x1}
          y2="100%"
          stroke={stroke}
          strokeWidth={1}
          strokeDasharray="4,4"
          strokeOpacity={strokeOpacity}
        />
      );
    case "rectangle": {
      const x = Math.min(drawing.x1, drawing.x2);
      const y = Math.min(drawing.y1, drawing.y2);
      const width = Math.abs(drawing.x2 - drawing.x1);
      const height = Math.abs(drawing.y2 - drawing.y1);
      return (
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          stroke={stroke}
          strokeWidth={1.5}
          strokeOpacity={strokeOpacity}
          fill={stroke}
          fillOpacity={preview ? 0.08 : 0.12}
        />
      );
    }
    case "fib": {
      const yMin = Math.min(drawing.y1, drawing.y2);
      const yMax = Math.max(drawing.y1, drawing.y2);
      const range = yMax - yMin;
      const xMin = Math.min(drawing.x1, drawing.x2);
      const xMax = Math.max(drawing.x1, drawing.x2);
      const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
      return (
        <g strokeOpacity={strokeOpacity}>
          {levels.map((level, i) => {
            const y = yMin + range * level;
            return (
              <g key={i}>
                <line
                  x1={xMin}
                  y1={y}
                  x2={xMax}
                  y2={y}
                  stroke={stroke}
                  strokeWidth={0.75}
                  strokeDasharray="3,3"
                />
                <text
                  x={xMin + 4}
                  y={y - 2}
                  fontSize="9"
                  fill={stroke}
                  fontWeight="bold"
                >
                  {(level * 100).toFixed(1)}%
                </text>
              </g>
            );
          })}
        </g>
      );
    }
    case "text":
      return (
        <text
          x={drawing.x1}
          y={drawing.y1}
          fontSize="11"
          fill={stroke}
          fillOpacity={strokeOpacity}
          fontWeight="bold"
        >
          {drawing.text}
        </text>
      );
    default:
      return null;
  }
}

/** Sliders-style pictogram for the Chart Tools trigger. Three rows
 *  of a horizontal scale + a small knob on each so it reads as
 *  "controls / indicators tools" at icon scale. */
function ChartToolsIcon() {
  return (
    <svg
      width="14"
      height="10"
      viewBox="0 0 14 10"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      fill="none"
      aria-hidden="true"
    >
      <line x1="1" y1="2" x2="13" y2="2" />
      <line x1="1" y1="5" x2="13" y2="5" />
      <line x1="1" y1="8" x2="13" y2="8" />
      <circle cx="9.5" cy="2" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="4" cy="5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="11" cy="8" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Chart Tools dropdown — pinned next to the chart-type selector.
 *  Renders four checkbox-style toggle rows (RSI / MACD / Bollinger
 *  Bands / Moving Average), each prefixed with a small swatch in the
 *  line colour the indicator will render as on the chart. The button
 *  itself is compact: icon + chevron, no text — sized to match
 *  CandlestickIcon for visual rhythm with its sibling trigger. */
// Exported for reuse by the live-room v2 ContentSlot chart.
export function ChartToolsSelector({
  value,
  onChange,
  className,
  hideChevron,
  triggerClassName,
  menuClassName,
}: {
  value: ChartIndicators;
  onChange: (next: ChartIndicators) => void;
  className?: string;
  /** Hide the trailing dropdown-arrow glyph. Default shows it. */
  hideChevron?: boolean;
  /** Extra classes on the trigger button (e.g. opacity). */
  triggerClassName?: string;
  /** Extra classes on the popover menu (e.g. opacity). */
  menuClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Chart tools"
        className={cn(
          "flex items-center gap-1 px-2 h-7 rounded-lg bg-black/70 backdrop-blur-md border border-ink-700 text-[10px] font-extrabold uppercase tracking-wider text-green-200 hover:border-green-400/50 transition",
          triggerClassName
        )}
        style={{ textShadow: "0 0 4px rgba(74,222,128,0.4)" }}
      >
        <ChartToolsIcon />
        {!hideChevron && (
          <ChevronDown
            className={cn("w-3 h-3 transition-transform", open && "rotate-180")}
          />
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Chart tools"
          className={cn(
            "absolute left-0 top-full mt-1 z-30 p-1 rounded-xl bg-black/90 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[168px]",
            menuClassName
          )}
        >
          {CHART_TOOLS_OPTIONS.map((opt) => {
            const on = value[opt.id];
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                onClick={() => onChange({ ...value, [opt.id]: !on })}
                className={cn(
                  "w-full flex items-center gap-2 px-2 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider transition",
                  on ? "text-white" : "text-ink-400 hover:text-white hover:bg-ink-800"
                )}
              >
                {/* Color swatch — matches the indicator's line color
                    so the user can map menu rows to chart lines. */}
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 rounded-full shrink-0"
                  style={{
                    backgroundColor: opt.swatch,
                    boxShadow: on ? `0 0 6px ${opt.swatch}cc` : undefined,
                  }}
                />
                <span className="flex-1 text-left">{opt.label}</span>
                {/* Compact on/off marker. */}
                <span
                  aria-hidden
                  className={cn(
                    "shrink-0 text-[9px]",
                    on ? "text-green-300" : "text-ink-600"
                  )}
                >
                  {on ? "ON" : "OFF"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
