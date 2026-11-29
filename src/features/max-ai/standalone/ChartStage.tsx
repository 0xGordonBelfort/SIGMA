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
// corner. It never shrinks; the corner row's cap leaves room for it, and its
// drawn width is part of the room key, so the caller's chips fit again when
// it comes or goes. `analysisControlsWidth` is its width until it is
// measured. A caller that passes none of the four gets the chart exactly as
// before.
import { useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, CandlestickChart, Pin } from "lucide-react";
import { COPY } from "../copy";
import type { Bar, ChartAdapter } from "../types";
import { cn } from "../host";
import { useMaxAi } from "../core/MaxAiProvider";
import { OverlayLayer } from "../core/OverlayLayer";
import type { IndicatorKey } from "./MaxChart";
import { CHART_TOOL_MIN_BARS, CHART_TOOLS_FOCUS, ChartTools, useChartTools } from "./ChartTools";
import { ChartRowRoomContext } from "./chartRowRoom";
import { setLiquidationLabelsPinned, useLiquidationLabelsPinned } from "./liquidationLabelPin";
import { FillDots, type ChartFill, type ChartOrder, type Rect } from "./FillDots";
import { LiquidationTools } from "./LiquidationTools";
import { LiquidationUnderlay, type ChartLiquidations } from "./LiquidationUnderlay";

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

export function ChartStage({
  bars,
  state = "ready",
  indicators,
  tools = false,
  compact = false,
  onRetry,
  liveMode,
  livePrice,
  fills,
  orders,
  fillUnit,
  liquidations,
  cornerExtra,
  cornerExtraWidth = 0,
  detectionOverlay = true,
  analysisOverlay,
  analysisControls,
  analysisControlsWidth = 0,
  chartTop = 0,
  children,
}: {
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
  /** Chrome at the end of the corner row. Only read with `tools`. */
  cornerExtra?: ReactNode;
  /** The width `cornerExtra` adds to the kept-clear corner, gap included,
   *  until the row has been measured (then its drawn width is used). */
  cornerExtraWidth?: number;
  /** The page's liquidation read for THIS market. Only read with `tools`. */
  liquidations?: ChartLiquidations;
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
  /** Extra chrome laid over the chart (the widget's control pill). */
  children?: (adapter: ChartAdapter | null) => React.ReactNode;
}) {
  const [adapter, setAdapter] = useState<ChartAdapter | null>(null);
  const { enabled, selected } = useMaxAi();
  const zonePrices = enabled && selected ? selected.zones.flatMap((z) => [z.low, z.high]) : [];
  const toolState = useChartTools(tools);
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
  // The analysis controls' DRAWN width, 0 while they draw nothing (they come
  // and go with the caller's own switches): it changes the caller's room
  // without the stage resizing, so it is part of the room key below.
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const [controlsW, setControlsW] = useState(0);
  const hasRow = tools && (!!liquidations || !!cornerExtra || !!analysisControls);
  useEffect(() => {
    const el = rowRef.current;
    if (!hasRow || !el || typeof ResizeObserver === "undefined") {
      setRowW(null);
      setSlotOver(false);
      setControlsW(0);
      return;
    }
    const measure = () => {
      const slot = slotRef.current;
      const over = !!slot && slot.scrollWidth > slot.clientWidth + 0.5;
      setSlotOver(over);
      const controls = controlsRef.current;
      setControlsW(controls ? Math.round(controls.getBoundingClientRect().width) : 0);
      // The kept-clear corner is what is drawn: the row's box, or further
      // where a chip that never shrinks (the triggers, the pin) is pushed
      // past the row's cap on a very narrow chart. Each item's own box is
      // read; the slot's contents only overflow it while they are hidden.
      const r = el.getBoundingClientRect();
      let right = r.width;
      for (const c of Array.from(el.children)) right = Math.max(right, c.getBoundingClientRect().right - r.left);
      setRowW(Math.ceil(right));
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
  }, [hasRow, state]);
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
    const layerOn = toolState.tools.includes("liquidations");
    const clusters = layerOn ? (liquidations?.clusters ?? null) : null;
    // The pin is drawn only while the layer is on (and there is a layer).
    const pinShown = !!liquidations && layerOn;
    // The row holds more than the tools trigger: Liquidations, the analysis
    // controls, the caller's extra, or any of them. Its kept-clear corner
    // grows with what it holds.
    const extra = (cornerExtra ? cornerExtraWidth : 0) + (pinShown ? PIN_CHIP_W : 0);
    // What changes the caller's room without the stage resizing: the pin, and
    // the analysis controls' drawn width. With neither it is the key it
    // always was.
    const roomKey = `${pinShown ? "pin" : ""}${controlsW > 0 ? `|${controlsW}` : ""}`;
    // The row is 8px in and 28px tall: a chart starting at or below 36px is
    // clear of it, and keeps no corner free.
    const cleared = chartTop >= 36;
    const cornerW = cleared
      ? 0
      : rowW != null
        ? rowW + 8 + 4
        : (liquidations ? TOOLS_CORNER_WIDE_W : TOOLS_CORNER[0].w) + extra;
    const corner: Rect[] = cleared ? [] : [{ x: 0, y: 0, w: cornerW, h: 40 }];
    // THE ANALYSIS CONTROLS, at the header's far right: 8px in over a header
    // band of its own (nothing of the chart is under it), else clear of the
    // price scale, with its corner kept clear on the plot (the plot's right
    // edge is about where the price scale starts, ROW_RIGHT_ROOM − 8 in).
    const controlsShown = !!analysisControls;
    const controlsDrawnW = controlsShown ? (controlsW > 0 ? controlsW : analysisControlsWidth) : 0;
    const controlsInset = cleared ? 8 : ROW_RIGHT_ROOM;
    const rightCorner = !controlsShown || cleared || controlsDrawnW <= 0 ? null : { w: controlsDrawnW + 8 + 4, h: 40 };
    // The corner row stops short of the controls (4px of air) as well as of
    // the price scale.
    const rowCap = controlsShown ? Math.max(ROW_RIGHT_ROOM, controlsInset + controlsDrawnW + 4 + 8) : ROW_RIGHT_ROOM;
    const chart = (
        <MaxChart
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
              />
            ) : null
          }
          // Inside the price pane, so the overlay never spills onto the RSI
          // pane and its box is the box the adapter measures. Every layer
          // here is a direct child of the pane: no wrapper.
          overlay={
            <>
              {detectionOverlay && <OverlayLayer adapter={adapter} compact={compact} />}
              {analysisOverlay?.(adapter)}
              {dots(corner, rightCorner)}
            </>
          }
        />
    );
    return (
      <>
        {chartTop > 0 ? (
          <div className="absolute inset-x-0 bottom-0" style={{ top: chartTop }}>
            {chart}
          </div>
        ) : (
          chart
        )}
        {/* One row in the corner: the tools extender, then Liquidations to its
            right, then the caller's extra. The row is only as large as what
            it holds; each menu drops from its own trigger. ChartTools pins
            itself when it stands alone, so in the row it is told to stand in
            the flow. The analysis controls sit apart, at the far right. */}
        {liquidations || cornerExtra || analysisControls ? (
          // Capped short of the price scale: on a narrow chart the caller's
          // extra gives way (it is the row's only shrinking item; inside it
          // the caller decides what shrinks), never the triggers or the
          // analysis controls, and never past the axis.
          <div
            ref={rowRef}
            className="absolute left-2 top-2 z-10 flex items-start gap-1"
            style={{ maxWidth: `calc(100% - ${rowCap}px)` }}
          >
            <ChartTools barCount={bars.length} className="relative left-0 top-0 z-auto shrink-0" />
            {liquidations && (
              <LiquidationTools
                estimated={liquidations.estimated}
                range={liquidations.range}
                onRange={liquidations.onRange}
                recorded={liquidations.recorded}
                exchange={liquidations.exchange}
                onExchange={liquidations.onExchange}
                perExchange={liquidations.perExchange}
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
        {/* Never shrinking. A wrapper the controls left empty is not drawn. */}
        {analysisControls && (
          <div
            ref={controlsRef}
            data-chart-corner-analysis
            className="absolute top-2 z-10 flex items-start empty:hidden"
            style={{ right: controlsInset }}
          >
            {analysisControls}
          </div>
        )}
        {children?.(adapter)}
      </>
    );
  }

  return (
    <>
      <MaxChart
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
