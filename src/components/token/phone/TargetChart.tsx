"use client";

// The target chart: the screen a tap on the thesis drawer's Target opens.
// Founder, 2026-12-23: "When you create a thesis and pick your market cap or
// price exit / expectations. We should have it where you click on the target
// bubble and a modal with a chart pops up and you slide your thumb to
// determine where on the chart you want your target exit and it will auto
// populate because if someone misspells the market cap and puts 3$ instead of
// 3 billion that is a problem."
// And, on the first one drawn (a bare line of its own on an empty screen):
// "we should see the actual lines on the chart as we set our target. Just
// like the other mobile charts but the line with the bubble at the right side
// is how we set the target level we want" and "The target chart should look
// really close to a regular chart with token graphic, market cap and
// everything else."
//
// SO THIS IS THE TOKEN PAGE'S OWN CHART SCREEN, with one thing added. The
// page hands in its parts as they stand: the chart screen's head (the token's
// picture, its name, its market cap and move), its chart (TokenChart, with
// the reader's own settings: line or candles, volume, indicators, drawings)
// and its range row. Added over the chart: ONE LINE WITH ITS BUBBLE AT THE
// RIGHT, which a thumb anywhere on the chart slides up and down. The figure
// it stands on is written large above the chart, where the token page writes
// the price: in the unit the drawer's switch is on (dollars or market cap),
// with the other unit beside it and the move from today under it. "Set"
// hands the drawer the price that height stands for.
//
// The chart is drawn in the unit the target is read in, so the scale, the
// tags and the line all say the same thing. The page's candles are hung from
// the market cap; read in dollars they are brought to the price here.
//
// NO CANDLES (a stock, an asset with no market cap to hang them from, a feed
// that did not answer): no line is made up. The scale, today's value and the
// position's entry are still drawn, and the target is set against those.
//
// "AUTO SELL" (founder, 2026-12-23, once the screen stood: "Can we add an
// 'auto sell' button as a toggle above the right side of the set target
// button? [It is] as a limit order system. We will continue to build out the
// limit / auto buy and sell features but this seems like a good point to add
// this button to this feature."). So: the app's own switch (FilterSwitch,
// the trade settings' switch) over the right end of "Set", and what it is
// set to goes back to the drawer with the target.
// ⚠️ DRAWN, WITH NOTHING BEHIND IT YET. No order is placed by it: the app has
// no spot limit order to place. What exists is the automated limit orders'
// rule list (features/automation: a rule is a side, a price trigger, a limit
// and a size), and every venue there is a dry run until a keeper and a
// delegated signer are built (its venues.ts says so). When that is built,
// this switch writes that rule: sell the position, at the target, when the
// price is at or above it. Until then the switch is offered ONLY where the
// caller says so (the page: development builds), by the founder's own rule
// for a control that cannot act yet (2026-10-19, pinned by verify-honest-
// actions: "wired to the real server path ... or hidden until it can be").
// Told to him.
//
// THE RANGE (targetPick.ts has the rules and their checks): it opens fitted
// to the candles with room on the side the thesis points; the line rests on
// round figures; a thumb held at the top or the foot of the plot stretches
// the range that way; and when the thumb lets go it is the fitted range
// again, widened only as far as the target needs.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { FilterSwitch } from "@/components/filters/primitives/FilterSwitch";
import { MAX_TARGET_USD } from "@/lib/thesis/math";
import { cn } from "@/lib/utils";
import { pctAbs, usdAxis, usdCompact3 } from "./phoneTokenMath";
import {
  MAX_MULTIPLE,
  domainTicks,
  edgeOf,
  moveTo,
  openDomain,
  pushDomain,
  snap,
  snapStep,
  stepText,
  targetCapText,
  targetUsdText,
  valueAt,
  yAt,
  type Domain,
} from "./targetPick";
import { TokenChart } from "./TokenChart";
import p from "./phoneToken.module.css";
import s from "./phoneTrade.module.css";

const UP = "#4ade80";
const DOWN = "#fb7185";
const AXIS = "#6b6c76";
const INK = "#e4e4e7";
const ACCENT = "#4de6fb";
/** Where the chart's own tag starts, from the right edge (TokenChart.tsx),
 *  and where its scale's labels do. The target's bubble starts there too. */
const TAG_X = 64;
const SCALE_X = 58;

/** What the page's chart takes, less what this screen decides itself. */
type PageChart = Omit<ComponentProps<typeof TokenChart>, "tool" | "editable" | "height" | "domain" | "onPlot" | "axisText" | "tagText">;

/** What the drawer asks for: the target as it stands and where to hand the
 *  new one. The page adds its own chart to these. */
export interface TargetAsk {
  /** What is being set: "Target", a perp's "Exit", a sale's "Re-entry". */
  label: string;
  /** The unit the target is read in: the drawer's switch. */
  unit: "usd" | "mc";
  /** Today's price. The chart cannot open without it. */
  priceNow: number;
  capNow: number | null;
  /** The thesis points up (Bullish, Long). */
  up: boolean;
  /** The target as it stands, as a price. Null: none set yet. */
  target: number | null;
  /** The position's average entry, as a price. Null where none is known. */
  entry: number | null;
  /** The "Auto sell" switch: how it stands as the screen opens. Left out,
   *  the screen has no switch (see this file's head for when it is given). */
  autoSell?: boolean;
  onSet: (priceUsd: number, autoSell: boolean) => void;
  onClear: () => void;
  onClose: () => void;
}

export interface TargetChartProps extends TargetAsk {
  /** The chart screen's head, as the page draws it: the way back, the
   *  token's picture, its name, its market cap and move. */
  head: ReactNode;
  /** The chart screen's range row. */
  ranges: ReactNode;
  /** The page's own chart: its candles (hung from the market cap) and the
   *  reader's settings. */
  chart: PageChart;
  /** Called as the screen opens and as it goes (the page shows its widest
   *  window while a target is set, and puts back the one it had). */
  onOpened?: () => void;
  onGone?: () => void;
}

/** A step for today's own value on its tag: three figures of it. */
const figureStep = (v: number) => (v > 0 ? Math.pow(10, Math.floor(Math.log10(v)) - 2) : 1);
const nothing = () => {};
const NO_LEVELS: readonly never[] = [];

export function TargetChart({
  label,
  unit,
  priceNow,
  capNow,
  up,
  target,
  entry,
  autoSell,
  onSet,
  onClear,
  onClose,
  head,
  ranges,
  chart,
  onOpened,
  onGone,
}: TargetChartProps) {
  const hasCap = capNow != null && capNow > 0;
  const inCap = unit === "mc" && hasCap;
  // Today's value in this chart's unit, and how many of that unit one dollar
  // of price is (a market cap moves with its price, so the ratio holds).
  const now = inCap ? (capNow as number) : priceNow;
  const perPrice = now / priceNow;
  // The page's candles are hung from the market cap: this brings them to the
  // unit the target is read in.
  const k = hasCap ? now / (capNow as number) : 1;
  const ceiling = Math.min(now * MAX_MULTIPLE, MAX_TARGET_USD * perPrice);

  useEffect(() => {
    onOpened?.();
    return () => onGone?.();
    // Once, as the screen opens and as it goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const points = useMemo(
    () => (chart.points && k !== 1 ? chart.points.map((c) => ({ ...c, o: c.o * k, h: c.h * k, l: c.l * k, c: c.c * k })) : chart.points),
    [chart.points, k]
  );
  const history = useMemo(
    () => (chart.history && k !== 1 ? chart.history.map((c) => ({ ...c, o: c.o * k, h: c.h * k, l: c.l * k, c: c.c * k })) : chart.history),
    [chart.history, k]
  );
  const drawings = useMemo(
    () => (k !== 1 ? chart.drawings.map((d) => ({ ...d, pts: d.pts.map((pt) => ({ t: pt.t, v: pt.v * k })) })) : chart.drawings),
    [chart.drawings, k]
  );
  const candles = useMemo(() => {
    if (!points || points.length < 2) return null;
    let low = Infinity;
    let high = -Infinity;
    for (const c of points) {
      if (c.l < low) low = c.l;
      if (c.h > high) high = c.h;
    }
    return { low, high };
  }, [points]);

  const startTarget = target != null && target > 0 ? Math.min(ceiling, target * perPrice) : null;
  const [domain, setDomainState] = useState<Domain>(() => openDomain({ low: null, high: null, now, target: startTarget, up }));
  // The line's value, in the chart's unit.
  const [level, setLevelState] = useState<number>(startTarget ?? now);
  const [placed, setPlaced] = useState(startTarget !== null);
  const [held, setHeld] = useState(false);
  const [auto, setAuto] = useState(autoSell === true);

  const domRef = useRef(domain);
  const levelRef = useRef(level);
  const placedRef = useRef(placed);
  const setDomain = useCallback((d: Domain) => {
    domRef.current = d;
    setDomainState(d);
  }, []);
  const setLevel = useCallback((v: number) => {
    levelRef.current = v;
    setLevelState(v);
  }, []);
  const mark = useCallback(() => {
    placedRef.current = true;
    setPlaced(true);
  }, []);

  /** The range the chart rests on: fitted to the candles on screen, widened
   *  only as far as the line needs. A stretch does not outlast the thumb. */
  const fit = useRef<{ low: number | null; high: number | null }>({ low: null, high: null });
  const rest = useCallback(() => {
    const next = openDomain({ low: fit.current.low, high: fit.current.high, now, target: placedRef.current ? levelRef.current : null, up });
    const d = domRef.current;
    if (next.min !== d.min || next.max !== d.max) setDomain(next);
  }, [now, up, setDomain]);
  // The candles arrive after the screen opens, and change with the range
  // row: the range is fitted to them each time, unless a thumb is on the
  // plot (a range must never jump under a thumb; it is fitted as it lifts).
  const finger = useRef<number | null>(null);
  useEffect(() => {
    fit.current = { low: candles?.low ?? null, high: candles?.high ?? null };
    if (finger.current === null) rest();
  }, [candles, rest]);

  // The plot's edges, as the chart under the line reports them (they move
  // when the reader's indicator strips are on).
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 390, h: 420 });
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setSize({ w: node.clientWidth || 390, h: Math.max(180, node.clientHeight || 420) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  const width = size.w;
  const height = size.h;
  const [plot, setPlot] = useState({ top: 18, bottom: size.h - 33, right: Math.max(60, size.w - 77.5) });
  const geo = useRef(plot);
  const onPlot = useCallback((g: { top: number; bottom: number; right: number }) => {
    geo.current = g;
    setPlot((was) => (was.top === g.top && was.bottom === g.bottom && was.right === g.right ? was : g));
  }, []);

  /** Put the line at a height of the plot. */
  const place = useCallback(
    (y: number) => {
      const g = geo.current;
      const d = domRef.current;
      const v = snap(valueAt(y, g.top, g.bottom, d), snapStep(d, g.bottom - g.top), ceiling);
      if (v !== levelRef.current) setLevel(v);
      mark();
    },
    [ceiling, mark, setLevel]
  );

  // While a thumb is down, each frame asks whether it is in one of the two
  // stretching edges, and stretches the range under it if so.
  const frame = useRef(0);
  const stamp = useRef(0);
  const tick = useCallback(
    (t: number) => {
      const y = finger.current;
      if (y === null) return;
      const dt = Math.min(0.05, Math.max(0, (t - stamp.current) / 1000));
      stamp.current = t;
      const g = geo.current;
      const edge = edgeOf(y, g.top, g.bottom);
      if (edge) {
        const next = pushDomain(domRef.current, edge.edge, edge.depth, dt, ceiling);
        if (next !== domRef.current) {
          setDomain(next);
          place(y);
        }
      }
      frame.current = requestAnimationFrame(tick);
    },
    [ceiling, place, setDomain]
  );
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const heightOf = (e: ReactPointerEvent<SVGRectElement>): number | null => {
    const r = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    return r ? e.clientY - r.top : null;
  };
  const onDown = (e: ReactPointerEvent<SVGRectElement>) => {
    const y = heightOf(e);
    if (y === null) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured: the line still follows while the finger stays on the plot.
    }
    finger.current = y;
    setHeld(true);
    place(y);
    stamp.current = performance.now();
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(tick);
  };
  const onMove = (e: ReactPointerEvent<SVGRectElement>) => {
    if (finger.current === null) return;
    const y = heightOf(e);
    if (y === null) return;
    finger.current = y;
    place(y);
  };
  const onUp = () => {
    if (finger.current === null) return;
    finger.current = null;
    cancelAnimationFrame(frame.current);
    setHeld(false);
    rest();
  };

  /** One step up or down by the keys: the same round figures. */
  const nudge = useCallback(
    (steps: number) => {
      const g = geo.current;
      const step = snapStep(domRef.current, g.bottom - g.top);
      setLevel(snap(levelRef.current + steps * step, step, ceiling));
      mark();
      rest();
    },
    [ceiling, mark, rest, setLevel]
  );
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const steps = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : e.key === "PageUp" ? 10 : e.key === "PageDown" ? -10 : null;
    if (steps === null) return;
    e.preventDefault();
    nudge(steps);
  };

  // Escape closes this screen only, not the screens under it.
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [onClose]);

  const vy = (v: number) => yAt(v, plot.top, plot.bottom, domain);
  const scale = useMemo(() => domainTicks(domain, plot.bottom - plot.top), [domain, plot.bottom, plot.top]);

  // The figure, written as the drawer writes it. The scale's labels keep the
  // decimals their own step needs.
  const figure = inCap ? targetCapText(level) : targetUsdText(level);
  const other = inCap ? targetUsdText(level / perPrice) : hasCap ? targetCapText((level / priceNow) * (capNow as number)) : null;
  const move = placed ? moveTo(now, level) : null;
  const above = level >= now;
  const tickText = (v: number, step: number) => (inCap ? usdAxis(v, step) : stepText(v, step));
  const nowText = inCap ? usdCompact3(now) : stepText(now, figureStep(now));
  const nowW = Math.min(60, Math.max(42, nowText.length * 6.1 + 10));

  const nowY = vy(now);
  const lineY = vy(level);
  // The bubble starts where the chart's own tag starts, and grows to the
  // left when its figure is longer than that tag's room. Until a thumb has
  // put the line somewhere it stands on today's value and says so, in that
  // tag's own words, over that tag.
  const bubbleText = placed ? figure : nowText;
  const bubbleW = Math.max(42, bubbleText.length * 6.1 + 10);
  const bubbleX = Math.min(width - TAG_X, width - 2 - bubbleW);
  const entryV = entry != null && entry > 0 ? entry * perPrice : null;
  const setWords = `Set ${label.toLowerCase()}`;
  const tintTop = Math.max(plot.top, Math.min(nowY, lineY));
  const tintFoot = Math.min(plot.bottom, Math.max(nowY, lineY));

  return (
    <div className={s.pick} role="dialog" aria-modal="true" aria-label={`${label} on the chart`}>
      {head}

      {/* Where the token page writes the price: the target, the move it is
          from today, and the same figure in the other unit. */}
      <div className={p.hero}>
        <div className={p.priceRow} style={{ marginTop: 14 }} aria-live="polite">
          <div>
            <div className="text-[14px] leading-[18px] text-[#6b6c76]">{label}</div>
            <div className={p.price} style={placed ? undefined : { color: "#4a4d4a" }}>
              {figure}
            </div>
            <div className={cn(p.move, move == null ? p.flat : above ? p.up : p.down)} style={{ minHeight: 18 }}>
              {move != null ? (
                <>
                  <span aria-hidden="true">{above ? "▲" : "▼"} </span>
                  {pctAbs(move)}
                </>
              ) : null}
            </div>
          </div>
          {other ? (
            <div className={p.stat} style={{ paddingTop: 28 }}>
              <span className={p.statValue} style={placed ? undefined : { color: "#4a4d4a" }}>
                {other}
              </span>
              <span className={p.statLabel}>{inCap ? "Price" : "Market cap"}</span>
            </div>
          ) : null}
        </div>
      </div>

      <div
        ref={box}
        className={p.expChart}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={ceiling}
        aria-valuenow={level}
        aria-valuetext={`${figure}${inCap ? " market cap" : ""}`}
        onKeyDown={onKey}
      >
        <TokenChart
          {...chart}
          points={points}
          history={history}
          drawings={drawings}
          emptyText=""
          // The position's entry is part of setting a target: drawn whatever
          // the reader's "Avg. entry" display says.
          show={{ ...chart.show, avgEntry: entryV !== null }}
          avgEntry={entryV}
          tool={null}
          editable={false}
          selected={null}
          onSelect={nothing}
          onDrawn={nothing}
          // The kept levels are not drawn here: this screen's own line is the one being set.
          levels={NO_LEVELS}
          domain={domain}
          onPlot={onPlot}
          axisText={inCap ? undefined : stepText}
          tagText={inCap ? undefined : (v) => stepText(v, figureStep(v))}
        />

        <svg width={width} height={height} style={{ position: "absolute", top: 0, left: 0, display: "block" }} aria-hidden="true">
          {/* With no candles the chart under this draws nothing: the scale,
              today's value and the entry are drawn here, and no line. */}
          {candles === null ? (
            <g>
              <defs>
                <pattern id="target-chart-dots" width="9" height="9" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="0.6" fill="#ffffff" opacity="0.045" />
                </pattern>
              </defs>
              <rect x="0" y={plot.top} width={width} height={Math.max(0, plot.bottom - plot.top)} fill="url(#target-chart-dots)" />
              {scale.ticks.map((v) => {
                const y = vy(v);
                if (y < plot.top - 2 || y > plot.bottom + 2 || Math.abs(y - nowY) < 19) return null;
                return (
                  <text key={v} x={width - SCALE_X} y={y + 3.6} fontSize="10" fill={AXIS}>
                    {tickText(v, scale.step)}
                  </text>
                );
              })}
              {entryV !== null && entryV >= domain.min && entryV <= domain.max ? (
                <g>
                  <line x1="0" x2={plot.right} y1={vy(entryV)} y2={vy(entryV)} stroke={INK} strokeWidth="1" strokeDasharray="5 4" opacity="0.7" />
                  <text x="6" y={vy(entryV) - 5} fontSize="10" fill={INK} opacity="0.8">
                    Avg. entry
                  </text>
                </g>
              ) : null}
              <line x1="0" x2={width - TAG_X} y1={nowY} y2={nowY} stroke={AXIS} strokeWidth="1" strokeDasharray="3 3" />
              <rect x={width - TAG_X} y={nowY - 10} width={nowW} height="20" rx="4" fill="#2c302c" />
              <text x={width - TAG_X + nowW / 2} y={nowY + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff">
                {nowText}
              </text>
            </g>
          ) : null}

          {/* Between today's value and the target. */}
          {placed && tintFoot > tintTop ? (
            <rect x="0" y={tintTop} width={plot.right} height={tintFoot - tintTop} fill={above ? UP : DOWN} opacity="0.07" />
          ) : null}

          {/* THE TARGET: one line across the chart with its bubble at the
              right. Quieter until a thumb has put it somewhere (the bubble
              stays solid: it stands over the chart's own tag). */}
          <line x1="0" x2={bubbleX} y1={lineY} y2={lineY} stroke={ACCENT} strokeWidth={held ? 2 : 1.5} opacity={placed ? 1 : 0.6} />
          <rect x={bubbleX} y={lineY - 10} width={bubbleW} height="20" rx="4" fill={placed ? ACCENT : "#1d6f7b"} />
          <text x={bubbleX + bubbleW / 2} y={lineY + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={placed ? "#03252b" : "#d9fbff"}>
            {bubbleText}
          </text>

          {/* The whole chart takes the thumb. */}
          <rect
            x="0"
            y="0"
            width={width}
            height={height}
            fill="transparent"
            style={{ touchAction: "none", cursor: "ns-resize" }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
        </svg>
      </div>

      {ranges}

      <div className={s.pickFoot}>
        {autoSell !== undefined ? (
          // Over the right end of "Set": the app's own switch, with its name.
          <div className={s.pickAuto}>
            <label htmlFor="target-auto-sell" className={s.pickAutoName}>
              Auto sell
            </label>
            <FilterSwitch id="target-auto-sell" checked={auto} onChange={setAuto} ariaLabel="Auto sell" box="h-9 w-11" />
          </div>
        ) : null}
        <div className={p.buyRow}>
          {target != null ? (
            <button type="button" className={s.pickClear} onClick={onClear}>
              Clear
            </button>
          ) : null}
          <button
            type="button"
            aria-disabled={!placed || undefined}
            className={cn(p.buy, !placed && s.pickSetOff)}
            onClick={() => {
              if (placed) onSet(Math.min(MAX_TARGET_USD, level / perPrice), autoSell !== undefined && auto);
            }}
          >
            {setWords}
          </button>
        </div>
      </div>
    </div>
  );
}
