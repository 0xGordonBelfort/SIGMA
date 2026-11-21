"use client";
// The liquidation heat-map card: the liquidation ESTIMATE laid out over time
// (time left to right, price bottom to top), with a 24H / 1W / 1M toggle that
// switches in place. Presentation only — it draws the grid it is handed.
//
// It must never show the picture or a figure without "estimated" / "est." in
// the same unit, never draw an empty grid as if it were data (loading and
// unavailable are said in words), never call the two pools a long/short ratio
// or real positions, never tell anything apart by colour alone (the cell
// readout and the two figures carry the numbers), never change height between
// ranges or states, and never word anything as an instruction.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../host";
import { COLOR, MICRO, PILL_OFF, PILL_ON, PILL_TRACK, WELL } from "../tokens";
import { LIQ_RANGES, type LiqRange, type LiquidationHeat } from "./analysisTypes";
import { formatLiquidationUsd as formatUsd } from "./liquidation";
import { describeLiquidationHeat } from "./liquidationHeat";

const NO_FEED =
  "Hyperliquid publishes no liquidation feed and no long/short ratio. This is a model built from open interest, where volume traded inside the range and the market's leverage tiers — not real positions.";

/** Height of the map in CSS pixels. Fixed, so the skeleton, the "no estimate"
 *  box and the canvas are the same block and the card never jumps. */
const MAP_H = 132;

/** THE COLOUR SCALE. One hue ramp for estimated notional — deliberately not
 *  red/green by side: the price line already separates below from above, and
 *  the two pools are named in words under the map. A zero cell is not painted
 *  at all (the page colour shows through); the smallest non-zero cell already
 *  takes the first stop, so a faint level is visibly "something". Position on
 *  the ramp is sqrt(cell / largest cell): notional is heavy-tailed, and a
 *  linear scale would show one bright band and nothing else. */
const RAMP: readonly [number, readonly [number, number, number]][] = [
  [0, [22, 50, 61]], // #16323d deep teal, just off the page colour
  [0.3, [23, 86, 107]], // #17566b
  [0.55, [31, 143, 143]], // #1f8f8f
  [0.75, [159, 207, 106]], // #9fcf6a
  [0.9, [240, 220, 90]], // #f0dc5a
  [1, [255, 251, 230]], // #fffbe6 yellow-white at the largest cell
];
const RAMP_CSS = `linear-gradient(to right, ${RAMP.map(([t, [r, g, b]]) => `rgb(${r},${g},${b}) ${t * 100}%`).join(", ")})`;

function rampColor(t: number): string {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < RAMP.length; i += 1) {
    const [t1, c1] = RAMP[i];
    if (x <= t1) {
      const [t0, c0] = RAMP[i - 1];
      const f = t1 > t0 ? (x - t0) / (t1 - t0) : 0;
      const ch = (k: 0 | 1 | 2) => Math.round(c0[k] + (c1[k] - c0[k]) * f);
      return `rgb(${ch(0)},${ch(1)},${ch(2)})`;
    }
  }
  return "rgb(255,251,230)";
}

/** Short axis price: no cents on four-digit prices, so three labels fit a
 *  48px gutter. Fixed locale, so it reads the same wherever it is rendered. */
function axisPrice(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1000) return `$${Math.round(n).toLocaleString("en-US")}`;
  if (a >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** Local time, built by hand so the wording does not depend on a locale. Only
 *  ever called with a grid in hand, and a grid only exists after a client
 *  fetch, so server and browser never format the same instant differently. */
function timeLabel(unixS: number, withClock: boolean): string {
  const d = new Date(unixS * 1000);
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return withClock ? `${day} ${two(d.getHours())}:${two(d.getMinutes())}` : day;
}

interface Cell {
  col: number;
  row: number;
}

function draw(canvas: HTMLCanvasElement, heat: LiquidationHeat, cell: Cell | null, width: number) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.floor(width));
  const h = MAP_H;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const cols = heat.times.length;
  const rows = heat.prices.length;
  if (cols === 0 || rows === 0) return;
  const cw = w / cols;
  const rh = h / rows;
  // Whole device pixels with a shared edge, so neighbouring cells neither
  // leave a seam nor overlap.
  const px = (v: number) => Math.round(v * dpr) / dpr;

  if (heat.maxUsd > 0) {
    for (let r = 0; r < rows; r += 1) {
      const y0 = px(h - (r + 1) * rh);
      const y1 = px(h - r * rh);
      for (let c = 0; c < cols; c += 1) {
        const v = heat.cells[r * cols + c];
        if (!(v > 0)) continue;
        const x0 = px(c * cw);
        ctx.fillStyle = rampColor(Math.sqrt(v / heat.maxUsd));
        ctx.fillRect(x0, y0, px((c + 1) * cw) - x0, y1 - y0);
      }
    }
  }

  const low = heat.prices[0] - heat.rowStep / 2;
  const span = heat.rowStep * rows;
  const yOf = (price: number) => h - ((price - low) / span) * h;

  // The price path. A dark underlay first so the white line stays readable
  // where it crosses the brightest cells.
  const trace = () => {
    ctx.beginPath();
    heat.closes.forEach((p, c) => {
      const x = (c + 0.5) * cw;
      if (c === 0) ctx.moveTo(x, yOf(p));
      else ctx.lineTo(x, yOf(p));
    });
    ctx.stroke();
  };
  ctx.lineJoin = "round";
  ctx.setLineDash([]);
  ctx.strokeStyle = "rgba(14,16,14,0.85)";
  ctx.lineWidth = 3;
  trace();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.25;
  trace();

  // The mark the estimate was built on, dashed.
  const my = yOf(heat.markPx);
  if (my >= 0 && my <= h) {
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "rgba(255,255,255,0.7)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, px(my) + 0.5);
    ctx.lineTo(w, px(my) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (cell) {
    const x0 = px(cell.col * cw);
    const y0 = px(h - (cell.row + 1) * rh);
    const bw = Math.max(3, px((cell.col + 1) * cw) - x0);
    const bh = Math.max(3, px(h - cell.row * rh) - y0);
    ctx.strokeStyle = COLOR.page;
    ctx.lineWidth = 3;
    ctx.strokeRect(x0 - 0.5, y0 - 0.5, bw + 1, bh + 1);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 - 0.5, y0 - 0.5, bw + 1, bh + 1);
  }
}

/** The canvas, its price gutter, the time edge and the cell readout. Only
 *  mounted with a real grid, so nothing here can paint a blank one. */
function HeatMap({ heat }: { heat: LiquidationHeat }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<Cell | null>(null);
  // Bumped when the device pixel ratio changes with no resize (the window
  // dragged to another monitor), so the backing store is rebuilt and the map
  // does not stay blurred.
  const [dprTick, setDprTick] = useState(0);

  const cols = heat.times.length;
  const rows = heat.prices.length;
  // A cell picked on one range can be outside the next range's grid.
  const cell = picked && picked.col < cols && picked.row < rows ? picked : null;

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => setWidth(box.clientWidth));
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let mq: MediaQueryList | null = null;
    const onChange = () => {
      setDprTick((t) => t + 1);
      bind(); // the query is for one exact ratio, so it is re-made each time
    };
    const bind = () => {
      mq?.removeEventListener("change", onChange);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mq.addEventListener("change", onChange);
    };
    bind();
    return () => mq?.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0) return;
    draw(canvas, heat, cell, width);
  }, [heat, cell, width, dprTick]);

  const low = heat.prices[0] - heat.rowStep / 2;
  const high = low + heat.rowStep * rows;
  const markY = ((high - heat.markPx) / (high - low)) * MAP_H;
  const markShown = markY >= 0 && markY <= MAP_H;
  // The mark label wins where it would sit on top of an edge label.
  const topShown = !markShown || markY > 16;
  const bottomShown = !markShown || markY < MAP_H - 16;
  const markRow = Math.min(rows - 1, Math.max(0, Math.floor((heat.markPx - low) / heat.rowStep)));

  const fromPointer = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const col = Math.min(cols - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * cols)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((1 - (e.clientY - r.top) / r.height) * rows)));
    setPicked((p) => (p && p.col === col && p.row === row ? p : { col, row }));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1], // up the screen is up in price
      ArrowDown: [0, -1],
    };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault(); // the arrows move the cell, not the page
    const from = cell ?? { col: cols - 1, row: markRow };
    setPicked({
      col: Math.min(cols - 1, Math.max(0, from.col + d[0])),
      row: Math.min(rows - 1, Math.max(0, from.row + d[1])),
    });
  };

  const headline = describeLiquidationHeat(heat);
  const rangeWords = LIQ_RANGES.find((r) => r.id === heat.range)?.long ?? "the selected range";
  const label = `Estimated liquidation heat map for ${rangeWords}: time left to right, price bottom to top, brighter cells hold more estimated liquidation notional, the solid line is the closing price and the dashed line is the mark at ${axisPrice(heat.markPx)}. ${headline}. Estimated long liquidations below price ${formatUsd(heat.longUsd)}, estimated short liquidations above price ${formatUsd(heat.shortUsd)}. A model, not real positions. Arrow keys read one cell at a time.`;

  let readout = "No cell selected. Pointing at the map, or focusing it and pressing the arrow keys, reads one cell.";
  if (cell) {
    const v = heat.cells[cell.row * cols + cell.col];
    const mid = heat.prices[cell.row];
    readout = `${timeLabel(heat.times[cell.col], true)} · ${axisPrice(mid - heat.rowStep / 2)} to ${axisPrice(mid + heat.rowStep / 2)} · ${
      v > 0 ? `est. ${formatUsd(v)} liquidation notional` : "no estimated level in this cell"
    }`;
  }

  const AXIS = "absolute right-1.5 text-[10px] leading-none tabular-nums";
  return (
    <>
      <div className="flex">
        <div aria-hidden className="relative w-12 shrink-0" style={{ height: MAP_H }}>
          {topShown && <span className={cn(AXIS, "top-0 text-[#646c64]")}>{axisPrice(high)}</span>}
          {markShown && (
            <span
              className={cn(AXIS, "font-semibold text-white")}
              style={{ top: Math.min(MAP_H - 10, Math.max(0, markY - 5)) }}
            >
              {axisPrice(heat.markPx)}
            </span>
          )}
          {bottomShown && <span className={cn(AXIS, "bottom-0 text-[#646c64]")}>{axisPrice(low)}</span>}
        </div>
        <div ref={boxRef} className={cn(WELL, "min-w-0 flex-1 overflow-hidden bg-[#0e100e]")} style={{ height: MAP_H + 2 }}>
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={label}
            tabIndex={0}
            onPointerMove={fromPointer}
            onPointerDown={fromPointer}
            onPointerLeave={(e) => {
              // Keep the keyboard's cell while the map still has focus.
              if (document.activeElement !== e.currentTarget) setPicked(null);
            }}
            onFocus={() => setPicked((p) => p ?? { col: cols - 1, row: markRow })}
            onBlur={() => setPicked(null)}
            onKeyDown={onKeyDown}
            // The focus frame is an OUTLINE drawn inside the edge: a ring is a
            // box-shadow, and an inset one is painted under the canvas's own
            // pixels while an outer one is clipped by the well around it.
            className="animate-sigma-overlay-in block w-full cursor-crosshair outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
            style={{ height: MAP_H }}
          />
        </div>
      </div>
      {/* One line at any width: the dashed stroke is shown as a stroke (not
          spelled out), nothing wraps, and the middle label is the one that
          gives way if a long price ever runs out of room. */}
      <div className="ml-12 mt-1 flex h-3.5 items-center justify-between gap-1.5 whitespace-nowrap text-[10px] leading-none tabular-nums text-[#646c64]">
        <span className="shrink-0">{timeLabel(heat.times[0], heat.range === "24h")}</span>
        <span className="flex min-w-0 items-center gap-1">
          <span aria-hidden className="w-3 shrink-0 border-t border-dashed border-white/70" />
          <span className="min-w-0 truncate">mark {axisPrice(heat.markPx)}</span>
        </span>
        <span className="shrink-0">now</span>
      </div>
      {/* Always two lines tall, so reading a cell never moves the card. */}
      <p aria-live="polite" className="mt-1.5 h-[30px] overflow-hidden text-[10px] leading-[15px] tabular-nums text-[#c9d1c9]">
        {readout}
      </p>
    </>
  );
}

/** Same footprint as HeatMap (map, time edge, readout) for the states
 *  without a picture: words in a box, never an empty heat map. */
function MapPlaceholder({ loading, text }: { loading: boolean; text: string }) {
  return (
    <>
      <div
        className={cn(
          WELL,
          "flex items-center justify-center px-3 text-center text-[12px] leading-snug",
          loading ? "animate-pulse bg-[#1e221e] text-[#8b938b]" : "bg-[#0e100e] text-[#c9d1c9]"
        )}
        style={{ height: MAP_H + 2 }}
      >
        {text}
      </div>
      <div aria-hidden className="mt-1 h-3.5" />
      <div aria-hidden className="mt-1.5 h-[30px]" />
    </>
  );
}

export function LiquidationHeatCard({
  heat,
  range,
  onRange,
  state,
  className,
}: {
  heat: LiquidationHeat | null;
  range: LiqRange;
  onRange: (r: LiqRange) => void;
  state: "loading" | "ready" | "unavailable";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rangeWords = LIQ_RANGES.find((r) => r.id === range)?.long ?? "the selected range";
  // A grid is only drawn when it is ready AND it is this range's grid — a
  // caller that is still holding the previous range's data gets "loading".
  const ready = state === "ready" && heat !== null && heat.range === range;
  const loading = !ready && (state === "loading" || (state === "ready" && heat !== null));
  const shown = ready ? heat : null;
  // An estimate whose every level lies outside the frame has figures but no
  // picture. The model widens the frame so this should not arise, but a grid
  // with nothing in it is still never drawn as a reading: it is said in words.
  const drawn = shown !== null && shown.maxUsd > 0;

  // The sentence in the map's box when there is no picture. It is said once,
  // there — the headline line below stays an empty reserved block.
  const boxText = shown
    ? "Every estimated level sits outside the price range shown."
    : loading
      ? "Building the estimate…"
      : "No liquidation estimate for this range.";
  const headline = shown ? describeLiquidationHeat(shown) : null;
  const note = shown
    ? `Estimated from volume traded in ${rangeWords}. The two figures count every level still standing, at any distance from price. The liquidation cue card and the market read use a fixed ten-day estimate within 10% of price, so they can name a different side.`
    : loading
      ? `Reading the volume traded in ${rangeWords}.`
      : `Candles, open interest or the leverage tiers could not be read for ${rangeWords}, so nothing is drawn.`;

  return (
    <div className={className}>
      {/* The toggle drops to its own line when the column is narrow — in every
          state alike, so the height still does not depend on the range. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className={MICRO}>Liquidation heat map</span>
          <span
            title="Modelled from open interest, traded volume and leverage tiers. Not real positions."
            className="rounded border border-[#2c322c] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-[#8b938b]"
          >
            Estimated
          </span>
        </div>
        <div role="group" aria-label="Heat map range" className={PILL_TRACK}>
          {LIQ_RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={r.id === range}
              // Starts with the visible text, so "click 24H" by voice finds it.
              aria-label={`${r.label}, estimate over ${r.long}`}
              onClick={() => onRange(r.id)}
              className={cn(
                "rounded-lg px-2 py-0.5 text-[11px] font-bold tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                r.id === range ? PILL_ON : PILL_OFF
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2.5">
        {shown && drawn ? (
          // Keyed by range so a picked cell and the fade restart with the grid.
          <HeatMap key={shown.range} heat={shown} />
        ) : (
          <MapPlaceholder loading={loading} text={boxText} />
        )}
      </div>

      {/* Legend: the ramp in words as well as colour. */}
      <div className="mt-1.5 flex h-3.5 items-center gap-1.5 text-[10px] leading-none text-[#8b938b]">
        <span>less</span>
        <span
          aria-hidden
          className="h-1.5 min-w-0 flex-1 rounded-full border border-[#232723] bg-[#0e100e]"
          style={drawn ? { backgroundImage: RAMP_CSS } : undefined}
        />
        <span>more</span>
      </div>
      <p className="mt-0.5 h-3.5 text-[10px] leading-[14px] text-[#646c64]">
        Colour = est. liquidation notional per cell
      </p>

      <dl className="mt-2 space-y-0.5 border-t border-[#232723] pt-2 text-[11px] tabular-nums">
        <div className="flex h-[18px] items-center justify-between gap-2">
          <dt className="min-w-0 truncate text-[#8b938b]">Est. long liquidations below</dt>
          <dd className="shrink-0 font-semibold text-white">{shown ? formatUsd(shown.longUsd) : "—"}</dd>
        </div>
        <div className="flex h-[18px] items-center justify-between gap-2">
          <dt className="min-w-0 truncate text-[#8b938b]">Est. short liquidations above</dt>
          <dd className="shrink-0 font-semibold text-white">{shown ? formatUsd(shown.shortUsd) : "—"}</dd>
        </div>
      </dl>

      {/* Min-heights sized for the longest wording at a 280px column, so a
          short sentence and a long one take the same room. */}
      {headline !== null ? (
        <p className="mt-2 min-h-[32px] text-[12px] font-semibold leading-4 text-white">{headline}</p>
      ) : (
        <div aria-hidden className="mt-2 min-h-[32px]" />
      )}
      <p className="mt-1 min-h-[45px] text-[10px] leading-[15px] text-[#8b938b]">{note}</p>

      <div className="mt-1.5 border-t border-[#232723] pt-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 rounded text-left text-[11px] font-semibold text-[#8b938b] transition-colors duration-150 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          How this is estimated
          <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 shrink-0 transition-transform duration-150", open && "rotate-180")} />
        </button>
        {open && (
          <div className="animate-sigma-overlay-in mt-2 space-y-1.5 text-[11px] leading-snug text-[#8b938b]">
            <p className="text-[#c9d1c9]">{NO_FEED}</p>
            {shown && (
              <ul className="list-disc space-y-1 pl-4">
                {shown.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
                <li>
                  On the map the solid line is the closing price and the dashed line is the mark the estimate was
                  built on.
                </li>
                <li>
                  Colour follows the square root of a cell&apos;s estimated notional against the largest cell, so
                  small levels stay visible. A cell with no estimated level is left unpainted.
                </li>
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
