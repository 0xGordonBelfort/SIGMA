"use client";
// The price scale's controls (founder, 2026-12-06), in the corner where the
// chart's two axes meet: A, L and a settings wheel, with the scale's settings
// as a panel that pops up over the chart.
//
//   A      fits the prices to the candles in view. On by default. A drag on
//          the price axis sets the scale by hand and puts it off (the chart
//          reports that; MaxChart); A, or a double-click on the axis, fits it
//          again.
//   L      draws the prices on a logarithmic scale.
//   wheel  opens the panel: Reset price scale; Auto, Lock price to bar ratio,
//          Scale price chart only, Invert scale; Regular, Percent, Indexed to
//          100, Logarithmic; Move scale to left; Labels, Lines, Plus button;
//          More settings. A tick marks what is in use.
//
// WHAT ACTS (the polish pass, 2026-12-06: "panel row bindings"):
//   Reset price scale (⌥R)   everything below back to how the chart loads.
//   Auto                      fits the prices to what is in view.
//   Scale price chart only    Auto fits the candles alone; without it (the
//                             default, and how the chart always fitted) it
//                             fits the indicator lines drawn over them too.
//   Invert scale (⌥I)         prices run downward.
//   Regular / Percent (⌥P) / Indexed to 100 / Logarithmic (⌥L)
//                             one of four. Percent and Indexed read from the
//                             first candle in view (the chart library's own
//                             rule). ⌥P and ⌥L switch between their mode and
//                             Regular.
//   More settings…            closes this panel and opens the chart's own
//                             settings, Chart tools.
// The four shortcuts are bound while a chart with these controls is on the
// page and the reader is not typing in a field (ChartStage).
// WHAT DOES NOT ACT YET, and only keeps its tick or does nothing: Lock price
// to bar ratio, Move scale to left, Labels, Lines and Plus button. Each
// needs more than one of the chart library's own options (a second scale
// with every layer drawn over the chart moved to it, labels and lines that
// are not the library's, a control at the crosshair), so they wait for the
// mockup's own bindings to be agreed first.
//
// The controls belong to the base chart, like the chart tools: they never
// depend on the analysis layer or on who is looking. The scale itself is not
// stored: fresh candles (another market, another timeframe) are fitted afresh.
//
// This file must never: touch the chart (the caller hands the two settings to
// MaxChart), or draw anything on it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronRight, Hexagon } from "lucide-react";
import { cn } from "../host";
import { CHART_TOOLS_FOCUS } from "./ChartTools";
import { DEFAULT_CHART_SCALE, type ChartScaleMode, type ChartScaleState } from "./chartScaleState";

// The scale's state, how it loads and what its shortcuts do live in
// chartScaleState.ts (no drawing there, so it can be checked on its own).
export { DEFAULT_CHART_SCALE, chartScaleShortcut, type ChartScaleMode, type ChartScaleState } from "./chartScaleState";

const OPT = (on: boolean) =>
  cn(
    "flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded text-[11px] font-bold leading-none transition",
    on ? "bg-[#1e221e] text-white" : "text-[#8b938b] hover:text-white",
    CHART_TOOLS_FOCUS
  );

/** A, L and the wheel. Lay it in the chart's corner box (MaxChart's `corner`). */
export function ChartScaleCorner({
  scale,
  onScale,
  open,
  onOpen,
}: {
  scale: ChartScaleState;
  onScale: (next: ChartScaleState) => void;
  /** The settings panel is open. */
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  return (
    <div data-chart-scale role="group" aria-label="Price scale" className="flex h-full w-full cursor-default items-center justify-center gap-0.5">
      <button
        type="button"
        aria-pressed={scale.auto}
        aria-label="Auto: fit the prices to the candles in view"
        title="Auto (fits data to screen)"
        onClick={() => onScale({ ...scale, auto: !scale.auto })}
        className={OPT(scale.auto)}
      >
        A
      </button>
      <button
        type="button"
        aria-pressed={scale.mode === "log"}
        aria-label="Logarithmic price scale"
        title="Logarithmic"
        onClick={() => onScale({ ...scale, mode: scale.mode === "log" ? "regular" : "log" })}
        className={OPT(scale.mode === "log")}
      >
        L
      </button>
      <button
        type="button"
        aria-expanded={open}
        aria-label="Price scale settings"
        title="Price scale settings"
        onClick={() => onOpen(!open)}
        className={OPT(open)}
      >
        <Hexagon size={12} aria-hidden strokeWidth={2} />
      </button>
    </div>
  );
}

type RowKey = "lock" | "plus";
const ROW =
  "flex h-7 w-full items-center gap-2.5 whitespace-nowrap px-2.5 pr-3 text-left text-[12px] font-semibold text-[#c9d1c9] transition hover:bg-[#1e221e] hover:text-white";
const HINT = "shrink-0 text-[11px] font-medium text-[#8b938b]";
const RULE = <div role="separator" className="my-[3px] h-px bg-[#232723]" />;

function Row({
  role = "menuitem",
  checked,
  label,
  hint,
  icon,
  onClick,
}: {
  role?: "menuitem" | "menuitemcheckbox" | "menuitemradio";
  /** Undefined for a row that carries no tick. */
  checked?: boolean;
  label: string;
  hint?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button type="button" role={role} aria-checked={checked} onClick={onClick} className={cn(ROW, CHART_TOOLS_FOCUS)}>
      <span aria-hidden className="flex w-3.5 shrink-0 justify-center">
        {icon ?? (checked ? <Check size={14} strokeWidth={2.5} /> : null)}
      </span>
      <span className="min-w-0 flex-1">{label}</span>
      {hint != null && <span className={HINT}>{hint}</span>}
    </button>
  );
}

/** The scale's settings. Lay it over the chart, above the corner (MaxChart's
 *  `cornerPanel`); it closes on Escape and on a press anywhere but on it and
 *  on the corner's controls. */
export function ChartScalePanel({
  scale,
  onScale,
  onClose,
  onMore,
}: {
  scale: ChartScaleState;
  onScale: (next: ChartScaleState) => void;
  onClose: () => void;
  /** "More settings…": the caller closes this panel and opens the chart's
   *  own settings. Without it the row does nothing. */
  onMore?: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  // The rows that only keep their tick for now (see the header).
  const [ticks, setTicks] = useState<Record<RowKey, boolean>>({ lock: false, plus: true });
  const flip = (k: RowKey) => setTicks((t) => ({ ...t, [k]: !t[k] }));
  const setMode = (mode: ChartScaleMode) => onScale({ ...scale, mode });

  useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (ref.current?.contains(target) || target?.closest?.("[data-chart-scale]")) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Price scale settings"
      data-chart-scale-panel
      className="w-[264px] cursor-default overflow-y-auto rounded-lg border border-[#2c322c] bg-[#151815] py-1 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)]"
      style={{ maxHeight: "100%" }}
    >
      <Row
        label="Reset price scale"
        hint="⌥ R"
        onClick={() => {
          setTicks({ lock: false, plus: true });
          onScale(DEFAULT_CHART_SCALE);
        }}
      />
      {RULE}
      <Row role="menuitemcheckbox" checked={scale.auto} label="Auto (fits data to screen)" onClick={() => onScale({ ...scale, auto: !scale.auto })} />
      <Row role="menuitemcheckbox" checked={ticks.lock} label="Lock price to bar ratio" onClick={() => flip("lock")} />
      <Row role="menuitemcheckbox" checked={scale.only} label="Scale price chart only" onClick={() => onScale({ ...scale, only: !scale.only })} />
      <Row role="menuitemcheckbox" checked={scale.invert} label="Invert scale" hint="⌥ I" onClick={() => onScale({ ...scale, invert: !scale.invert })} />
      {RULE}
      <Row role="menuitemradio" checked={scale.mode === "regular"} label="Regular" onClick={() => setMode("regular")} />
      <Row role="menuitemradio" checked={scale.mode === "percent"} label="Percent" hint="⌥ P" onClick={() => setMode("percent")} />
      <Row role="menuitemradio" checked={scale.mode === "indexed"} label="Indexed to 100" onClick={() => setMode("indexed")} />
      <Row role="menuitemradio" checked={scale.mode === "log"} label="Logarithmic" hint="⌥ L" onClick={() => setMode("log")} />
      {RULE}
      <Row label="Move scale to left" />
      {RULE}
      <Row label="Labels" hint={<ChevronRight size={13} aria-hidden />} />
      <Row label="Lines" hint={<ChevronRight size={13} aria-hidden />} />
      <Row role="menuitemcheckbox" checked={ticks.plus} label="Plus button" onClick={() => flip("plus")} />
      {RULE}
      <Row label="More settings…" icon={<Hexagon size={14} strokeWidth={2} className="text-[#8b938b]" />} onClick={onMore} />
    </div>
  );
}
