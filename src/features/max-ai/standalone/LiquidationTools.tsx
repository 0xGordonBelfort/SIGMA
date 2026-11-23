"use client";
// The Liquidations chip: the second control in the chart's top-left corner,
// immediately right of the chart-tools extender. One compact chip, left to
// right (founder, 2026-11-23): a checkbox that lays the liquidation clusters on
// the chart; "Liquidations" with its arrow, which opens the panel (the
// leverage key and the timeframe they are read over); and the exchange
// cycler — the current exchange's name and a small arrow, each press the next
// exchange in the picker's order, wrapping back to All. No dropdown for the
// exchange: it cycles.
//
// It is the same control as ChartTools — trigger, panel, row and pill classes
// are imported from it, not re-typed — because the founder's design is locked:
// a second dropdown must not look like a second design.
//
// The on/off flag is ChartTools' stored "liquidations" tool (same key, same
// default of off), so a reader who had the layer on before this dropdown
// existed still has it on. The timeframe is NOT held here: it is the page's one
// liquidation range, the Signals card's own, handed in with its setter. Nor is
// the exchange: it is the page's one exchange choice (the Signals card's
// selector, the same stored value), handed in with its setter. 1D here
// is that card's 24H. Whether the menu is open is not stored: unlike the tools
// column it is opened to change one thing and left.
//
// Under the timeframe it can carry one more row: what the outside source
// RECORDED as liquidated over that timeframe ("Liquidated 1D · Longs $33.3M ·
// Shorts $99.2M · CoinGlass") — past liquidations, said as such, never where
// the bands sit. Only when the source answered for that very timeframe; with
// no answer there is no row and nothing in its place.
//
// The Data row (founder, 2026-11-23): Real / Sample for the heatmap, for every
// visitor. Real is the default and draws exactly what the source chain gives;
// Sample draws the documented-shape sample around the current price. The
// choice is the page's one data mode (useLiquidationHeat's store), handed in
// with its setter. While Sample is on the chip says so with a small yellow
// "Sample" tag beside "Liquidations": sample data must never read as real.
// The "Liquidated" row stays the real source's figures either way.
//
// This file must never: hold a range, an exchange or a data mode of its own,
// read the liquidation data, draw on the chart, or touch storage during render.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { LIQ_EXCHANGES, type LiqExchange, type LiqRange } from "../core/analysisTypes";
import { cn } from "../host";
import type { LiqDataMode } from "../liquidations/sampleMode";
import type { RecordedLiquidationsRow } from "./LiquidationUnderlay";
import { HEAT_GRADIENT, compactUsd, cycleExchange } from "./liquidationChart";
import {
  CHART_TOOLS_FOCUS,
  CHART_TOOLS_PANEL_CLASS,
  chartToolsPillClass,
  chartToolsRowClass,
  chartToolsTriggerClass,
  setChartTool,
  useChartTools,
} from "./ChartTools";

const LONG = "#4ade80";
const SHORT = "#fb7185";
/** The app's "not current / not real" yellow (the strip's Stale tag). */
const SAMPLE_TAG = "#eab308";

export const LIQUIDATION_DATA_MODES: { id: LiqDataMode; label: string }[] = [
  { id: "real", label: "Real" },
  { id: "sample", label: "Sample" },
];

/** The page's ranges under the names a chart uses. The ids are the Signals
 *  card's own; only the first one's name differs (its 24H is a chart's 1D). */
/** The Liquidations menu's widest, and the air it keeps from the chart's
 *  edges when the chart is narrower than that. */
const PANEL_MAX_W = 300;
const PANEL_INSET = 8;

export const LIQUIDATION_TIMEFRAMES: { id: LiqRange; label: string }[] = [
  { id: "24h", label: "1D" },
  { id: "1w", label: "1W" },
  { id: "1m", label: "1M" },
];
export const liquidationTimeframeLabel = (range: LiqRange) =>
  LIQUIDATION_TIMEFRAMES.find((t) => t.id === range)?.label ?? "";

/** The venue on the "Liquidated" row: none for every exchange, "Selected"
 *  for Sigma's own venue (it is never named outside the exchange picker),
 *  otherwise the picker's own label. */
export function recordedVenueLabel(e: LiqExchange): string | null {
  if (e === "all") return null;
  if (e === "hyperliquid") return "Selected";
  return LIQ_EXCHANGES.find((x) => x.id === e)?.label ?? null;
}

/** Lay it beside <ChartTools> in the corner's row. */
/** The chip's three parts sit inside one chip; each is its own button. */
const PART = cn("flex h-full items-center rounded-lg transition hover:text-white", CHART_TOOLS_FOCUS);
function Divider() {
  return <span aria-hidden className="h-3.5 w-px shrink-0 bg-[#232723]" />;
}

export function LiquidationTools({
  range,
  onRange,
  recorded = null,
  exchange,
  onExchange,
  perExchange,
  dataMode,
  onDataMode,
  className,
}: {
  /** What the outside source recorded as liquidated, for the row under the
   *  timeframe. Drawn only when it is for the timeframe selected. */
  recorded?: RecordedLiquidationsRow | null;
  /** The clusters are Sigma's own model. Not shown: no "est." on the
   *  heatmap (founder, 2026-11-23). */
  estimated: boolean;
  /** The page's one liquidation range and its setter. Without them the
   *  timeframe pills are not offered (there is nothing for them to set). */
  range?: LiqRange;
  onRange?: (r: LiqRange) => void;
  /** The page's one exchange choice and its setter, for the cycler. Without
   *  a setter the cycler is not drawn. */
  exchange?: LiqExchange;
  onExchange?: (e: LiqExchange) => void;
  /** False = the route answered that no connected source can split by
   *  exchange: the cycler is disabled and reads All. Absent = not known yet
   *  (an answer is still out): the cycler stays usable and shows `exchange`. */
  perExchange?: boolean;
  /** The page's one Real / Sample choice and its setter, for the Data row.
   *  Without a setter the row is not drawn; "sample" tags the chip. */
  dataMode?: LiqDataMode;
  onDataMode?: (m: LiqDataMode) => void;
  className?: string;
}) {
  const on = useChartTools().tools.includes("liquidations");
  const [expanded, setExpanded] = useState(false);
  // Where the open menu sits: inside the chart, whatever its width. It drops
  // from this chip, at most PANEL_MAX_W wide, and on a narrow chart it is
  // made narrower and slid left so its right edge stays PANEL_INSET inside
  // the chart (it would otherwise run over the order book and be cut).
  // Measured before paint on open and whenever the window resizes.
  const [panelBox, setPanelBox] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!expanded) {
      setPanelBox(null);
      return;
    }
    const place = () => {
      const root = rootRef.current;
      // The chip sits in ChartStage's corner row, which sits in the stage.
      const stage = root?.parentElement?.parentElement;
      if (!root || !stage) return;
      const chip = root.getBoundingClientRect();
      const box = stage.getBoundingClientRect();
      const width = Math.max(0, Math.min(PANEL_MAX_W, box.width - 2 * PANEL_INSET));
      // Slide left only as far as needed, never past the chart's left edge.
      const left = Math.max(box.left + PANEL_INSET - chip.left, Math.min(0, box.right - PANEL_INSET - width - chip.left));
      setPanelBox((b) => (b && b.left === left && b.width === width ? b : { left, width }));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [expanded]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const groupId = useId();

  // A press anywhere outside closes it, as the tools menu does — including a
  // press on the candles and a press on the tools trigger beside it, so the
  // two menus are never open over each other.
  useEffect(() => {
    if (!expanded) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setExpanded(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [expanded]);

  const done = recorded !== null && range !== undefined && recorded.range === range ? recorded : null;
  const doneLabel = done ? `Liquidated ${liquidationTimeframeLabel(done.range)}` : "";
  const doneVenue = done ? recordedVenueLabel(done.exchange) : null;

  const cycles = exchange !== undefined && onExchange !== undefined;
  // Only an answered "cannot split" fixes it: while a pick's answer is out
  // (perExchange undefined) the cycler stays enabled, keeps focus and reads
  // the stored choice, as the Signals select does.
  const fixed = perExchange === false;
  const shownExchange: LiqExchange = fixed ? "all" : (exchange ?? "all");
  const shownLabel = LIQ_EXCHANGES.find((x) => x.id === shownExchange)?.label ?? "All";
  const sample = dataMode === "sample";
  const step = (by: 1 | -1) => {
    if (!onExchange || fixed) return;
    onExchange(cycleExchange(shownExchange, by));
  };

  return (
    <div
      ref={rootRef}
      className={cn("relative", className)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !expanded) return;
        e.stopPropagation();
        setExpanded(false);
        triggerRef.current?.focus();
      }}
    >
      {/* One chip: the trigger's own look, border kept transparent (no
          visible border, founder 2026-11-21), so it stays the row's h-7 and
          nothing beside it shifts. The two parts (the checkbox and the
          menu trigger) are buttons inside it. */}
      <div
        data-liquidation-trigger={on ? "on" : "off"}
        className={cn(chartToolsTriggerClass(expanded), "gap-0 border-transparent px-0 hover:border-transparent")}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          aria-label="Show liquidations on chart"
          onClick={() => setChartTool("liquidations", !on)}
          className={cn(PART, "pl-2 pr-1.5")}
        >
          <span
            aria-hidden
            className={cn(
              "flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]",
              on ? "border-[#4ade80] bg-[#4ade80] text-[#0e100e]" : "border-[#646c64] bg-transparent"
            )}
          >
            {on && <Check size={9} strokeWidth={4} />}
          </span>
        </button>
        <Divider />
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          aria-controls={expanded ? groupId : undefined}
          aria-label={sample ? "Liquidations (sample data)" : "Liquidations"}
          title={sample ? "Liquidations · the heatmap is sample data, not market data" : "Liquidations"}
          className={cn(PART, "gap-1 px-1.5")}
        >
          <span className="text-[11px] font-bold">Liquidations</span>
          {/* Sample data never reads as real: a compact tag while it is on. */}
          {sample && (
            <span data-liquidation-sample-tag aria-hidden className="text-[9px] font-bold leading-none" style={{ color: SAMPLE_TAG }}>
              Sample
            </span>
          )}
          <ChevronDown size={13} aria-hidden className={cn("transition-transform duration-150", expanded && "rotate-180")} />
        </button>
      </div>
      {expanded && (
        // Never wider than 300px nor than the window allows: on a narrow
        // chart the menu must not run over the order book. What does not fit
        // on a line wraps (the recorded row below) instead of widening it.
        <div
          id={groupId}
          role="group"
          aria-label="Liquidations"
          className={cn(CHART_TOOLS_PANEL_CLASS, "max-w-[min(300px,calc(100vw-2rem))]")}
          // A FIXED width (the most it may be, narrower only on a narrow
          // chart): sized to its content, the menu changed width with every
          // exchange (the "Liquidated" line's figures and venue), and every
          // row with it.
          style={panelBox ? { left: panelBox.left, width: panelBox.width, maxWidth: panelBox.width } : { width: PANEL_MAX_W }}
        >
          {/* The exchange: the current venue and a small arrow; each press
              steps to the next (Shift+press or ArrowLeft steps back), wrapping
              to All. No list: just cycling (founder, 2026-11-23). It sets
              the page's one exchange choice, the Signals card's too. */}
          {cycles && (
            <div
              data-liquidation-exchange-row
              className="flex items-center justify-between gap-3 px-2 py-1 text-[10px] font-semibold text-[#8b938b]"
            >
              <span>Exchange</span>
              <button
                type="button"
                data-liquidation-exchange={shownExchange}
                disabled={fixed}
                aria-label={fixed ? "Exchange: All." : `Exchange: ${shownLabel}. Press for the next exchange.`}
                onClick={(e) => step(e.shiftKey ? -1 : 1)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  e.preventDefault();
                  step(e.key === "ArrowLeft" ? -1 : 1);
                }}
                // A FIXED box (founder, 2026-11-23): never flex-1 (which made
                // it stretch and re-centre with the menu's width), and its
                // names left-aligned in it, so cycling moves nothing.
                className={cn(
                  chartToolsPillClass(false),
                  "h-6 flex-none justify-between gap-0.5 px-2",
                  fixed && "cursor-not-allowed text-[#646c64] hover:text-[#646c64]"
                )}
              >
                {/* Every name laid in one cell, only the current one seen, so
                    the box is as wide as the longest name (Hyperliquid) at
                    all times. */}
                <span className="grid text-[11px] font-bold">
                  {LIQ_EXCHANGES.map((x) => (
                    <span
                      key={x.id}
                      aria-hidden
                      className={cn("col-start-1 row-start-1 text-left", x.id !== shownExchange && "invisible")}
                    >
                      {x.label}
                    </span>
                  ))}
                </span>
                <ChevronRight size={12} aria-hidden />
              </button>
            </div>
          )}
          {/* The data: Real (the source chain, the default) or Sample (the
              documented-shape sample around the current price). Laid out
              like the Exchange row; the page's one data mode. */}
          {onDataMode && (
            <div
              data-liquidation-data-row
              className="flex items-center justify-between gap-3 px-2 py-1 text-[10px] font-semibold text-[#8b938b]"
            >
              <span>Data</span>
              <div role="group" aria-label="Heatmap data" className="flex gap-0.5">
                {LIQUIDATION_DATA_MODES.map((m) => {
                  const active = (dataMode ?? "real") === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      data-liquidation-data={m.id}
                      aria-pressed={active}
                      onClick={() => onDataMode(m.id)}
                      className={cn(chartToolsPillClass(active), "h-6 flex-none px-2", active && m.id === "sample" && "text-[#eab308]")}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {/* The heatmap's key: the bands' ramp, least to most leverage. */}
          <div data-liquidation-key className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold text-[#8b938b]">
            <span>Low</span>
            <span aria-hidden className="h-1.5 flex-1 rounded-full" style={{ backgroundImage: HEAT_GRADIENT }} />
            <span>High leverage</span>
          </div>
          {range !== undefined && onRange && (
            <div role="group" aria-label="Timeframe" className="mt-0.5 flex gap-0.5 border-t border-[#232723] pt-1">
              {LIQUIDATION_TIMEFRAMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={range === t.id}
                  onClick={() => onRange(t.id)}
                  className={chartToolsPillClass(range === t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {done && (
            <div className="mt-0.5 border-t border-[#232723] pt-1">
              <p
                data-liquidation-recorded
                className={cn(
                  chartToolsRowClass(false),
                  "h-auto min-h-7 cursor-default flex-wrap gap-x-2 gap-y-0.5 py-1 leading-4 hover:bg-transparent hover:text-[#8b938b]"
                )}
              >
                <span>{doneLabel}</span>
                <span aria-hidden>·</span>
                {doneVenue !== null && (
                  <>
                    <span>{doneVenue}</span>
                    <span aria-hidden>·</span>
                  </>
                )}
                <span style={{ color: LONG }}>Longs</span>
                <span className="text-white">{compactUsd(done.longUsd)}</span>
                <span aria-hidden>·</span>
                <span style={{ color: SHORT }}>Shorts</span>
                <span className="text-white">{compactUsd(done.shortUsd)}</span>
                <span aria-hidden>·</span>
                {done.source.url ? (
                  <a
                    href={done.source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`text-white underline decoration-[#8b938b] underline-offset-2 hover:text-[#4ade80] ${CHART_TOOLS_FOCUS}`}
                  >
                    {done.source.name}
                  </a>
                ) : (
                  <span className="text-white">{done.source.name}</span>
                )}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
