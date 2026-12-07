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
// RECORDED as liquidated over that timeframe — past liquidations, said as
// such, never where the bands sit. Only when the source answered for that
// very timeframe; with no answer there is no row and nothing in its place.
// THE ROW (founder, 2026-12-07: "Drop the one D label since the selected
// timeframe is already highlighted green. Put Longs and Shorts on a single
// line with their dollar amounts, not stacked. Make that Longs Shorts text
// bolder and slightly larger without changing the bubble's width or height.
// Remove the CoinGlass attribution completely."): "Liquidated" (and the
// exchange, when one is picked) on its first line, then ONE line, "Longs
// $108.0M · Shorts $242.7M", at 12px and the heaviest weight. Two lines of
// 16px, as the row was when it wrapped ("Liquidated 1D · Longs $108.0M ·
// Shorts" over "$242.7M · CoinGlass"), so the menu is the size it was. The
// source is not named here any more; the popover a level opens still names
// whose bands they are.
//
// This file must never: hold a range or an exchange of its own, read the liquidation data,
// draw on the chart, or touch storage during render.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { LIQ_EXCHANGES, type LiqExchange, type LiqRange } from "../core/analysisTypes";
import { cn } from "../host";
import type { RecordedLiquidationsRow } from "./LiquidationUnderlay";
import { useChartFit } from "./chartRowRoom";
import { HEAT_GRADIENT, compactUsd, cycleExchange } from "./liquidationChart";
import {
  CHART_TOOLS_FOCUS,
  CHART_TOOLS_PANEL_CLASS,
  LIQUIDATION_LAYERS,
  chartToolsPillClass,
  chartToolsRowClass,
  chartToolsTriggerClass,
  liquidationLayers,
  setChartTool,
  setLiquidationLayer,
  useChartTools,
} from "./ChartTools";

const LONG = "#4ade80";
const SHORT = "#fb7185";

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
  traderClusters = null,
  locked = false,
  className,
}: {
  /** What the page has for the Trader clusters layer. Absent or null: nothing,
   *  so the row cannot be pressed and reads "Soon". `sample`: the clusters are
   *  the demo switch's sample, and the row says so. */
  traderClusters?: { sample: boolean } | null;
  /** The caller's gate (Perps: a viewer without the subscription; the perps
   *  mockup's Round 13). True: the chip is greyed out and takes no input —
   *  its box reads off whatever is stored, its menu cannot open, and the
   *  keyboard cannot reach it. The stored choice is left as it is. */
  locked?: boolean;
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
  className?: string;
}) {
  const toolState = useChartTools();
  const on = toolState.tools.includes("liquidations") && !locked;
  const layers = liquidationLayers(toolState);
  const [wanted, setExpanded] = useState(false);
  const expanded = wanted && !locked;
  // Where the open menu sits: inside the chart, whatever its width. It drops
  // from this chip, at most PANEL_MAX_W wide, and on a narrow chart it is
  // made narrower and slid left so its right edge stays PANEL_INSET inside
  // the chart (it would otherwise run over the order book and be cut).
  // Measured before paint on open and whenever the window resizes.
  const [panelBox, setPanelBox] = useState<{ left: number; width: number } | null>(null);
  // On a chart too narrow for the corner row and the analysis controls side
  // by side the row, this menu included, is drawn `fit` times its size
  // (chartRowRoom.ts): the cap and the insets are then drawn at that size,
  // and what is written back is in the row's own px. Placed again when the
  // fit changes, which comes after the window's 'resize'.
  const fit = useChartFit();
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
      const inset = PANEL_INSET * fit;
      const drawnW = Math.max(0, Math.min(PANEL_MAX_W * fit, box.width - 2 * inset));
      // Slide left only as far as needed, never past the chart's left edge.
      const drawnLeft = Math.max(box.left + inset - chip.left, Math.min(0, box.right - inset - drawnW - chip.left));
      const width = drawnW / fit;
      const left = drawnLeft / fit;
      setPanelBox((b) => (b && b.left === left && b.width === width ? b : { left, width }));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [expanded, fit]);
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
  const doneVenue = done ? recordedVenueLabel(done.exchange) : null;

  const cycles = exchange !== undefined && onExchange !== undefined;
  // Only an answered "cannot split" fixes it: while a pick's answer is out
  // (perExchange undefined) the cycler stays enabled, keeps focus and reads
  // the stored choice, as the Signals select does.
  const fixed = perExchange === false;
  const shownExchange: LiqExchange = fixed ? "all" : (exchange ?? "all");
  const shownLabel = LIQ_EXCHANGES.find((x) => x.id === shownExchange)?.label ?? "All";
  const step = (by: 1 | -1) => {
    if (!onExchange || fixed) return;
    onExchange(cycleExchange(shownExchange, by));
  };

  return (
    <div
      ref={rootRef}
      data-liquidation-locked={locked || undefined}
      aria-disabled={locked || undefined}
      // `inert`: no pointer, no focus, nothing for assistive technology to
      // press. Greyed, so it reads as unavailable rather than broken.
      inert={locked || undefined}
      className={cn("relative", locked && "pointer-events-none opacity-45", className)}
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
          aria-label="Liquidations"
          title="Liquidations"
          className={cn(PART, "gap-1 px-1.5")}
        >
          <span className="text-[11px] font-bold">Liquidations</span>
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
          {/* THE FOUR LAYERS (founder, 2026-12-06), first in the panel, above
              the exchange row: a switch for each part of the layer, drawn as
              the tools menu draws its rows. A layer the page has no data for
              (Trader clusters, without `traderClusters`) is there, says what
              it would show, and cannot be switched (it takes no press and
              reads "Soon"). Each row's bubble says what
              it does: under the row, inside the menu's width, over whatever
              is below it, on hover and on keyboard focus. The box on the
              chip stays the master: off hides every layer and keeps these
              choices. */}
          <div
            role="group"
            aria-label="Layers"
            data-liquidation-layers
            className="mb-0.5 flex flex-col gap-0.5 border-b border-[#232723] pb-1"
          >
            {LIQUIDATION_LAYERS.map((l) => {
              // A layer that needs data the page did not hand over cannot be
              // pressed, and is not on whatever is stored.
              const usable = !l.needsData || traderClusters != null;
              const layerOn = usable && layers[l.key];
              const hintId = `${groupId}-${l.key}`;
              return (
                <div key={l.key} className="group/layer relative">
                  <button
                    type="button"
                    data-liquidation-layer={l.key}
                    aria-pressed={usable ? layerOn : undefined}
                    aria-disabled={usable ? undefined : true}
                    aria-describedby={hintId}
                    onClick={usable ? () => setLiquidationLayer(l.key, !layerOn) : undefined}
                    className={cn(
                      chartToolsRowClass(layerOn),
                      !usable && "cursor-default text-[#646c64] hover:bg-transparent hover:text-[#646c64]"
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border-[1.5px]",
                        layerOn ? "border-[#4ade80] bg-[#4ade80]" : usable ? "border-[#646c64]" : "border-[#3a403a]"
                      )}
                    />
                    <span className="flex-1 truncate text-left">{l.label}</span>
                    {/* The demo switch's sample is marked where it is switched,
                        as the Holders tab marks its sample rows. */}
                    {l.needsData && traderClusters?.sample && (
                      <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-[#646c64]">Demo data</span>
                    )}
                    <span
                      aria-hidden
                      className={cn("shrink-0 text-[10px]", layerOn ? "text-[#4ade80]" : usable ? "text-[#8b938b]" : "text-[#646c64]")}
                    >
                      {usable ? (layerOn ? "On" : "Off") : "Soon"}
                    </span>
                  </button>
                  <span
                    role="tooltip"
                    id={hintId}
                    className="pointer-events-none absolute inset-x-1 top-full z-20 mt-0.5 hidden whitespace-normal rounded-lg border border-[#2c322c] bg-[#1e221e] px-[9px] py-1.5 text-[11px] font-medium leading-[15px] text-[#c9d1c9] shadow-[0_8px_24px_rgba(0,0,0,0.5)] group-focus-within/layer:block group-hover/layer:block"
                  >
                    {l.hint}
                  </span>
                </div>
              );
            })}
          </div>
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
                  "h-auto min-h-7 cursor-default flex-col items-start gap-0 py-1 leading-4 hover:bg-transparent hover:text-[#8b938b]"
                )}
              >
                {/* What the figures are: liquidations already recorded, over
                    the timeframe lit above (so it is not said again here),
                    and on which exchange when one is picked. */}
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <span>Liquidated</span>
                  {doneVenue !== null && (
                    <>
                      <span aria-hidden>·</span>
                      <span>{doneVenue}</span>
                    </>
                  )}
                </span>
                {/* Both sides with their dollars, on ONE line. */}
                <span data-liquidation-recorded-sides className="flex items-center gap-2 whitespace-nowrap text-[12px] font-extrabold">
                  <span style={{ color: LONG }}>Longs</span>
                  <span className="text-white">{compactUsd(done.longUsd)}</span>
                  <span aria-hidden>·</span>
                  <span style={{ color: SHORT }}>Shorts</span>
                  <span className="text-white">{compactUsd(done.shortUsd)}</span>
                </span>
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
