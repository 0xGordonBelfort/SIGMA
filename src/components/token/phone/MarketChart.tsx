"use client";

// A thesis market's odds as two lines, Yes's and No's, drawn in the token
// page's own chart box.
//
// Founder, 2026-12-24, with two photos of Morfi's market screen: "I like the
// second photo chart a lot. Maybe make the lines two different colors". Then,
// having seen the wheel beside it: "we should stick with the chart version ...
// full page like the token trading page ... Same exact set of the token charts
// but with the thesis style chart in its charted area".
//
// SO THE BOX IS THE TOKEN CHART'S, by its own measurements (TokenChart.tsx
// exports them): its height, its plot, its price scale and tags, its four time
// labels, its dotted ground (ChartGrid), LIVE's gap at the right, and the way a
// finger held on it reads it. WHAT IS DRAWN IN IT IS THE PHOTO'S: two smooth
// lines that fade in at the left, each ending in a dot in a round,
// against a scale in percent. Each line's tag stands where the token's price
// tag does. The colours are the wheel's: blue for Yes, red for No.
//
// One history draws both lines. A price holds until the next trade moves it
// (tabMath.oddsAcross), so a quiet market is a flat line, never a slope drawn
// between two trades a day apart.

import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { LiveThesisMarket } from "@/lib/thesis/market";
import { ChartGrid } from "./ChartGrid";
import { SIDE_COLOUR } from "./OddsWheel";
import { LIVE_LEAD, timeLabel } from "./phoneTokenMath";
import {
  marketWindow,
  oddsAcross,
  oddsCandles,
  oddsScale,
  sideAt,
  smoothLine,
  yesAt,
  yesPrice,
  type MarketRange,
  type MarketSide,
  type MarketTrade,
  type OddsPoint,
} from "./tabMath";
import { FOOT, HEIGHT, PLOT_TOP, RIGHT_GUTTER, SCALE_X, TAG_X, TIME_AT } from "./TokenChart";

/** How many moments of the window are read off the history: one every pixel,
 *  so a crest is drawn round and not cut flat between two of them. */
const STEPS = 312;
/** How many of them each averages either side, which rounds the lines as the
 *  photo's are. The finger reads the price itself. */
const ROUND = 3.5;
/** How many candles, or volume bars, a window is cut into. */
const BARS = 44;
/** How far in from the left the lines come up to their full strength. */
const FADE = 30;

const SIDES = ["Yes", "No"] as const;
const UP = "#4ade80";
const DOWN = "#fb7185";
const AXIS = "#6b6c76";
const INK = "#e4e4e7";
/** The figure on each side's tag. */
const TAG_INK = { Yes: "#04192c", No: "#2b0a10", level: "#0b0d0b" } as const;

export interface MarketShow {
  yes: boolean;
  no: boolean;
  volume: boolean;
}

export function MarketChart({
  market,
  history,
  trades,
  now,
  range,
  show,
  candles,
  height: fixedHeight,
  whole = false,
}: {
  market: Pick<LiveThesisMarket, "sides">;
  /** What Yes stood at after each trade, oldest first; its opening price
   *  first of all. */
  history: readonly OddsPoint[];
  trades: readonly Pick<MarketTrade, "at" | "usd" | "side">[];
  now: number;
  range: MarketRange;
  show: MarketShow;
  /** One side as candles, in place of the two lines: Yes's, or No's while
   *  Yes is turned off. */
  candles: boolean;
  /** A fixed height. Left out, the chart fills the box it is put in. */
  height?: number;
  /** The expanded chart: nothing under it scrolls, so it takes the finger
   *  whole. */
  whole?: boolean;
}) {
  // Its own names for its fades: Safari keeps one entry for a name.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 390, h: fixedHeight ?? HEIGHT });
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setSize({ w: node.clientWidth || 390, h: fixedHeight ?? Math.max(180, node.clientHeight || HEIGHT) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [fixedHeight]);
  const width = size.w;
  const height = size.h;
  const plotBottom = height - FOOT;
  const plotRight = Math.max(60, width - RIGHT_GUTTER);

  const [finger, setFinger] = useState<number | null>(null);
  const yesNow = yesPrice(market) ?? 0.5;
  const drawn = useMemo(() => {
    const { t0, t1 } = marketWindow(history, range, now);
    const plot = plotBottom - PLOT_TOP;
    const across = oddsAcross(history, t0, t1, STEPS, ROUND);
    // It ends where the two buttons under it stand.
    const points = [...across.slice(0, -1), { t: t1, yes: yesNow }];
    const barSide: MarketSide = show.yes || !show.no ? "Yes" : "No";
    const bars = candles ? oddsCandles(history, barSide, t0, t1, BARS) : [];
    const reached = candles ? bars.flatMap((b) => [b.h, b.l]) : points.map((o) => o.yes);
    const scale = oddsScale(reached, yesNow, plot, { apart: 23, clear: 19 });
    // LIVE's line ends short of the edge, with room for what comes next.
    const end = range === "live" ? plotRight * (1 - LIVE_LEAD) : plotRight;
    const tx = (t: number) => (t1 > t0 ? ((t - t0) / (t1 - t0)) * end : end);
    const ty = (v: number) => PLOT_TOP + ((scale.hi - v) / (scale.hi - scale.lo)) * plot;
    const slot = end / BARS;
    const dollars = Array.from({ length: BARS }, () => ({ Yes: 0, No: 0 }));
    for (const o of trades) {
      if (o.at < t0 || o.at > t1 || !(t1 > t0)) continue;
      dollars[Math.min(BARS - 1, Math.floor(((o.at - t0) / (t1 - t0)) * BARS))][o.side] += o.usd;
    }
    return {
      points,
      t0,
      span: t1 - t0,
      tEdge: t1 > t0 ? t0 + ((t1 - t0) * plotRight) / end : t1,
      end,
      tx,
      ty,
      slot,
      body: Math.max(1.5, Math.min(9, slot * 0.62)),
      bars,
      barSide,
      marks: scale.marks,
      dollars,
      most: Math.max(0, ...dollars.map((d) => d.Yes + d.No)),
      lines: SIDES.map((side) => ({ side, d: smoothLine(points.map((o) => ({ x: tx(o.t), y: ty(sideAt(side, o.yes)) }))) })),
    };
  }, [history, trades, now, range, candles, show.yes, show.no, plotBottom, plotRight, yesNow]);

  // The side in front is drawn over the other.
  const front: MarketSide = yesNow >= 0.5 ? "Yes" : "No";
  const shown = (candles ? [drawn.barSide] : SIDES.filter((side) => (side === "Yes" ? show.yes : show.no))).sort((a, b) =>
    a === front ? 1 : b === front ? -1 : 0
  );
  const start = drawn.tx(drawn.points[0].t);

  const follow = (e: ReactPointerEvent<SVGRectElement>) => {
    const left = e.currentTarget.ownerSVGElement?.getBoundingClientRect().left ?? 0;
    const at = e.clientX - left;
    let best = 0;
    drawn.points.forEach((o, i) => {
      if (Math.abs(drawn.tx(o.t) - at) < Math.abs(drawn.tx(drawn.points[best].t) - at)) best = i;
    });
    setFinger(best);
  };
  const read = finger === null ? null : (drawn.points[Math.min(finger, drawn.points.length - 1)] ?? null);
  // What it says is the price at that moment, not the rounded line's.
  const readYes = read === null ? 0.5 : read === drawn.points[drawn.points.length - 1] ? yesNow : yesAt(history, read.t);
  const readX = read ? drawn.tx(read.t) : 0;
  const pctOf = (side: MarketSide, yes: number) => (side === "Yes" ? Math.round(yes * 100) : 100 - Math.round(yes * 100));
  const readText = read
    ? [...SIDES.filter((side) => shown.includes(side)).map((side) => `${side} ${pctOf(side, readYes)}%`), timeLabel(read.t, drawn.span)].join(" · ")
    : "";
  const readWidth = readText.length * 5.7 + 16;
  const readLeft = Math.max(2, Math.min(width - readWidth - 2, readX - readWidth / 2));

  return (
    <div
      ref={box}
      style={{ height: fixedHeight ?? "100%", position: "relative", touchAction: whole ? "none" : "pan-y", userSelect: "none" }}
    >
      <svg
        width={width}
        height={height}
        style={{ display: "block" }}
        role="img"
        aria-label={`Yes ${pctOf("Yes", yesNow)}%, No ${pctOf("No", yesNow)}%. Yes stood at ${pctOf("Yes", drawn.points[0].yes)}% where this chart begins.`}
      >
        <defs>
          {SIDES.map((side) => (
            <linearGradient key={side} id={`odds-${side}-${uid}`} gradientUnits="userSpaceOnUse" x1={start} x2={start + FADE} y1="0" y2="0">
              <stop offset="0" stopColor={SIDE_COLOUR[side]} stopOpacity="0" />
              <stop offset="1" stopColor={SIDE_COLOUR[side]} />
            </linearGradient>
          ))}
        </defs>
        <ChartGrid id={uid} width={width} height={height} />

        {show.volume && drawn.most > 0
          ? drawn.dollars.map((d, i) => {
              const tall = (usd: number) => (usd / drawn.most) * (plotBottom - PLOT_TOP) * 0.2;
              const x = (i + 0.5) * drawn.slot - drawn.body / 2;
              return (
                <g key={`v${i}`} opacity="0.4">
                  {d.Yes > 0 ? <rect x={x} y={plotBottom - tall(d.Yes)} width={drawn.body} height={tall(d.Yes)} fill={SIDE_COLOUR.Yes} /> : null}
                  {d.No > 0 ? (
                    <rect x={x} y={plotBottom - tall(d.Yes) - tall(d.No)} width={drawn.body} height={tall(d.No)} fill={SIDE_COLOUR.No} />
                  ) : null}
                </g>
              );
            })
          : null}

        {candles
          ? drawn.bars.map((b, i) => {
              const x = drawn.tx(b.t);
              const rise = b.c >= b.o;
              const top = drawn.ty(Math.max(b.o, b.c));
              return (
                <g key={i} stroke={rise ? UP : DOWN} fill={rise ? UP : DOWN}>
                  <line x1={x} x2={x} y1={drawn.ty(b.h)} y2={drawn.ty(b.l)} strokeWidth="1" />
                  <rect
                    x={x - drawn.body / 2}
                    y={top}
                    width={drawn.body}
                    height={Math.max(1, drawn.ty(Math.min(b.o, b.c)) - top)}
                    stroke="none"
                  />
                </g>
              );
            })
          : shown.map((side) => (
              <path
                key={side}
                d={drawn.lines.find((l) => l.side === side)?.d}
                fill="none"
                stroke={`url(#odds-${side}-${uid})`}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
        {candles
          ? null
          : shown.map((side) => {
              const y = drawn.ty(sideAt(side, yesNow));
              return (
                <g key={side}>
                  <circle cx={drawn.end} cy={y} r="9" fill={SIDE_COLOUR[side]} opacity="0.2" />
                  <circle cx={drawn.end} cy={y} r="4" fill={SIDE_COLOUR[side]} />
                </g>
              );
            })}

        {drawn.marks.map((m) => {
          const y = PLOT_TOP + m.y;
          if (!m.now) {
            return (
              <text key={m.text} x={width - SCALE_X} y={y + 3.6} fontSize="10" fill={AXIS}>
                {m.text}
              </text>
            );
          }
          if (m.side !== null && !shown.includes(m.side)) return null;
          const key = m.side ?? "level";
          return (
            <g key={m.text}>
              <rect x={width - TAG_X} y={y - 10} width="42" height="20" rx="4" fill={SIDE_COLOUR[key]} />
              <text x={width - TAG_X + 21} y={y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill={TAG_INK[key]}>
                {m.text}
              </text>
            </g>
          );
        })}

        {TIME_AT.map((f) => (
          <text key={f} x={f * plotRight} y={height - 13 + 3.5} textAnchor="middle" fontSize="10" fill={AXIS}>
            {timeLabel(drawn.t0 + f * (drawn.tEdge - drawn.t0), drawn.span)}
          </text>
        ))}

        {read ? (
          <g pointerEvents="none">
            <line x1={readX} x2={readX} y1={PLOT_TOP - 2} y2={plotBottom} stroke={AXIS} strokeWidth="1" />
            {candles
              ? null
              : shown.map((side) => (
                  <circle
                    key={side}
                    cx={readX}
                    cy={drawn.ty(sideAt(side, read.yes))}
                    r="4.5"
                    fill={SIDE_COLOUR[side]}
                    stroke="var(--token-ground, #000000)"
                    strokeWidth="2"
                  />
                ))}
            <rect x={readLeft} y="0" width={readWidth} height="16" rx="5" fill="#1e211e" />
            <text x={readLeft + readWidth / 2} y="11.5" textAnchor="middle" fontSize="10" fontWeight="600" fill={INK}>
              {readText}
            </text>
          </g>
        ) : null}

        <rect
          x="0"
          y={PLOT_TOP - 8}
          width={width}
          height={plotBottom - PLOT_TOP + 16}
          fill="transparent"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            follow(e);
          }}
          onPointerMove={(e) => {
            if (finger !== null) follow(e);
          }}
          onPointerUp={() => setFinger(null)}
          onPointerCancel={() => setFinger(null)}
        />
      </svg>
    </div>
  );
}
