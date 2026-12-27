"use client";

// Reach: who the reader's profile and theses get to (the founder's reference
// "06-reach" of 2026-12-25). Theirs alone: it opens from their own profile, and
// the server answers it for nobody else.

import { useMemo, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { countCompact, pctAbs } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain } from "@/components/token/phone/TabParts";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useRead } from "@/components/token/phone/useRead";
import { CubeBars } from "@/components/ui/CubeBars";
import { cubeGrid, litCubes } from "@/components/ui/cubes";
import { cn } from "@/lib/utils";
import l from "./lists.module.css";
import r from "./reach.module.css";
import { barDates, change, scaleOf, REACH_RANGES, type Counted, type ReachFigures, type ReachRange } from "./reachMath";
import { answered } from "./useLists";

const LABEL: Record<ReachRange, string> = { "24h": "24h", "7d": "7d", "30d": "30d", all: "All" };

export function Change({ of, className }: { of: Counted; className?: string }) {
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

export function Tile({ name, value, under }: { name: string; value: number | string | null; under?: React.ReactNode }) {
  return (
    <div className={r.tile}>
      <span className={r.tileName}>{name}</span>
      <span className={r.tileValue}>{value === null ? "—" : typeof value === "string" ? value : countCompact(value)}</span>
      {under ? <span className={r.tileUnder}>{under}</span> : null}
    </div>
  );
}

const PLOT = { width: 321, height: 132 };

/** On a grid of cubes: a column for each hour, day or week. A finger on one reads it. */
export function StepBars({
  bars,
  stepMs,
  range,
  label,
  scaleText = countCompact,
  reads,
}: {
  bars: readonly number[];
  stepMs: number;
  range: ReachRange;
  label: string;
  /** A number beside the bars. */
  scaleText?: (n: number) => string;
  /** The one under the finger, in words. */
  reads: (n: number) => React.ReactNode;
}) {
  const [at, setAt] = useState<number | null>(null);
  const [now] = useState(() => Date.now());
  const scale = scaleOf(bars);
  const grid = useMemo(() => cubeGrid(bars.length, PLOT.width, PLOT.height), [bars.length]);
  const day = (t: number) =>
    range === "24h" ? new Date(t).toLocaleTimeString("en-US", { hour: "numeric" }) : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const read = (e: React.PointerEvent<SVGSVGElement>) => {
    const on = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(bars.length - 1, Math.floor(((e.clientX - on.left) / on.width) * bars.length))));
  };
  return (
    <div className={r.chart}>
      <div className={r.plot}>
        <CubeBars
          grid={grid}
          bars={bars.map((n) => [{ lit: litCubes(n, scale[0], grid.rows), tone: "blue" }])}
          at={at}
          className={r.grid}
          role="img"
          aria-label={label}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            read(e);
          }}
          onPointerMove={(e) => at !== null && read(e)}
          onPointerUp={() => setAt(null)}
          onPointerCancel={() => setAt(null)}
        >
          {/* In the grid's own box: its top number is level with the top cube. */}
          <span className={r.scale} aria-hidden="true">
            {scale.map((n) => (
              <span key={n}>{scaleText(n)}</span>
            ))}
          </span>
        </CubeBars>
      </div>
      <div className={r.dates} suppressHydrationWarning>
        {at === null ? (
          barDates(bars.length, stepMs, now).map((t, i) => <span key={i}>{day(t)}</span>)
        ) : (
          <span className={r.reading}>
            {day(now - (bars.length - 1 - at) * stepMs)} · {reads(bars[at])}
          </span>
        )}
      </div>
    </div>
  );
}

/** The windows, beside a heading. */
export function Ranges({ range, onRange }: { range: ReachRange; onRange: (range: ReachRange) => void }) {
  return (
    <div className={r.ranges} role="radiogroup" aria-label="Time">
      {REACH_RANGES.map((k) => (
        <button key={k} type="button" role="radio" aria-checked={k === range} className={cn(r.range, k === range && r.rangeOn)} onClick={() => onRange(k)}>
          {LABEL[k]}
        </button>
      ))}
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
          <Ranges range={range} onRange={onRange} />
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
            <StepBars
              key={range}
              bars={figures.bars}
              stepMs={figures.stepMs}
              range={range}
              label={`New followers: ${figures.followers.now ?? 0}`}
              reads={(n) => (
                <>
                  <b>{n}</b> new
                </>
              )}
            />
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
