"use client";
// The Liquidations dropdown: the second control in the chart's top-left corner,
// immediately right of the chart-tools extender. It holds the switch that lays
// the liquidation clusters on the chart and the timeframe they are read over.
//
// It is the same control as ChartTools — trigger, panel, row and pill classes
// are imported from it, not re-typed — because the founder's design is locked:
// a second dropdown must not look like a second design.
//
// The on/off flag is ChartTools' stored "liquidations" tool (same key, same
// default of off), so a reader who had the layer on before this dropdown
// existed still has it on. The timeframe is NOT held here: it is the page's one
// liquidation range, the Signals card's own, handed in with its setter. 1D here
// is that card's 24H. Whether the menu is open is not stored: unlike the tools
// column it is opened to change one thing and left.
//
// Under the timeframe it can carry one more row: what the outside source
// RECORDED as liquidated over that timeframe ("Liquidated 1D · Longs $33.3M ·
// Shorts $99.2M · CoinGlass") — past liquidations, said as such, never where
// the bands sit. Only when the source answered for that very timeframe; with
// no answer there is no row and nothing in its place.
//
// This file must never: hold a range of its own, read the liquidation data,
// draw on the chart, or touch storage during render.
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { LIQ_EXCHANGES, type LiqExchange, type LiqRange } from "../core/analysisTypes";
import { cn } from "../host";
import type { RecordedLiquidationsRow } from "./LiquidationUnderlay";
import { HEAT_GRADIENT, compactUsd } from "./liquidationChart";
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

/** The page's ranges under the names a chart uses. The ids are the Signals
 *  card's own; only the first one's name differs (its 24H is a chart's 1D). */
export const LIQUIDATION_TIMEFRAMES: { id: LiqRange; label: string }[] = [
  { id: "24h", label: "1D" },
  { id: "1w", label: "1W" },
  { id: "1m", label: "1M" },
];
export const liquidationTimeframeLabel = (range: LiqRange) =>
  LIQUIDATION_TIMEFRAMES.find((t) => t.id === range)?.label ?? "";

/** Two sides, two colours: a green half and a rose half. Filled when the layer
 *  is on, hollow when it is off — the shape carries the state, not the hue. */
function Mark({ lit }: { lit: boolean }) {
  return (
    <span
      aria-hidden
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border-[1.5px]"
      style={{
        borderColor: `${LONG} ${SHORT} ${SHORT} ${LONG}`,
        background: lit ? `linear-gradient(90deg, ${LONG} 50%, ${SHORT} 50%)` : "transparent",
      }}
    />
  );
}

/** The venue on the "Liquidated" row: none for every exchange, "Selected"
 *  for Sigma's own venue (it is never named outside the exchange picker),
 *  otherwise the picker's own label. */
export function recordedVenueLabel(e: LiqExchange): string | null {
  if (e === "all") return null;
  if (e === "hyperliquid") return "Selected";
  return LIQ_EXCHANGES.find((x) => x.id === e)?.label ?? null;
}

/** Lay it beside <ChartTools> in the corner's row. */
export function LiquidationTools({
  range,
  onRange,
  recorded = null,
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
  className?: string;
}) {
  const on = useChartTools().tools.includes("liquidations");
  const [expanded, setExpanded] = useState(false);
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
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        aria-controls={expanded ? groupId : undefined}
        aria-label={`Liquidations, ${on ? "on" : "off"}`}
        title="Liquidations"
        data-liquidation-trigger={on ? "on" : "off"}
        // No visible border on this trigger (founder, 2026-11-21). The border is
        // made transparent rather than removed so the button keeps the tools
        // trigger's exact size and nothing beside it shifts.
        className={cn(chartToolsTriggerClass(expanded), "border-transparent hover:border-transparent")}
      >
        <Mark lit={on} />
        <span className="text-[11px] font-bold">Liquidations</span>
        <ChevronDown size={13} aria-hidden className={cn("transition-transform duration-150", expanded && "rotate-180")} />
      </button>
      {expanded && (
        <div id={groupId} role="group" aria-label="Liquidations" className={CHART_TOOLS_PANEL_CLASS}>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label="Show on chart, Liquidations"
            onClick={() => setChartTool("liquidations", !on)}
            className={chartToolsRowClass(on)}
          >
            <Mark lit={on} />
            <span className="flex-1 truncate text-left">Show on chart</span>
            {/* The trigger already says what this is; the row says what the
                switch does. */}
            <span aria-hidden className={cn("shrink-0 text-[10px]", on ? "text-[#4ade80]" : "text-[#8b938b]")}>
              {on ? "On" : "Off"}
            </span>
          </button>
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
                className={cn(chartToolsRowClass(false), "cursor-default whitespace-nowrap hover:bg-transparent hover:text-[#8b938b]")}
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
