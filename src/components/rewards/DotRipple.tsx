"use client";

// The dot ripple from the canvas (gen.py's ripple.py), drawn on a <canvas>:
// a 10px grid of 1.5px dots that swell and ring around a centre and fade out
// toward the edges. White behind the signup award's mark; the green gradient
// behind the tour finish card's mark, the same dots as the landing page
// (founder, 2026-12-20: "green gradient dots").
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface RippleSpec {
  w: number;
  h: number;
  cx: number;
  cy: number;
  R: number;
  lam: number;
  squash: number;
  edge: number;
  fadeTop: readonly [number, number];
  fadeBottom: readonly [number, number];
}

export type RippleTint = "white" | "green";

const DOT_SPACING = 10;
const DOT_R = 1.5;
const RING_AMT = 0.28;
const GAIN = 0.16;
const BASE = 0.03;
const MIN_OPACITY = 0.04;

/** The landing page's green (public/signin/ripple-*.svg): mint at the centre,
 *  the Buy green, then a deeper green toward the edges, at 3× the white
 *  ripple's strength, because green reads darker than white. */
const GREEN_STOPS: ReadonlyArray<readonly [number, string]> = [
  [0, "#86efac"],
  [0.55, "#4ade80"],
  [1, "#16a34a"],
];
const GREEN_GAIN = 3;
const GREEN_MAX = 0.85;
/** The gradient's radius against the ripple's (300 for R 190 on the landing). */
const GREEN_REACH = 1.58;

const smoothstep = (e0: number, e1: number, x: number) => {
  if (e1 === e0) return x >= e1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** How strongly the rings show while they travel (the still ripple's rings
 *  are fainter: RING_AMT), and how long one ring takes to reach the next
 *  ring's place. Slow on purpose: a swell, not a pulse. */
const MOVING_RING_AMT = 0.62;
export const RING_PERIOD_MS = 2600;

/** `phase` moves the rings outward (radians; one full turn is one ring's
 *  spacing). Left out, the ripple is the still one the boards draw. `swell`
 *  makes the dots larger and brighter (1: as they are; Max's drawer, with a voice). */
export function drawRipple(canvas: HTMLCanvasElement, s: RippleSpec, tint: RippleTint, phase?: number, swell = 1) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const cw = Math.round(s.w * dpr);
  const ch = Math.round(s.h * dpr);
  // Sizing a canvas clears it and is slow: only when the size changes.
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const ringAmt = phase === undefined ? RING_AMT : MOVING_RING_AMT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, s.w, s.h);
  if (tint === "green") {
    const g = ctx.createRadialGradient(s.cx, s.cy, 0, s.cx, s.cy, s.R * GREEN_REACH);
    for (const [at, color] of GREEN_STOPS) g.addColorStop(at, color);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = "#ffffff";
  }
  const nx = Math.floor(s.w / DOT_SPACING) + 1;
  const ny = Math.floor(s.h / DOT_SPACING) + 1;
  const x0 = (s.w - (nx - 1) * DOT_SPACING) / 2;
  const y0 = DOT_SPACING / 2;
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * DOT_SPACING;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * DOT_SPACING;
      const d = Math.hypot(x - s.cx, (y - s.cy) * s.squash);
      const fall = Math.exp(-((d / s.R) ** 2));
      const ring = 0.5 + 0.5 * Math.cos((2 * Math.PI * d) / s.lam - (phase ?? 0));
      const v =
        smoothstep(0, s.edge, x) *
        smoothstep(0, s.edge, s.w - x) *
        smoothstep(s.fadeTop[0], s.fadeTop[1], y) *
        (1 - smoothstep(s.fadeBottom[0], s.fadeBottom[1], y));
      const b = fall * (1 - ringAmt + ringAmt * ring * ring) * v;
      const opacity = BASE * v + GAIN * b * swell;
      if (opacity < MIN_OPACITY) continue;
      ctx.globalAlpha =
        tint === "green" ? Math.min(opacity * GREEN_GAIN, GREEN_MAX) : Math.min(opacity, 0.9);
      ctx.beginPath();
      ctx.arc(x, y, DOT_R * (1 + (swell - 1) * 0.35 * fall), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function DotRipple({
  spec,
  tint = "white",
  className,
  animate = false,
}: {
  spec: RippleSpec;
  tint?: RippleTint;
  className?: string;
  /** The rings travel outward from the centre (the phone's after-trade
   *  screen; founder, 2026-12-23: "the grid ... behind the sigma symbol could
   *  have some type of ripple effect"). Off, and under reduced motion, it is
   *  the still ripple every other surface draws. */
  animate?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const still =
      !animate ||
      (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (still) {
      drawRipple(canvas, spec, tint);
      setDrawn(true);
      return;
    }
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      // About thirty frames a second is plenty for a slow swell.
      if (now - last < 32) return;
      last = now;
      drawRipple(canvas, spec, tint, ((now - t0) / RING_PERIOD_MS) * 2 * Math.PI);
    };
    drawRipple(canvas, spec, tint, 0);
    setDrawn(true);
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [spec, tint, animate]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn("block", className, drawn ? "opacity-100" : "opacity-0")}
      style={{ width: spec.w, height: spec.h, filter: "blur(0.3px)" }}
    />
  );
}
