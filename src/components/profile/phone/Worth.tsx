"use client";

// What the account is worth: the figure, how it moved, and its line, on the
// founder's reference of 2026-12-25. A finger held on the line reads it: the
// figure is then what the account was worth at that moment.
//
// On the reader's own page all of it is there from the first moment (founder,
// 2026-12-26: "even if the chart doesn't have a ton of volume it should be there"),
// with the line's room kept while it is read. Of somebody else, without `lines`, it is
// the figure alone.

import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { ChartGrid } from "@/components/token/phone/ChartGrid";
import { smoothLine } from "@/components/token/phone/tabMath";
import { cn } from "@/lib/utils";
import s from "./profile.module.css";
import { placeLine, pointAt, pointWhen, signedUsd, splitUsd, WORTH_RANGES, type WorthLines, type WorthRange } from "./worthMath";

const HEIGHT = 124;
/** The line's highest and lowest points, and how far short of the right edge
 *  it ends: its last dot has a halo. */
const TOP = 16;
const FOOT = 109;
const END = 30;
const UP = "#4ade80";
const DOWN = "#fb7185";

export function Worth({
  usd,
  lines,
  theirs = false,
  own = false,
  label = "Balance",
}: {
  usd: number | null;
  /** Null: not read yet. */
  lines: WorthLines | null;
  /** Somebody else's: three windows, and the figure without the window's name. */
  theirs?: boolean;
  /** The reader's own, with the Demo switch off. */
  own?: boolean;
  label?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const box = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(390);
  const [tall, setTall] = useState(200);
  const [range, setRange] = useState<WorthRange>("24h");
  const [finger, setFinger] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => {
      setWidth(node.clientWidth || 390);
      setTall(node.clientHeight || 200);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const line = lines?.[range] ?? null;
  // Of a line that is not all known nothing is said, and nothing is read off it.
  const known = line !== null && !line.unsure;
  const end = width - END;
  const placed = useMemo(() => (line ? placeLine(line.points, end, TOP, FOOT) : []), [line, end]);
  const path = useMemo(() => smoothLine(placed), [placed]);
  const at = known ? finger : null;
  const shown = at !== null && line ? line.points[at] : usd;
  const move = known ? (at !== null ? line.points[at] : line.points[line.points.length - 1]) - line.points[0] : null;
  const figure = shown === null ? null : splitUsd(shown);
  const letters = figure ? figure.whole.length + figure.cents.length : 1;
  // On the reader's own, less than a cent is no loss: it reads "$0.00".
  const colour = (move ?? 0) >= 0 || (own && (move ?? 0) > -0.005) ? UP : DOWN;
  const dot = placed[at ?? placed.length - 1];

  const read = (e: PointerEvent<SVGSVGElement>) => {
    const left = e.currentTarget.getBoundingClientRect().left;
    setFinger(pointAt(e.clientX - left, end, line?.points.length ?? 0));
  };
  const stop = () => setFinger(null);

  return (
    <section ref={box} className={s.worth} aria-label={label}>
      {line || own ? (
        <svg className={s.dots} width={width} height={tall} aria-hidden="true">
          <ChartGrid id={uid} width={width} height={tall} />
        </svg>
      ) : null}
      <div className={s.worthTop}>
        <div className={s.worthWords}>
          <p className={s.figure} style={{ "--fit": Math.min(1, 12 / letters) } as CSSProperties}>
            {figure ? (
              <>
                {figure.whole}
                <span className={s.cents}>{figure.cents}</span>
              </>
            ) : (
              <span className={s.cents} role="status" aria-label="Loading">
                —
              </span>
            )}
          </p>
          {move !== null && line ? (
            <p className={s.move}>
              <span style={{ color: colour }}>{signedUsd(move)}</span>{" "}
              {at !== null ? pointWhen(line, at, Date.now()) : theirs ? null : WORTH_RANGES.find((r) => r.key === range)?.said}
            </p>
          ) : own ? (
            <p className={s.move} aria-hidden="true">
              &nbsp;
            </p>
          ) : null}
        </div>
        {lines || own ? (
          <div className={s.ranges} role="radiogroup" aria-label="Time">
            {WORTH_RANGES.filter((r) => !theirs || r.key !== "all").map((r) => (
              <button key={r.key} type="button" role="radio" aria-checked={r.key === range} className={cn(s.range, r.key === range && s.rangeOn)} onClick={() => setRange(r.key)}>
                {r.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {line && dot ? (
        <svg
          className={s.line}
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={move === null ? label : `${label} over ${WORTH_RANGES.find((r) => r.key === range)?.said}: ${signedUsd(move)}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            read(e);
          }}
          onPointerMove={(e) => {
            if (finger !== null) read(e);
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
        >
          <defs>
            <linearGradient id={`fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={colour} stopOpacity="0.2" />
              <stop offset="1" stopColor={colour} stopOpacity="0" />
            </linearGradient>
            {/* It goes out towards the last point, where it would end in a
                straight edge. */}
            <linearGradient id={`ends-${uid}`}>
              <stop offset="0.72" stopColor="#fff" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <mask id={`mask-${uid}`} maskUnits="userSpaceOnUse" x="0" y="0" width={end} height={HEIGHT}>
              <rect width={end} height={HEIGHT} fill={`url(#ends-${uid})`} />
            </mask>
          </defs>
          <path d={`${path}L${end} ${HEIGHT}L0 ${HEIGHT}Z`} fill={`url(#fill-${uid})`} mask={`url(#mask-${uid})`} />
          <path d={path} fill="none" stroke={colour} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" opacity={at === null ? 1 : 0.45} />
          {at !== null ? <line x1={dot.x} x2={dot.x} y1="0" y2={HEIGHT} stroke="#6b6c76" strokeWidth="1" /> : null}
          <circle cx={dot.x} cy={dot.y} r="15" fill={colour} opacity="0.26" />
          <circle cx={dot.x} cy={dot.y} r="6" fill={colour} />
        </svg>
      ) : own ? (
        <svg className={s.line} width={width} height={HEIGHT} aria-hidden="true" />
      ) : null}
    </section>
  );
}
