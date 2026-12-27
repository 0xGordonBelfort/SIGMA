"use client";

// A row of bars as lit cubes on a dark grid of them: the people who followed (Reach),
// and what each day brought in (Rewards).
//
// Founder, 2026-12-26: "a cubed grid with blue cubes and a slight blue glow", and of
// the one Reach had first: "We already signed off on a grid like this".

import { memo, useId, useMemo, type ReactNode, type SVGProps } from "react";
import { cn } from "@/lib/utils";
import type { CubeGrid } from "./cubes";
import s from "./cubeBars.module.css";

/** The top cube, the lowest one, and the light behind them. */
const TONES = {
  blue: { top: "#4de6fb", foot: "#1a7fbd", glow: "#2fb4f0" },
  violet: { top: "#a99dff", foot: "#5a48d6", glow: "#7c6bff" },
};

/** So many cubes of one colour. A bar is one run, or one on another. */
export interface CubeRun {
  lit: number;
  tone: keyof typeof TONES;
}

/** A rounded square, as a piece of a path. */
const square = (x: number, y: number, side: number) => {
  const c = Math.min(2, side * 0.2);
  const w = (side - 2 * c).toFixed(2);
  const k = c.toFixed(2);
  return `M${(x + c).toFixed(2)} ${y.toFixed(2)}h${w}a${k} ${k} 0 0 1 ${k} ${k}v${w}a${k} ${k} 0 0 1 -${k} ${k}h-${w}a${k} ${k} 0 0 1 -${k} -${k}v-${w}a${k} ${k} 0 0 1 ${k} -${k}z`;
};

/** A run's cubes, one path for each row of them: the top row is the brightest, and
 *  each one down is a shade deeper. */
const Cubes = memo(function Cubes({ grid, bar, from, lit, tone, sheen }: CubeRun & { grid: CubeGrid; bar: number; from: number; sheen: string }) {
  const { top, foot } = TONES[tone];
  return (
    <>
      {Array.from({ length: lit }, (_, up) => {
        const y = grid.height - grid.cube - (from + up) * grid.pitch;
        const d = Array.from({ length: grid.across }, (_, k) => square((grid.first(bar) + k) * grid.pitch, y, grid.cube)).join("");
        const down = lit < 2 ? 0 : (lit - 1 - up) / (lit - 1);
        return (
          <g key={up}>
            <path d={d} fill={`color-mix(in srgb, ${foot} ${Math.round(down * 100)}%, ${top})`} />
            <path d={d} fill={`url(#${sheen}${from + up})`} />
          </g>
        );
      })}
    </>
  );
});

export interface CubeBarsProps extends Omit<SVGProps<SVGSVGElement>, "ref"> {
  grid: CubeGrid;
  /** Each bar's runs, the lowest first. */
  bars: readonly (readonly CubeRun[])[];
  /** The bar that is read: the others step back. */
  at: number | null;
  /** What stands in the grid's own box with it. */
  children?: ReactNode;
}

export function CubeBars({ grid, bars, at, className, children, ...rest }: CubeBarsProps) {
  const sheen = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const dark = useMemo(
    () => Array.from({ length: grid.rows * grid.cols }, (_, i) => square((i % grid.cols) * grid.pitch, Math.floor(i / grid.cols) * grid.pitch, grid.cube)).join(""),
    [grid]
  );
  const box = `0 0 ${grid.width} ${grid.height.toFixed(2)}`;
  const faint = (i: number) => (at === null || at === i ? 1 : 0.3);
  const placed = bars.map((runs) => runs.map((run, k) => ({ ...run, from: runs.slice(0, k).reduce((sum, one) => sum + one.lit, 0) })).filter((run) => run.lit > 0));
  return (
    <div className={cn(s.grid, className)}>
      {/* The glow: the same columns behind the cubes, out of focus. */}
      <svg viewBox={box} className={s.glow} aria-hidden="true">
        {placed.map((runs, i) =>
          runs.map(({ lit, tone, from }) => {
            const tall = lit * grid.pitch;
            return (
              <rect
                key={`${i} ${from}`}
                x={grid.first(i) * grid.pitch}
                y={grid.height - from * grid.pitch - tall}
                width={grid.across * grid.pitch}
                height={tall}
                fill={TONES[tone].glow}
                opacity={faint(i)}
              />
            );
          })
        )}
      </svg>
      <svg viewBox={box} className={s.cubes} {...rest}>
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
        <g className={s.lit}>
          {placed.map((runs, i) => (
            <g key={i} opacity={faint(i)}>
              {runs.map((run) => (
                <Cubes key={run.from} grid={grid} bar={i} sheen={sheen} {...run} />
              ))}
            </g>
          ))}
        </g>
      </svg>
      {children}
    </div>
  );
}
