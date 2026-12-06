"use client";
// The chart's timeframe, as a box in the chart's corner row, right after the
// chart-tools trigger (founder, 2026-12-06). It took the place of the row of
// timeframe buttons that sat under the chart, which is what lets the chart
// run down to the foot of its card. The box is a compact square showing the
// timeframe in use; its menu lists every timeframe, the one in use filled.
//
// It is the same dropdown as the chart tools one: the trigger, panel and row
// styles are that file's, and it closes on Escape or on a press anywhere
// outside it (a press on the candles included, so a drag of the chart is
// never fought by a menu lying over it).
//
// A timeframe reads as the venue names it ("5m", "1h", "1d"), and LIVE as it
// is. The month the Confidence timeframe can put the chart on reads "1M": the
// capital is what tells it from the minute, which the old upper-cased row
// could not.
//
// This file must never: decide what a timeframe means (the tab owns that:
// LIVE is one-minute candles in the chart's live mode), or store the choice
// (it never was stored).
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/features/max-ai/host";
import {
  CHART_TOOLS_PANEL_CLASS,
  chartToolsRowClass,
  chartToolsTriggerClass,
} from "@/features/max-ai/standalone/ChartTools";

export function ChartTimeframeBox<T extends string>({
  value,
  options,
  onPick,
  className,
}: {
  /** The timeframe the chart is on. It need not be one of `options` (the
   *  Confidence timeframe's month is not): the box still shows it, and no row
   *  of the menu is filled. */
  value: T;
  /** The menu's rows, in the order they read. */
  options: readonly T[];
  onPick: (next: T) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  return (
    <div
      ref={rootRef}
      data-chart-timeframe
      className={cn("relative shrink-0", className)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Chart timeframe: ${value}`}
        title="Timeframe"
        // The triggers' own chip, squared: as wide as it is tall, and wider
        // only for a name that needs it (15m, LIVE).
        className={cn(chartToolsTriggerClass(open), "min-w-7 justify-center px-1 text-[11px] font-bold tabular-nums text-white")}
      >
        {value}
      </button>
      {open && (
        <div id={menuId} role="group" aria-label="Chart timeframe" className={cn(CHART_TOOLS_PANEL_CLASS, "min-w-[72px]")}>
          {options.map((t) => {
            const on = t === value;
            return (
              <button
                key={t}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setOpen(false);
                  if (!on) onPick(t);
                }}
                className={chartToolsRowClass(on)}
              >
                {t}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
