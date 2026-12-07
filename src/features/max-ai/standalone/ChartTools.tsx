"use client";
// The chart-tools extender for the standalone chart: a small arrow button in
// the chart's top-left corner that drops a short column of indicator toggles.
//
// It mirrors Sigma's existing control — `ChartToolsSelector` in
// src/components/launchpad/LaunchCandleChart.tsx: sliders pictogram + down
// arrow pinned top-left, a column menu under it with one swatch per tool in
// the line's colour and an On / Off word, closed by Escape or by a press
// anywhere outside it (so it never sits over the candles while the reader is
// working the chart). That component
// is NOT imported: its module pulls in the launch modal's data hooks and paints
// with the themed `ink-*` scale, and this chart lives outside the themed app
// shell. The look is re-created here in literal house hex instead.
//
// The menu's first row is the Candles | Line choice: how the price itself is
// drawn is a property of the base chart like the tools are, so it is stored
// with them and every chart on the page shows the same one.
//
// This file must never: read or name the analysis layer (the tools belong to
// the base chart and work with it on or off, for anyone), draw anything on the
// chart itself (MaxChart does that), touch storage during render, or offer a
// tool the chart cannot draw from the candles it holds.
//
// Liquidations is the one tool that is not arithmetic of the candles: its
// bands come from the page's liquidation read. It has its own dropdown beside
// this one (LiquidationTools.tsx) and no row here. Its on/off flag still lives
// in THIS store, under the key it always had, so a reader who had it on keeps
// it on and nothing has to be migrated; this menu only leaves it out of its
// rows and its count. The trigger, panel, row and pill styles are exported so
// the second dropdown is the same control, not a look-alike.
// LIQUIDATIONS IS ON BY DEFAULT (founder, 2026-12-06: the liquidation layers
// on by default; it was off until someone switched it on). A reader's own
// choice still wins: from now on a press on its box is stored as a choice
// (`liquidationsChosen`), on or off, and a stored "off" stays off. A list
// stored BEFORE the choice was recorded cannot say whether Liquidations was
// ever switched off — it was off for everyone who had not switched it on —
// so such a list counts as no choice, and the layer is on.
import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import { CandlestickChart, ChevronDown, LineChart, SlidersHorizontal } from "lucide-react";
import { cn } from "../host";

/** In the order the menu reads. Colours are the lines' own: the three EMAs use
 *  the colours the pre-trade chart already draws them in. */
export const CHART_TOOLS = [
  // Not a row of this menu (see MENU_TOOLS): listed so the stored flag stays
  // a known key. `color` is the long side's.
  { key: "liquidations", label: "Liquidations", color: "#4ade80" },
  { key: "rsi", label: "RSI (14)", color: "#c9d1c9" },
  { key: "ema9", label: "EMA 9", color: "#eab308" },
  { key: "ema21", label: "EMA 21", color: "#38bdf8" },
  { key: "ema50", label: "EMA 50", color: "#c084fc" },
  { key: "ema200", label: "EMA 200", color: "#fb923c" },
  // MACD was dropped from Max AI entirely (founder, 2026-11-28). A stored
  // "macd" flag is an unknown key now and parseStoredChartTools drops it.
  { key: "volume", label: "Volume", color: "#4ade80" },
] as const;
export type ChartToolKey = (typeof CHART_TOOLS)[number]["key"];

/** Candles a tool needs before it has a single value to draw. A tool the
 *  current series cannot fill is left out of the row rather than shown dead. */
export const CHART_TOOL_MIN_BARS: Record<ChartToolKey, number> = {
  liquidations: 1,
  rsi: 15,
  ema9: 9,
  ema21: 21,
  ema50: 50,
  ema200: 200,
  volume: 1,
};

/** How the price is drawn: one candle per interval, or a line through the
 *  closes. */
export const CHART_VIEWS = [
  { key: "candles", label: "Candles", Icon: CandlestickChart },
  { key: "line", label: "Line", Icon: LineChart },
] as const;
export type ChartView = (typeof CHART_VIEWS)[number]["key"];

/** THE LIQUIDATIONS MENU'S FOUR LAYERS (founder, 2026-12-06: "four toggles —
 *  trader clusters, side-rail bands, liquidation levels, and heatmap — each
 *  with a hover bubble showing what it does … all on by default"), in the
 *  menu's order. Each is one part of the liquidation layer the chart draws
 *  from the page's ONE liquidation read (LiquidationUnderlay.tsx):
 *    heat      the colour under the candles: the bands' fill, or an outside
 *              map's cells across time;
 *    levels    what a level says: its size and side under the pointer (or
 *              pinned), and the line on the three largest;
 *    rail      a bar at the plot's right edge for each level, as long as the
 *              level is large;
 *    clusters  other traders' entries, stops and liquidation prices, as tags
 *              on the plot's left edge (TraderClusterLayer.tsx). It is the
 *              one layer that does not come from the liquidation read: the
 *              page hands the chart its trader clusters, or does not
 *              (`needsData`). Without them the row is drawn, says what it
 *              would show, and cannot be switched: a switch that drew
 *              nothing would be a lie. On Perps they are the market's
 *              most active traders, read from the venue's public data
 *              (perps/traderClusterData.ts), or the demo switch's sample
 *              (perps/traderClustersDemo.ts). They are never called Sigma's
 *              traders: they are not Sigma's users.
 *  The flags live in the chart tools' store, as Liquidations' own always
 *  did.
 *
 *  WHICH ARE ON WITH NOTHING STORED (`on`; founder, 2026-12-07: "set
 *  sidebands and liquidation levels as the only two toggles on by default.
 *  Trader clusters and heat map start off"; all four were on until then).
 *  A reader's own press still wins either way: a layer they switched off is
 *  stored in `liquidationLayersOff` and one they switched on in
 *  `liquidationLayersOn`. A layer in neither list was never pressed and
 *  takes its default, so a list stored while all four were on by default
 *  keeps what its reader switched off and starts the other two as above. */
export const LIQUIDATION_LAYERS = [
  {
    key: "clusters",
    label: "Trader clusters",
    hint: "Dotted lines where this market's most active traders entered, set stops or would be liquidated, with their count and size.",
    needsData: true,
    on: false,
  },
  {
    key: "rail",
    label: "Side bands",
    hint: "A bar beside the price scale for each liquidation level. Longer holds more.",
    needsData: false,
    on: true,
  },
  {
    key: "levels",
    label: "Liquidation levels",
    hint: "Each level's size and side as you point at it, and a line on the three largest.",
    needsData: false,
    on: true,
  },
  {
    key: "heat",
    label: "Heat map",
    hint: "Colour under the candles where leveraged positions would be liquidated. Brighter holds more.",
    needsData: false,
    on: false,
  },
] as const;
export type LiquidationLayerKey = (typeof LIQUIDATION_LAYERS)[number]["key"];
const KNOWN_LAYERS = new Set<string>(LIQUIDATION_LAYERS.map((l) => l.key));

export interface ChartToolsState {
  expanded: boolean;
  tools: ChartToolKey[];
  view: ChartView;
  /** The reader's own choice for Liquidations, once they have made one: true
   *  = switched on, false = switched off. Absent: never chosen, and the
   *  default (on) stands. `tools` always agrees with it. */
  liquidationsChosen?: boolean;
  /** The Liquidations layers the reader switched off. Absent: none. In the
   *  menu's order, without repeats. */
  liquidationLayersOff?: LiquidationLayerKey[];
  /** The Liquidations layers the reader switched on. Absent: none. In the
   *  menu's order, without repeats, and never one that is also switched
   *  off. A layer in neither list takes its default (LIQUIDATION_LAYERS'
   *  `on`). */
  liquidationLayersOn?: LiquidationLayerKey[];
}

export const CHART_TOOLS_STORAGE_KEY = "sigma:perps:chart-tools:v1";
/** With nothing stored: the volume band, as the chart showed before the
 *  extender existed, and the liquidation layer (on by default since
 *  2026-12-06; drawn only on a chart that is handed a liquidation read). */
export const DEFAULT_CHART_TOOLS: ChartToolsState = Object.freeze({
  expanded: false,
  tools: ["liquidations", "volume"] as ChartToolKey[],
  view: "candles",
});

const KNOWN = new Set<string>(CHART_TOOLS.map((t) => t.key));
/** The rows of this menu: every tool but Liquidations, which has its own. */
const MENU_TOOLS = CHART_TOOLS.filter((t) => t.key !== "liquidations");

/** Stored text → state. Anything that is not exactly the expected shape falls
 *  back field by field; unknown and repeated keys are dropped and the rest are
 *  returned in the row's order, so a hand-edited value cannot break the chart.
 *  Liquidations follows the reader's recorded choice when there is one, and
 *  is on when there is none (see the file's head), whatever the stored list
 *  says about it. */
export function parseStoredChartTools(raw: string | null | undefined): ChartToolsState {
  if (!raw) return DEFAULT_CHART_TOOLS;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return DEFAULT_CHART_TOOLS;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return DEFAULT_CHART_TOOLS;
  const o = v as { expanded?: unknown; tools?: unknown; view?: unknown };
  const expanded = typeof o.expanded === "boolean" ? o.expanded : DEFAULT_CHART_TOOLS.expanded;
  // Entries written before the view existed simply lack it: candles, as then.
  const view: ChartView = o.view === "line" ? "line" : DEFAULT_CHART_TOOLS.view;
  const o2 = v as { liquidationsChosen?: unknown };
  const chosen = typeof o2.liquidationsChosen === "boolean" ? o2.liquidationsChosen : undefined;
  const o3 = v as { liquidationLayersOff?: unknown; liquidationLayersOn?: unknown };
  /** A stored list of layers: the known ones, in the menu's order, once. */
  const layerList = (list: unknown): LiquidationLayerKey[] =>
    Array.isArray(list) ? LIQUIDATION_LAYERS.map((l) => l.key).filter((k) => list.includes(k)) : [];
  const off = layerList(o3.liquidationLayersOff);
  // A layer in both lists (only a hand-edited value can say so) is off.
  const on = layerList(o3.liquidationLayersOn).filter((k) => !off.includes(k));
  const choice = {
    ...(chosen === undefined ? {} : { liquidationsChosen: chosen }),
    ...(off.length > 0 ? { liquidationLayersOff: off } : {}),
    ...(on.length > 0 ? { liquidationLayersOn: on } : {}),
  };
  /** The list with Liquidations as chosen, or on with no choice; it is the
   *  first key in the row's order. */
  const withLiquidations = (keys: readonly ChartToolKey[]): ChartToolKey[] => {
    const rest = keys.filter((k) => k !== "liquidations");
    return (chosen ?? true) ? ["liquidations", ...rest] : rest;
  };
  if (!Array.isArray(o.tools)) return { expanded, tools: withLiquidations(DEFAULT_CHART_TOOLS.tools), view, ...choice };
  const picked = new Set(o.tools.filter((k): k is string => typeof k === "string" && KNOWN.has(k)));
  return { expanded, tools: withLiquidations(CHART_TOOLS.map((t) => t.key).filter((k) => picked.has(k))), view, ...choice };
}

// ── One small store, so every chart on the page shows the same choice ───────
// useSyncExternalStore rather than state + effect: the server snapshot is the
// default, storage is first read on the client after hydration, never in a
// server render.
let cached: ChartToolsState | null = null;
const listeners = new Set<() => void>();

function readState(): ChartToolsState {
  if (cached) return cached;
  try {
    cached = parseStoredChartTools(window.localStorage.getItem(CHART_TOOLS_STORAGE_KEY));
  } catch {
    cached = DEFAULT_CHART_TOOLS; // storage blocked: the choice lasts for the visit
  }
  return cached;
}
function writeState(next: ChartToolsState) {
  cached = next;
  try {
    window.localStorage.setItem(CHART_TOOLS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked or full: keep the in-memory choice */
  }
  listeners.forEach((fn) => fn());
}
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== CHART_TOOLS_STORAGE_KEY) return;
    cached = parseStoredChartTools(e.newValue);
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}
const defaultState = () => DEFAULT_CHART_TOOLS;

/** The reader's stored chart tools. With `enabled` false nothing is read and
 *  the default comes back, so a chart without the extender costs no storage. */
export function useChartTools(enabled = true): ChartToolsState {
  return useSyncExternalStore(subscribe, enabled ? readState : defaultState, defaultState);
}

/** Turns one stored tool on or off. For the Liquidations dropdown, which
 *  keeps its flag in this store; an event handler's call, never a render's.
 *  For Liquidations the press is also recorded as the reader's own choice,
 *  so a later load keeps it against the default. */
export function setChartTool(key: ChartToolKey, on: boolean) {
  const cur = readState();
  const choice = key === "liquidations" ? { liquidationsChosen: on } : {};
  if (cur.tools.includes(key) === on && (key !== "liquidations" || cur.liquidationsChosen === on)) return;
  const next = new Set(cur.tools);
  if (on) next.add(key);
  else next.delete(key);
  writeState({ ...cur, tools: CHART_TOOLS.map((t) => t.key).filter((k) => next.has(k)), ...choice });
}

/** Opens or closes the chart tools' menu from outside it (the price scale's
 *  "More settings…" opens it); an event handler's call. */
export function setChartToolsExpanded(expanded: boolean) {
  const cur = readState();
  if (cur.expanded !== expanded) writeState({ ...cur, expanded });
}

/** Which of the Liquidations layers are on: the reader's own press where
 *  they made one (switched off beats switched on), the layer's default
 *  where they did not. A layer that needs data the page did not hand over is
 *  still not drawn (ChartStage) and its row cannot be pressed (the menu):
 *  that is the page's to say, not the store's. */
export function liquidationLayers(state: ChartToolsState): Record<LiquidationLayerKey, boolean> {
  const off = new Set<string>(state.liquidationLayersOff ?? []);
  const on = new Set<string>(state.liquidationLayersOn ?? []);
  const out = {} as Record<LiquidationLayerKey, boolean>;
  for (const l of LIQUIDATION_LAYERS) out[l.key] = off.has(l.key) ? false : on.has(l.key) ? true : l.on;
  return out;
}

/** `state` with one Liquidations layer pressed on or off. The press is
 *  recorded as the reader's own choice, on or off, so a later load keeps it
 *  against the default, whichever way the default goes. The same state back
 *  when the layer already is as pressed and already recorded so. Pure. */
export function withLiquidationLayer(state: ChartToolsState, key: LiquidationLayerKey, on: boolean): ChartToolsState {
  if (!KNOWN_LAYERS.has(key)) return state;
  const off = new Set<string>(state.liquidationLayersOff ?? []);
  const chosenOn = new Set<string>(state.liquidationLayersOn ?? []);
  if (on ? chosenOn.has(key) && !off.has(key) : off.has(key) && !chosenOn.has(key)) return state;
  (on ? chosenOn : off).add(key);
  (on ? off : chosenOn).delete(key);
  const list = (set: Set<string>) => LIQUIDATION_LAYERS.map((l) => l.key).filter((k) => set.has(k));
  const { liquidationLayersOff: _off, liquidationLayersOn: _on, ...rest } = state;
  void _off;
  void _on;
  const offList = list(off);
  const onList = list(chosenOn);
  return {
    ...rest,
    ...(offList.length > 0 ? { liquidationLayersOff: offList } : {}),
    ...(onList.length > 0 ? { liquidationLayersOn: onList } : {}),
  };
}

/** Switches one Liquidations layer on or off; an event handler's call. */
export function setLiquidationLayer(key: LiquidationLayerKey, on: boolean) {
  const cur = readState();
  const next = withLiquidationLayer(cur, key, on);
  if (next !== cur) writeState(next);
}

export const CHART_TOOLS_FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
const FOCUS = CHART_TOOLS_FOCUS;

// The four pieces of the dropdown, shared with LiquidationTools.
export const chartToolsTriggerClass = (expanded: boolean) =>
  cn(
    "flex h-7 items-center gap-1 rounded-lg border border-[#232723] bg-[#151815]/90 px-2 text-[#c9d1c9] backdrop-blur-sm transition hover:border-white/20 hover:text-white",
    expanded && "border-white/20 text-white",
    FOCUS
  );
export const CHART_TOOLS_PANEL_CLASS =
  "absolute left-0 top-full mt-1 flex w-max min-w-[168px] max-w-[calc(100vw-2rem)] animate-sigma-overlay-in flex-col gap-0.5 rounded-xl border border-[#232723] bg-[#0e100e]/95 p-1 shadow-xl shadow-black/60 backdrop-blur-sm";
export const chartToolsRowClass = (on: boolean) =>
  cn(
    "flex h-7 w-full items-center gap-2 rounded-lg px-2 text-[11px] font-bold tabular-nums transition",
    on ? "bg-[#1e221e] text-white" : "text-[#8b938b] hover:bg-[#151815] hover:text-white",
    FOCUS
  );
export const chartToolsPillClass = (on: boolean) =>
  cn(
    "flex h-7 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-bold tabular-nums transition",
    on ? "bg-[#1e221e] text-white" : "text-[#8b938b] hover:bg-[#151815] hover:text-white",
    FOCUS
  );

/** The extender. Lay it inside a `relative` chart box; it pins itself to the
 *  top-left corner, clear of the price axis (right) and the attribution logo
 *  (bottom-left). */
export function ChartTools({
  barCount,
  className,
}: {
  /** Candles on the chart — decides which tools can be drawn at all. */
  barCount: number;
  className?: string;
}) {
  const { expanded, tools, view } = useChartTools();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const groupId = useId();

  const setExpanded = useCallback((next: boolean) => writeState({ ...readState(), expanded: next }), []);
  const toggle = useCallback((key: ChartToolKey) => {
    const cur = readState();
    const on = new Set(cur.tools);
    if (on.has(key)) on.delete(key);
    else on.add(key);
    writeState({ ...cur, tools: CHART_TOOLS.map((t) => t.key).filter((k) => on.has(k)) });
  }, []);

  const setView = useCallback((next: ChartView) => {
    const cur = readState();
    if (cur.view !== next) writeState({ ...cur, view: next });
  }, []);

  // A press anywhere outside closes the menu, as on Sigma's other charts —
  // including a press on the candles, so a drag of the chart is never fought
  // by a menu lying over it.
  useEffect(() => {
    if (!expanded) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setExpanded(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [expanded, setExpanded]);

  const offered = MENU_TOOLS.filter((t) => barCount >= CHART_TOOL_MIN_BARS[t.key]);
  const shown = offered.filter((t) => tools.includes(t.key)).length;

  return (
    <div
      ref={rootRef}
      className={cn("absolute left-2 top-2 z-10", className)}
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
        // Only while the menu exists: an id that points at nothing is worse
        // than no reference.
        aria-controls={expanded ? groupId : undefined}
        aria-label={`Chart tools, ${shown} shown`}
        title="Chart tools"
        className={chartToolsTriggerClass(expanded)}
      >
        <SlidersHorizontal size={13} aria-hidden />
        <ChevronDown
          size={13}
          aria-hidden
          className={cn("transition-transform duration-150", expanded && "rotate-180")}
        />
      </button>
      {expanded && (
        <div
          id={groupId}
          role="group"
          aria-label="Chart tools"
          className={CHART_TOOLS_PANEL_CLASS}
        >
          {/* Two pressed-state buttons rather than one switch: both names stay
              readable, and the pressed one is marked by fill, weight and
              aria-pressed, not by colour alone. */}
          <div
            role="group"
            aria-label="Price drawn as"
            className="mb-0.5 flex gap-0.5 border-b border-[#232723] pb-1"
          >
            {CHART_VIEWS.map(({ key, label, Icon }) => {
              const on = view === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setView(key)}
                  className={chartToolsPillClass(on)}
                >
                  <Icon size={13} aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>
          {offered.map((t) => {
            const on = tools.includes(t.key);
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(t.key)}
                className={chartToolsRowClass(on)}
              >
                {/* Filled when shown, hollow when not — the shape and the word
                    carry the state; the colour only says which line it is. */}
                <span
                  aria-hidden
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border-[1.5px]"
                  style={{ borderColor: t.color, backgroundColor: on ? t.color : "transparent" }}
                />
                <span className="flex-1 truncate text-left">{t.label}</span>
                <span aria-hidden className={cn("shrink-0 text-[10px]", on ? "text-[#4ade80]" : "text-[#8b938b]")}>
                  {on ? "On" : "Off"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
