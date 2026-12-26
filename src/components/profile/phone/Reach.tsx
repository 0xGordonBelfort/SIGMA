"use client";

// Reach: who the reader's profile and theses get to (the founder's reference
// "06-reach" of 2026-12-25). Theirs alone: it opens from their own profile, and
// the server answers it for nobody else.

import { memo, useId, useMemo, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { countCompact, pctAbs } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain } from "@/components/token/phone/TabParts";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useRead } from "@/components/token/phone/useRead";
import { cn } from "@/lib/utils";
import l from "./lists.module.css";
import r from "./reach.module.css";
import { barDates, change, cubeGrid, litCubes, scaleOf, REACH_RANGES, type Counted, type CubeGrid, type ReachFigures, type ReachRange } from "./reachMath";
import { answered } from "./useLists";

const LABEL: Record<ReachRange, string> = { "24h": "24h", "7d": "7d", "30d": "30d", all: "All" };

function Change({ of, className }: { of: Counted; className?: string }) {
  const pct = change(of);
  if (pct === null) return null;
  if (Math.abs(pct) < 0.005) return <span className={cn(className, r.same)}>0.00%</span>;
  return (
    <span className={cn(className, pct >= 0 ? l.up : l.down)}>
      <span className={cn(l.tri, pct >= 0 ? l.triUp : l.triDown)} role="img" aria-label={pct >= 0 ? "Up" : "Down"} />
      {pctAbs(pct)}
    </span>
  );
}

function Tile({ name, value, under }: { name: string; value: number | null; under?: React.ReactNode }) {
  return (
    <div className={r.tile}>
      <span className={r.tileName}>{name}</span>
      <span className={r.tileValue}>{value === null ? "—" : countCompact(value)}</span>
      {under ? <span className={r.tileUnder}>{under}</span> : null}
    </div>
  );
}

/** A rounded square, as a piece of a path. */
const square = (x: number, y: number, side: number) => {
  const c = Math.min(2, side * 0.2);
  const w = (side - 2 * c).toFixed(2);
  const k = c.toFixed(2);
  return `M${(x + c).toFixed(2)} ${y.toFixed(2)}h${w}a${k} ${k} 0 0 1 ${k} ${k}v${w}a${k} ${k} 0 0 1 -${k} ${k}h-${w}a${k} ${k} 0 0 1 -${k} -${k}v-${w}a${k} ${k} 0 0 1 ${k} -${k}z`;
};

/** A bar's cubes, one path for each row of them: the top row is the brightest,
 *  and each one down is a shade deeper. */
const Cubes = memo(function Cubes({ grid, bar, lit, sheen }: { grid: CubeGrid; bar: number; lit: number; sheen: string }) {
  return (
    <>
      {Array.from({ length: lit }, (_, up) => {
        const y = grid.height - grid.cube - up * grid.pitch;
        const d = Array.from({ length: grid.across }, (_, k) => square((grid.first(bar) + k) * grid.pitch, y, grid.cube)).join("");
        const down = lit < 2 ? 0 : (lit - 1 - up) / (lit - 1);
        return (
          <g key={up}>
            <path d={d} fill={`color-mix(in srgb, #1a7fbd ${Math.round(down * 100)}%, #4de6fb)`} />
            <path d={d} fill={`url(#${sheen}${up})`} />
          </g>
        );
      })}
    </>
  );
});

const PLOT = { width: 321, height: 132 };

/** New followers on a grid of cubes (the founder, 2026-12-26: "a cubed grid with
 *  blue cubes and a slight blue glow"): a column for each hour, day or week. A
 *  finger on one reads it. */
function Bars({ figures, range }: { figures: ReachFigures; range: ReachRange }) {
  const sheen = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [at, setAt] = useState<number | null>(null);
  const [now] = useState(() => Date.now());
  const { bars, stepMs } = figures;
  const scale = scaleOf(bars);
  const top = scale[0];
  const grid = useMemo(() => cubeGrid(bars.length, PLOT.width, PLOT.height), [bars.length]);
  const dark = useMemo(
    () => Array.from({ length: grid.rows * grid.cols }, (_, i) => square((i % grid.cols) * grid.pitch, Math.floor(i / grid.cols) * grid.pitch, grid.cube)).join(""),
    [grid]
  );
  const box = `0 0 ${PLOT.width} ${grid.height.toFixed(2)}`;
  const day = (t: number) =>
    range === "24h" ? new Date(t).toLocaleTimeString("en-US", { hour: "numeric" }) : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const read = (e: React.PointerEvent<SVGSVGElement>) => {
    const on = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(bars.length - 1, Math.floor(((e.clientX - on.left) / on.width) * bars.length))));
  };
  const faint = (i: number) => (at === null || at === i ? 1 : 0.3);
  return (
    <div className={r.chart}>
      <div className={r.plot}>
        <div className={r.grid}>
          {/* The glow: the same columns behind the cubes, out of focus. */}
          <svg viewBox={box} className={r.glow} aria-hidden="true">
            {bars.map((n, i) => {
              const tall = litCubes(n, top, grid.rows) * grid.pitch;
              return tall === 0 ? null : (
                <rect key={i} x={grid.first(i) * grid.pitch} y={grid.height - tall} width={grid.across * grid.pitch} height={tall} fill="#2fb4f0" opacity={faint(i)} />
              );
            })}
          </svg>
          <svg
            viewBox={box}
            className={r.cubes}
            role="img"
            aria-label={`New followers: ${figures.followers.now ?? 0}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              read(e);
            }}
            onPointerMove={(e) => at !== null && read(e)}
            onPointerUp={() => setAt(null)}
            onPointerCancel={() => setAt(null)}
          >
            <defs>
              {/* Light along each cube's top edge, shade along its foot. */}
              {Array.from({ length: grid.rows }, (_, up) => {
                const y = grid.height - grid.cube - up * grid.pitch;
                return (
                  <linearGradient key={up} id={`${sheen}${up}`} gradientUnits="userSpaceOnUse" x1="0" y1={y} x2="0" y2={y + grid.cube}>
                    <stop offset="0" stopColor="#fff" stopOpacity="0.42" />
                    <stop offset="0.3" stopColor="#fff" stopOpacity="0.06" />
                    <stop offset="0.7" stopColor="#001826" stopOpacity="0" />
                    <stop offset="1" stopColor="#001826" stopOpacity="0.34" />
                  </linearGradient>
                );
              })}
            </defs>
            <path d={dark} fill="#11181c" />
            <g className={r.lit}>
              {bars.map((n, i) => (
                <g key={i} opacity={faint(i)}>
                  <Cubes grid={grid} bar={i} lit={litCubes(n, top, grid.rows)} sheen={sheen} />
                </g>
              ))}
            </g>
          </svg>
          {/* In the grid's own box: its top number is level with the top cube. */}
          <span className={r.scale} aria-hidden="true">
            {scale.map((n) => (
              <span key={n}>{countCompact(n)}</span>
            ))}
          </span>
        </div>
      </div>
      <div className={r.dates} suppressHydrationWarning>
        {at === null ? (
          barDates(bars.length, stepMs, now).map((t, i) => <span key={i}>{day(t)}</span>)
        ) : (
          <span className={r.reading}>
            {day(now - (bars.length - 1 - at) * stepMs)} · <b>{bars[at]}</b> new
          </span>
        )}
      </div>
    </div>
  );
}

const FIRST: ReachRange = "30d";

export function Reach({ onClose }: { onClose: () => void }) {
  const [range, setRange] = useState(FIRST);
  const read = answered(useRead<ReachFigures>(`/api/me/reach?range=${range}`));
  return <Page figures={read.data} range={range} onRange={setRange} failed={read.failed} onAgain={read.again} onClose={onClose} />;
}

export function SampleReach({ figuresOf, onClose }: { figuresOf: (range: ReachRange) => ReachFigures; onClose: () => void }) {
  const [range, setRange] = useState(FIRST);
  return <Page figures={figuresOf(range)} range={range} onRange={setRange} onClose={onClose} />;
}

interface PageProps {
  /** Null while they are read. */
  figures: ReachFigures | null;
  range: ReachRange;
  onRange: (range: ReachRange) => void;
  failed?: boolean;
  onAgain?: () => void;
  onClose: () => void;
}

function Page({ figures, range, onRange, failed, onAgain, onClose }: PageProps) {
  return (
    <div className={r.root} role="dialog" aria-modal="true" aria-label="Reach">
      <div className={r.scroll}>
        <button type="button" className={r.back} aria-label="Back" onClick={onClose}>
          <ChevronLeft size={21} strokeWidth={2.4} />
        </button>
        <div className={r.head}>
          <h1 className={r.title}>Reach</h1>
          <div className={r.ranges} role="radiogroup" aria-label="Time">
            {REACH_RANGES.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={k === range} className={cn(r.range, k === range && r.rangeOn)} onClick={() => onRange(k)}>
                {LABEL[k]}
              </button>
            ))}
          </div>
        </div>
        {figures === null ? (
          failed && onAgain ? (
            <ReadAgain onAgain={onAgain} />
          ) : (
            <div role="status" aria-label="Loading" className={r.wait} />
          )
        ) : (
          <>
            <p className={r.label}>New followers</p>
            <p className={r.total}>{figures.followers.now === null ? "—" : countCompact(figures.followers.now)}</p>
            <p className={r.since}>
              {change(figures.followers) !== null ? (
                <>
                  <Change of={figures.followers} /> vs. previous period
                </>
              ) : range === "all" ? (
                "Since you joined"
              ) : (
                "None in the previous period"
              )}
            </p>
            <Bars key={range} figures={figures} range={range} />
            <div className={r.tiles}>
              <Tile name="Profile visits" value={figures.visits.now} under={<Change of={figures.visits} />} />
              <Tile name="Thesis posted" value={figures.posted.now} under={<Change of={figures.posted} />} />
              <Tile name="Thesis likes" value={figures.likes} under={<span className={r.always}>All-time</span>} />
              <Tile name="Thesis views" value={figures.views.now} under={<Change of={figures.views} />} />
            </div>
          </>
        )}
      </div>
      <ScrollLock />
    </div>
  );
}
