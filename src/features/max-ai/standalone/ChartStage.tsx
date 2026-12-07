"use client";
// A chart with the Max AI overlay on it, plus the loading / empty / error
// states of the chart itself. Shared by the standalone view and the previews.
//
// With `tools` on, the chart-tools extender sits in the chart's top-left corner
// and this component owns the tool choice (stored per browser by ChartTools);
// the legacy `indicators` prop is then ignored. The tools belong to the base
// chart: they must never depend on whether the overlay is on, or on who is
// looking.
//
// `liveMode` / `livePrice` make the chart tick (MaxChart) and `fills` draws the
// reader's own filled trades on the price pane (FillDots). All three are
// optional, and a caller that passes none of them gets the chart exactly as it
// was before they existed. The fills are the reader's account, not analysis:
// they are drawn whether the overlay is on or off. `orders` adds the reader's
// open limit orders to the same layer, on the same terms.
//
// `liquidations` (with `tools`) puts the Liquidations dropdown beside the tools
// one and, while the reader has it on, lays the clusters UNDER the candles with
// their size labels over them (LiquidationUnderlay). The layer is mounted only
// then: off, or with no clusters, it costs nothing.
//
// `cornerExtra` (with `tools`) is chrome the caller puts at the end of that
// corner row, right of Liquidations (Perps: the P&L, founder 2026-11-23, and
// with a position open the TP / SL and close chips; the caller owns their
// pointer events and any popover they drop). `cornerExtraWidth` is how much wider it makes the corner that
// fill dots and liquidation labels keep out of.
//
// With `tools` the chart also has THE PRICE SCALE'S CONTROLS (founder,
// 2026-12-06; ChartScale.tsx): A, L and a settings wheel in the corner where
// the two axes meet, and the scale's settings as a panel over the chart. This
// component owns the two settings and hands them to MaxChart; they are not
// stored, and a chart that reloads (another market, another timeframe) is
// fitted afresh. `chartHidden` (with `tools`) keeps the chart mounted but not
// drawn, for a caller that lays a view of its own over it (Perps: the funding
// rate): the reader's pan, zoom and scale are there when it comes back.
//
// `cornerLead` (with `tools`) is chrome the caller puts right after the tools
// trigger, before Liquidations (Perps: the timeframe box, founder 2026-12-06).
// Like the triggers it never shrinks, and the caller owns its menu.
//
// While the Liquidations layer is on, the row ENDS with the pin chip (founder,
// 2026-11-23): the labels are hover-only by default and the pin shows them all
// (liquidationLabelPin.ts). It belongs to this component, which knows when the
// layer is on, so every caller gets it; it never shrinks, and when it comes or
// goes the caller's chips are told to fit again (chartRowRoom.ts).
//
// A caller with analysis of its own (with `tools`; Perps: the Confidence
// score's patterns, founder 2026-11-28) passes `detectionOverlay={false}`,
// which leaves the Max AI detection overlay off this chart and its zones out
// of the price scale, and `analysisOverlay`, which is handed the adapter and
// laid in the price pane where the detection overlay sits, before the fill
// dots. It must stay a direct child of the pane: the layers there find the
// pane through their parent. `analysisControls` is the chrome that goes with
// it (Perps: the overlays menu and the magnifier, founder 2026-11-29), at the
// FAR RIGHT of the header, out of the way of the corner row: 8px in when the
// header is a band of its own above the chart (`chartTop`), else clear of the
// price scale, with the fill dots and liquidation labels keeping out of its
// corner. It never shrinks; the corner row's cap leaves room for it while it
// draws anything, and its drawn width is part of the room key, so the
// caller's chips fit again when it comes or goes. `analysisControlsWidth` is
// its width until it is measured; once measured, controls that draw nothing
// take no room. On a chart too narrow for the row's chips that never shrink
// and the controls side by side, the two are drawn smaller by one factor,
// each from its own corner (the fit), never one over the other. A caller
// that passes none of the four gets the chart exactly as before.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, CandlestickChart, Pin } from "lucide-react";
import { COPY } from "../copy";
import type { Bar, ChartAdapter } from "../types";
import { cn } from "../host";
import { useMaxAi } from "../core/MaxAiProvider";
import { OverlayLayer } from "../core/OverlayLayer";
import type { IndicatorKey } from "./MaxChart";
import { CHART_TOOL_MIN_BARS, CHART_TOOLS_FOCUS, ChartTools, liquidationLayers, setChartToolsExpanded, useChartTools } from "./ChartTools";
import { ChartFitContext, ChartRowRoomContext } from "./chartRowRoom";
import { ChartScaleCorner, ChartScalePanel, DEFAULT_CHART_SCALE, chartScaleShortcut, type ChartScaleState } from "./ChartScale";
import { setLiquidationLabelsPinned, useLiquidationLabelsPinned } from "./liquidationLabelPin";
import { FillDots, type ChartFill, type ChartOrder, type Rect } from "./FillDots";
import { LiquidationTools } from "./LiquidationTools";
import { LiquidationUnderlay, type ChartLiquidations } from "./LiquidationUnderlay";
import { TraderClusterLayer } from "./TraderClusterLayer";
import type { ChartTraderClusters } from "./traderClusters";
import type { ReadoutStore } from "./readoutStore";

/** The chart-tools button's corner (it sits 8px in, 28px tall), which a fill
 *  dot must not slide under. */
const TOOLS_CORNER: Rect[] = [{ x: 0, y: 0, w: 62, h: 40 }];
/** The same corner with the Liquidations chip beside the tools one (8px in,
 *  48px, a 4px gap, then the chip: checkbox, "Liquidations" and its arrow, the
 *  exchange cycler sized to its longest name — about 213px — plus air). Dots
 *  and the liquidation labels both keep out of it until the row is measured. */
const TOOLS_CORNER_WIDE_W = 288;

/** The right-hand price scale's room (its labels run to about 60px) plus the
 *  row's own 8px inset: the corner row never reaches into it. */
const ROW_RIGHT_ROOM = 72;

/** The pin chip's square and the gap before it, until the row is measured. */
const PIN_CHIP_W = 4 + 28;

/** The smallest the fit draws the corner row and the analysis controls (the
 *  app's scaling floor). */
const FIT_MIN = 0.5;
/** The corner row's chip (Perps' CHIP in ChartPositionChips), squared: the
 *  pin's, and the microscope's (perps/ChartConfidenceChips.tsx), imported
 *  rather than re-typed so the row stays one design. */
export const PIN_CHIP =
  "flex h-7 w-7 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border bg-[#151815]/90 backdrop-blur-sm transition";

/** Pins the liquidation labels (all shown) or unpins them (hover only). */
function LiquidationPinChip() {
  const pinned = useLiquidationLabelsPinned();
  const label = pinned ? "Unpin liquidation labels" : "Pin liquidation labels";
  return (
    <button
      type="button"
      aria-pressed={pinned}
      aria-label={label}
      title={label}
      onClick={() => setLiquidationLabelsPinned(!pinned)}
      data-liquidation-pin
      className={cn(
        PIN_CHIP,
        CHART_TOOLS_FOCUS,
        pinned
          ? "border-[#4ade80]/60 text-[#4ade80] hover:border-[#4ade80]"
          : "border-[#232723] text-[#8b938b] hover:border-[#3a403a] hover:text-[#c9d1c9]"
      )}
    >
      <Pin className="h-3 w-3" aria-hidden strokeWidth={2.5} fill={pinned ? "currentColor" : "none"} />
    </button>
  );
}

/** One array for "no fills", so the dots layer is not handed a new list on
 *  every render when only orders were passed. */
const NO_FILLS: ChartFill[] = [];

const MaxChart = dynamic(() => import("./MaxChart"), { ssr: false });

/** Where the caller's `strip` sits: under the corner row (8px in, 28px tall)
 *  and 4px of air. */
export const STRIP_TOP = 40;
/** What a strip of the mockup's size adds over the chart at full size: its
 *  16px and the 11px between it and the plot. */
export const STRIP_ROOM = 27;

export function ChartStage({
  bars,
  state = "ready",
  indicators,
  tools = false,
  compact = false,
  onRetry,
  errorDetail = null,
  liveMode,
  livePrice,
  fills,
  orders,
  fillUnit,
  liquidations,
  liquidationsLocked = false,
  traderClusters = null,
  cornerLead,
  cornerLeadWidth = 0,
  cornerExtra,
  cornerExtraWidth = 0,
  detectionOverlay = true,
  analysisOverlay,
  analysisControls,
  analysisControlsWidth = 0,
  chartTop = 0,
  chartHidden = false,
  rightGap = 0,
  strip,
  hover,
  plainAxis = false,
  scale: pageScale = 1,
  children,
}: {
  /** The factor the caller's whole page is drawn at (Perps: pageScale.ts; 1
   *  = as designed). The chart is never zoomed — the library reads the
   *  pointer in the window's own pixels — so this is how it follows the
   *  page: the corner row and the analysis controls are drawn at this
   *  factor, or at the fit's where that is smaller, and the chart's own type
   *  takes it too (MaxChart's `fontScale`). */
  scale?: number;
  /** With `tools`: false leaves the Max AI detection overlay (OverlayLayer)
   *  off this chart, and its zones out of the price scale, for a caller that
   *  draws its own analysis with `analysisOverlay`. */
  detectionOverlay?: boolean;
  /** With `tools`: a layer in the price pane, after the detection overlay's
   *  place and before the fill dots, handed the adapter. Whatever it returns
   *  is a direct child of the pane (no wrapper), in plot coordinates. */
  analysisOverlay?: (adapter: ChartAdapter | null) => ReactNode;
  /** With `tools`: controls at the far right of the header (see the header
   *  comment). They never shrink. */
  analysisControls?: ReactNode;
  /** The width `analysisControls` takes until it has been measured. */
  analysisControlsWidth?: number;
  /** With `tools`: how far down the stage the chart (plot and both axes)
   *  starts, so the corner row sits ABOVE it instead of over its top price
   *  label (Perps, founder 2026-11-23). The stage's own box is unchanged; the
   *  chart takes what is left. Once the row is cleared, nothing on the plot
   *  has to keep out of its corner. 0 = the chart fills the stage. */
  chartTop?: number;
  /** With `tools`: the chart stays mounted but is not drawn (the caller
   *  has laid a view of its own over it). */
  chartHidden?: boolean;
  /** The gap, in px, between the newest candle and the price axis when the
   *  chart is fitted (MaxChart's `rightGap`). Absent: none. */
  rightGap?: number;
  /** A line of the caller's under the corner row and over the chart (Perps:
   *  the token metrics strip). Drawn STRIP_TOP down the stage, the full
   *  width; the caller's `chartTop` leaves it room. */
  strip?: ReactNode;
  /** Where the chart writes the candle under the pointer (MaxChart's
   *  `hover`), for a readout the caller draws. */
  hover?: ReadoutStore<number | null>;
  /** Prices on the axis without a thousands separator (MaxChart's
   *  `plainAxis`). */
  plainAxis?: boolean;
  /** Chrome right after the tools trigger, which never shrinks. Only read
   *  with `tools`. */
  cornerLead?: ReactNode;
  /** The width `cornerLead` adds to the kept-clear corner, gap included,
   *  until the row has been measured. */
  cornerLeadWidth?: number;
  /** Chrome at the end of the corner row. Only read with `tools`. */
  cornerExtra?: ReactNode;
  /** The width `cornerExtra` adds to the kept-clear corner, gap included,
   *  until the row has been measured (then its drawn width is used). */
  cornerExtraWidth?: number;
  /** The page's liquidation read for THIS market. Only read with `tools`. */
  liquidations?: ChartLiquidations;
  /** With `liquidations`: other traders' entries, stops and liquidation
   *  prices, for the Liquidations menu's Trader clusters layer
   *  (traderClusters.ts). Absent or null: the page has none, the layer is not
   *  drawn and its row in the menu cannot be pressed. */
  traderClusters?: ChartTraderClusters | null;
  /** With `liquidations`: the caller's gate on the tool (Perps: not
   *  subscribed). The chip is drawn greyed out and takes no input, and no
   *  liquidation layer, label pin or cluster is drawn, whatever is stored. */
  liquidationsLocked?: boolean;
  /** The LIVE timeframe is selected (the bars are then one-minute candles):
   *  the last candle, or the line's end, follows `livePrice`. */
  liveMode?: boolean;
  /** The latest live price. Read only while `liveMode` is on; null or absent
   *  when there is no live feed, and the candles are then shown as delivered. */
  livePrice?: number | null;
  /** The reader's filled trades on this market, drawn as dots on the candles
   *  that contain them. */
  fills?: ChartFill[];
  /** The reader's OPEN limit orders on this market (`time` = unix seconds the
   *  order was placed), drawn as blue rings at their limit price. An order
   *  that fills moves from here to `fills`. */
  orders?: ChartOrder[];
  /** What a fill's size counts ("BTC"), for the dot's readout. Optional: the
   *  size is shown bare without it. */
  fillUnit?: string;
  bars: Bar[];
  state?: "ready" | "loading" | "empty" | "error";
  /** Legacy EMA toggles, owned by the caller. Ignored when `tools` is on. */
  indicators?: IndicatorKey[];
  /** Show the chart-tools extender and let this component own the tool set. */
  tools?: boolean;
  compact?: boolean;
  onRetry?: () => void;
  /** With `state` "error": what the caller knows of why (Perps: which read
   *  failed and how, perps/ChartFailureNote.tsx), drawn under the card's own
   *  sentence and over Retry. Absent: the sentence alone, as it was. */
  errorDetail?: React.ReactNode;
  /** Extra chrome laid over the chart (the widget's control pill). */
  children?: (adapter: ChartAdapter | null) => React.ReactNode;
}) {
  const [adapter, setAdapter] = useState<ChartAdapter | null>(null);
  const { enabled, selected } = useMaxAi();
  const zonePrices = enabled && selected ? selected.zones.flatMap((z) => [z.low, z.high]) : [];
  const toolState = useChartTools(tools);
  // The price scale's two settings and whether its panel is open. A chart
  // that is not drawn (loading, empty, failed) comes back fitted.
  const [scale, setScale] = useState<ChartScaleState>(DEFAULT_CHART_SCALE);
  const [scaleOpen, setScaleOpen] = useState(false);
  useEffect(() => {
    if (state === "ready") return;
    setScale((s) => (s.auto ? s : { ...s, auto: true }));
    setScaleOpen(false);
  }, [state]);
  const onScaleAuto = useCallback((auto: boolean) => setScale((s) => (s.auto === auto ? s : { ...s, auto })), []);
  const closeScale = useCallback(() => setScaleOpen(false), []);
  // "More settings…": this panel gives way to the chart's own settings.
  const moreSettings = useCallback(() => {
    setScaleOpen(false);
    setChartToolsExpanded(true);
  }, []);
  // THE SCALE'S SHORTCUTS, the ones its panel shows: Option (Alt) with R, I,
  // P or L (ChartScale's chartScaleShortcut). Bound while a chart with these
  // controls is on the page; never while the reader is typing in a field,
  // and never with Ctrl or Cmd held (those are the browser's).
  useEffect(() => {
    if (!tools) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const at = e.target as HTMLElement | null;
      if (at && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return;
      if (chartScaleShortcut(e.code, DEFAULT_CHART_SCALE) === null) return;
      e.preventDefault();
      setScale((s) => chartScaleShortcut(e.code, s) ?? s);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [tools]);
  // The corner row's DRAWN width, so the kept-clear corner is what is on
  // screen (a short P&L keeps less clear than a long one, and a row capped by
  // a narrow chart keeps only what it covers). Null until measured: the
  // fixed widths stand in.
  const rowRef = useRef<HTMLDivElement | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [rowW, setRowW] = useState<number | null>(null);
  // The caller's extra does not fit its slot even after its own step-down
  // (Perps: the P&L amount alone is wider than what the triggers and the pin
  // leave). It is then not drawn at all, rather than run on under the pin
  // and over the price scale. `visibility`, not `display`: it keeps laying
  // out, so the next measure says when it fits again.
  const [slotOver, setSlotOver] = useState(false);
  // The analysis controls' laid-out width: null until measured (the caller's
  // `analysisControlsWidth` stands in), 0 while they draw nothing (they come
  // and go with the caller's own switches; Perps' Max AI switch empties
  // them). It changes the caller's room without the stage resizing, so it is
  // part of the room key below.
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const [controlsW, setControlsW] = useState<number | null>(null);
  // THE FIT: on a chart too narrow for the row's chips that never shrink and
  // the analysis controls side by side, both are drawn smaller by ONE factor
  // — the same design at a smaller size (founder rule, 2026-10-08), never
  // one over the other — each from its own corner. 1 = as designed.
  const [fitK, setFitK] = useState(1);
  const hasRow = tools && (!!liquidations || !!cornerLead || !!cornerExtra || !!analysisControls);
  const hasControls = tools && !!analysisControls;
  // A layout effect, measuring once before the browser paints: on mount and
  // on every reload of the chart (each timeframe or market switch), the row
  // is never painted for a frame laid out on stale values (the slot shown
  // over the pin, the stand-in's room, an old fit). Later changes come
  // through the observers below.
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!hasRow || !el || typeof ResizeObserver === "undefined") {
      setRowW(null);
      setSlotOver(false);
      // While the caller still passes the controls, the chart is only
      // reloading (every timeframe or market switch passes through
      // "loading"): their last measurement and the fit stand, so the row
      // comes back as it was, not for a frame laid out for the stand-in.
      if (!hasControls) {
        setControlsW(null);
        setFitK(1);
      }
      return;
    }
    const measure = () => {
      // Nothing to measure while the row is not drawn (an ancestor is
      // hidden, as Perps is below its breakpoint): every box reads 0 then,
      // which would say the controls draw nothing. The last measurement
      // stands until it is drawn again.
      if (el.getClientRects().length === 0) return;
      const slot = slotRef.current;
      const over = !!slot && slot.scrollWidth > slot.clientWidth + 0.5;
      setSlotOver(over);
      // Laid-out sizes (offset*), never drawn ones: the fit scales the row
      // and the controls, and a scaled box must not feed back into its own
      // scale.
      const controls = controlsRef.current;
      const cw = controls ? controls.offsetWidth : 0;
      setControlsW(controls ? cw : null);
      // The kept-clear corner is what is drawn: the row's box, or further
      // where a chip that never shrinks (the triggers, the pin) is pushed
      // past the row's cap on a very narrow chart. Each item's own box is
      // read; the slot's contents only overflow it while they are hidden.
      // The fit counts only the chips that never shrink, where they lie
      // with the caller's slot squeezed to nothing (it is the row's only
      // shrinking item and gives way first): a new cap or a chip stepping
      // down never moves the fit, so a changed controls width gives the
      // final factor in one pass.
      const slotLeft = slot ? slot.offsetLeft : Infinity;
      const slotW = slot ? slot.offsetWidth : 0;
      let right = el.offsetWidth;
      let fixedRight = 0;
      for (const c of Array.from(el.children)) {
        if (!(c instanceof HTMLElement)) continue;
        const end = c.offsetLeft + c.offsetWidth;
        right = Math.max(right, end);
        if (c !== slot) fixedRight = Math.max(fixedRight, end - (c.offsetLeft > slotLeft ? slotW : 0));
      }
      setRowW(right);
      // The fit: the room runs from the row's left edge to the controls'
      // right edge (both are laid in the stage); the row's chips, 4px of
      // air and the controls must fit in it. Controls that draw nothing
      // take no room.
      if (controls && cw > 0) {
        const room = controls.offsetLeft + cw - el.offsetLeft;
        const need = fixedRight + 4 + cw;
        setFitK(need > room ? Math.max(FIT_MIN, Math.floor((room / need) * 1000) / 1000) : 1);
      } else {
        setFitK(1);
      }
    };
    const ro = new ResizeObserver(measure);
    // The row, each item in it, and each of the caller's chips: a chip that
    // steps down (or hides) changes no box but its own.
    const watch = () => {
      ro.disconnect();
      ro.observe(el);
      for (const c of Array.from(el.children)) ro.observe(c);
      const slot = slotRef.current;
      if (slot) for (const c of Array.from(slot.children)) ro.observe(c);
      // The analysis controls sit apart, at the header's right end.
      const controls = controlsRef.current;
      if (controls) {
        ro.observe(controls);
        for (const c of Array.from(controls.children)) ro.observe(c);
      }
    };
    watch();
    measure();
    // Items come and go (the pin with the layer, a position's chips): the
    // new ones are watched, and the row measured again.
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => {
      watch();
      measure();
    });
    mo?.observe(el, { childList: true, subtree: true });
    if (controlsRef.current) mo?.observe(controlsRef.current, { childList: true, subtree: true });
    return () => {
      mo?.disconnect();
      ro.disconnect();
    };
  }, [hasRow, hasControls, state]);
  const dots = (avoid?: Rect[], avoidRight?: { w: number; h: number } | null) =>
    (fills && fills.length > 0) || (orders && orders.length > 0) ? (
      <FillDots adapter={adapter} bars={bars} fills={fills ?? NO_FILLS} orders={orders} unit={fillUnit} avoid={avoid} avoidRight={avoidRight} />
    ) : null;

  if (state === "loading")
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <div className="flex h-24 items-end gap-1.5">
          {[38, 62, 46, 80, 58, 92, 70, 54, 76].map((h, i) => (
            <span
              key={i}
              className="w-2.5 animate-pulse rounded-sm bg-[#1e221e]"
              style={{ height: `${h}%`, animationDelay: `${i * 70}ms` }}
            />
          ))}
        </div>
        <p className="text-[12px] text-[#8b938b]">{COPY.chartLoading}</p>
      </div>
    );

  if (state === "error" || state === "empty" || bars.length === 0) {
    const error = state === "error";
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {error ? (
          <AlertTriangle size={20} className="text-[#fb7185]" />
        ) : (
          <CandlestickChart size={20} className="text-[#646c64]" />
        )}
        <p className="mt-2 text-[13px] font-semibold text-white">
          {error ? COPY.chartError : COPY.chartEmpty}
        </p>
        {error && errorDetail}
        {error && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 h-8 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
          >
            {COPY.retry}
          </button>
        )}
      </div>
    );
  }

  if (tools) {
    // A stored tool the current series is too short for is simply not drawn
    // (and not offered) until there are candles enough.
    // Liquidations is not the chart's to draw from candles: it is taken out
    // of the list MaxChart switches its series on.
    const drawn = toolState.tools.filter((k) => k !== "liquidations" && bars.length >= CHART_TOOL_MIN_BARS[k]);
    const layerOn = toolState.tools.includes("liquidations") && !liquidationsLocked;
    // The Liquidations menu's layers (ChartTools' LIQUIDATION_LAYERS): with
    // every one of them off there is nothing to mount.
    const liqLayers = liquidationLayers(toolState);
    const anyLayer = liqLayers.heat || liqLayers.levels || liqLayers.rail;
    const clusters = layerOn && anyLayer ? (liquidations?.clusters ?? null) : null;
    // The Trader clusters layer: the tags on the plot's left edge. Its own
    // data (the page's, not the liquidation read's), so it is drawn with the
    // other three off, and never without the box on the chip.
    const traders = layerOn && liqLayers.clusters && traderClusters && traderClusters.clusters.length > 0 ? traderClusters.clusters : null;
    // The pin holds the levels' labels on: drawn only while the layer is on
    // (and there is a layer) and its levels are.
    const pinShown = !!liquidations && layerOn && liqLayers.levels;
    // The row holds more than the tools trigger: Liquidations, the analysis
    // controls, the caller's extra, or any of them. Its kept-clear corner
    // grows with what it holds.
    const extra = (cornerLead ? cornerLeadWidth : 0) + (cornerExtra ? cornerExtraWidth : 0) + (pinShown ? PIN_CHIP_W : 0);
    // The row is 8px in and 28px tall, at the caller's page factor: a chart
    // starting at or below its foot (36px at full size) is clear of it, and
    // keeps no corner free.
    const cleared = chartTop >= Math.floor(36 * pageScale);
    // What the row and the controls are DRAWN at: the caller's page factor
    // (`scale`), or the fit where the chart is too narrow even for that.
    const drawK = Math.min(fitK, pageScale);
    // Kept-clear corners are what is drawn: the fit (1 unless the chart is
    // too narrow for the row and the controls side by side) scales both.
    const cornerW = cleared
      ? 0
      : rowW != null
        ? Math.ceil(rowW * drawK) + 8 + 4
        : (liquidations ? TOOLS_CORNER_WIDE_W : TOOLS_CORNER[0].w) + extra;
    const corner: Rect[] = cleared ? [] : [{ x: 0, y: 0, w: cornerW, h: 40 }];
    // THE ANALYSIS CONTROLS, at the header's far right: 8px in over a header
    // band of its own (nothing of the chart is under it), else clear of the
    // price scale, with its corner kept clear on the plot (the plot's right
    // edge is about where the price scale starts, ROW_RIGHT_ROOM − 8 in).
    // Until measured the caller's width stands in; once measured, controls
    // that draw nothing (0) take no room and keep no corner.
    const controlsShown = !!analysisControls;
    const controlsDrawnW = controlsShown ? (controlsW ?? analysisControlsWidth) : 0;
    const controlsInset = cleared ? 8 * pageScale : ROW_RIGHT_ROOM;
    const rightCorner = cleared || controlsDrawnW <= 0 ? null : { w: Math.ceil(controlsDrawnW * drawK) + 8 + 4, h: 40 };
    // The corner row stops short of the controls (4px of air) as well as of
    // the price scale.
    const rowCap = controlsDrawnW > 0 ? Math.max(ROW_RIGHT_ROOM, controlsInset + controlsDrawnW + 4 + 8) : ROW_RIGHT_ROOM;
    // On a page drawn smaller the controls take less of the stage than their
    // laid-out width, and the row, drawn smaller too, may be LAID OUT wider
    // than the room it is seen in: the cap is worked in drawn pixels and
    // handed back in the row's own. Only for a caller that scales its page;
    // without one the cap is what it always was.
    const rowMaxWidth =
      pageScale < 1
        ? `calc((100% - ${controlsDrawnW > 0 ? Math.max(ROW_RIGHT_ROOM, controlsInset + controlsDrawnW * drawK + 4 + 8) : ROW_RIGHT_ROOM}px) / ${drawK})`
        : `calc(100% - ${rowCap}px)`;
    // What changes the caller's room without the stage resizing: the pin, and
    // the width the cap keeps for the analysis controls (the stand-in until
    // measured, so a measured "nothing" frees the room AND tells the chips).
    // With neither it is the key it always was.
    const roomKey = `${pinShown ? "pin" : ""}${controlsDrawnW > 0 ? `|${controlsDrawnW}` : ""}`;
    // Each drawn smaller from its own corner, so the two meet nowhere.
    const rowFit = drawK < 1 ? { transform: `scale(${drawK})`, transformOrigin: "left top" } : null;
    const controlsFit = drawK < 1 ? { transform: `scale(${drawK})`, transformOrigin: "right top" } : null;
    const chart = (
        <MaxChart
          fontScale={pageScale}
          bars={bars}
          tools={drawn}
          view={toolState.view}
          liveMode={liveMode}
          livePrice={livePrice}
          showTimeAxis={!compact}
          // The zones are kept in view for the detection overlay to draw;
          // without it they would only squeeze the candles.
          includePrices={detectionOverlay ? zonePrices : undefined}
          onAdapter={setAdapter}
          scaleAuto={scale.auto}
          scaleMode={scale.mode}
          scaleInvert={scale.invert}
          scaleCandlesOnly={scale.only}
          rightGap={rightGap}
          hover={hover}
          plainAxis={plainAxis}
          onScaleAuto={onScaleAuto}
          corner={<ChartScaleCorner scale={scale} onScale={setScale} open={scaleOpen} onOpen={setScaleOpen} />}
          cornerPanel={scaleOpen ? <ChartScalePanel scale={scale} onScale={setScale} onClose={closeScale} onMore={moreSettings} /> : null}
          underlay={
            clusters ? (
              <LiquidationUnderlay
                adapter={adapter}
                clusters={clusters}
                estimated={liquidations?.estimated ?? true}
                range={liquidations?.range}
                unit={liquidations?.unit}
                source={liquidations?.source}
                cornerWidth={cornerW}
                cornerRightWidth={rightCorner?.w ?? 0}
                grid={liquidations?.grid ?? null}
                layers={liqLayers}
                // With the gap: each side band stops short of the candles
                // too. Without it a band keeps its own length, as before.
                candles={rightGap > 0 ? bars : null}
                // And the side bands are the mockup's strip of thin bars,
                // where the page has the levels one by one.
                railLevels={rightGap > 0 ? (liquidations?.rail ?? null) : null}
                // The strip and its card at the caller's page factor.
                scale={pageScale}
              />
            ) : null
          }
          // Inside the price pane, so the overlay never spills onto the RSI
          // pane and its box is the box the adapter measures. Every layer
          // here is a direct child of the pane: no wrapper.
          overlay={
            <>
              {traders && <TraderClusterLayer adapter={adapter} clusters={traders} scale={pageScale} />}
              {detectionOverlay && <OverlayLayer adapter={adapter} compact={compact} />}
              {analysisOverlay?.(adapter)}
              {dots(corner, rightCorner)}
            </>
          }
        />
    );
    return (
      <>
        {chartTop > 0 || chartHidden ? (
          <div className={cn("absolute inset-x-0 bottom-0", chartHidden && "invisible")} style={{ top: chartTop }}>
            {chart}
          </div>
        ) : (
          chart
        )}
        {/* One row in the corner: the tools extender, the caller's lead (the
            timeframe box), then Liquidations to its right, then the caller's
            extra. The row is only as large as what
            it holds; each menu drops from its own trigger. ChartTools pins
            itself when it stands alone, so in the row it is told to stand in
            the flow. The analysis controls sit apart, at the far right. Both
            tell their menus the fit they are drawn at. */}
        {/* The caller's line under the corner row: 4px under the row's 28px,
            which is 8px in, all at the caller's page factor (the row is
            drawn at it, so the line under it starts that much higher).
            Under the row's menus, which drop over it. */}
        {strip && (
          <div data-chart-strip className="absolute inset-x-0 z-[9]" style={{ top: STRIP_TOP * pageScale }}>
            {strip}
          </div>
        )}
        <ChartFitContext.Provider value={drawK}>
        {liquidations || cornerLead || cornerExtra || analysisControls ? (
          // Capped short of the price scale: on a narrow chart the caller's
          // extra gives way (it is the row's only shrinking item; inside it
          // the caller decides what shrinks), never the triggers or the
          // analysis controls, and never past the axis.
          <div
            ref={rowRef}
            // 8px in from the stage's corner, at the caller's page factor:
            // the row is drawn at it (rowFit), and so is where it starts.
            className="absolute z-10 flex items-start gap-1"
            style={{ left: 8 * pageScale, top: 8 * pageScale, maxWidth: rowMaxWidth, ...rowFit }}
          >
            <ChartTools barCount={bars.length} className="relative left-0 top-0 z-auto shrink-0" />
            {cornerLead}
            {liquidations && (
              <LiquidationTools
                estimated={liquidations.estimated}
                range={liquidations.range}
                onRange={liquidations.onRange}
                recorded={liquidations.recorded}
                exchange={liquidations.exchange}
                onExchange={liquidations.onExchange}
                perExchange={liquidations.perExchange}
                traderClusters={traderClusters ? { sample: traderClusters.sample } : null}
                locked={liquidationsLocked}
                className="shrink-0"
              />
            )}
            {cornerExtra && (
              <ChartRowRoomContext.Provider value={roomKey}>
                <div
                  ref={slotRef}
                  data-chart-corner-slot
                  className="flex min-w-0 shrink"
                  style={slotOver ? { visibility: "hidden" } : undefined}
                >
                  {cornerExtra}
                </div>
              </ChartRowRoomContext.Provider>
            )}
            {/* Last in the row and never shrinking: on a narrow chart the
                caller's extra gives way, never the pin. */}
            {pinShown && <LiquidationPinChip />}
          </div>
        ) : (
          <ChartTools barCount={bars.length} />
        )}
        {/* Never shrinking: on a chart too narrow for it beside the row, the
            two are drawn smaller together (the fit). A wrapper the controls
            left empty is not drawn and takes no room. */}
        {analysisControls && (
          <div
            ref={controlsRef}
            data-chart-corner-analysis
            className="absolute z-10 flex items-start empty:hidden"
            style={{ top: 8 * pageScale, right: controlsInset, ...controlsFit }}
          >
            {analysisControls}
          </div>
        )}
        </ChartFitContext.Provider>
        {children?.(adapter)}
      </>
    );
  }

  return (
    <>
      <MaxChart
        fontScale={pageScale}
        bars={bars}
        indicators={indicators}
        showVolume={!compact}
        showTimeAxis={!compact}
        includePrices={zonePrices}
        onAdapter={setAdapter}
        liveMode={liveMode}
        livePrice={livePrice}
      />
      <OverlayLayer adapter={adapter} compact={compact} />
      {/* No panes on this path, so the stage's box is the price pane's. */}
      {dots()}
      {children?.(adapter)}
    </>
  );
}
