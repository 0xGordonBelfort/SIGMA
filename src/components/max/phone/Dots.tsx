"use client";

// The dots behind his orb: the grid that stands behind the Sigma mark after a trade and behind the
// diamonds of the Vault (rewards/DotRipple). Founder, 2027-01-01: "the orb doesn't have a boarder
// and it has the grid dots that we use in other spots behind it."
//
// Whose turn it is shows in them, in the place of a ring: they swell with the voice while somebody
// talks, his or theirs, and their waves go out faster while he thinks.

import { useEffect, useRef } from "react";
import { RING_PERIOD_MS, drawRipple, type RippleSpec } from "@/components/rewards/DotRipple";
import type { Mood } from "./Head";
import m from "./max.module.css";

/** Measured on 390 x 844. Its centre is the orb's own. */
const DOTS: RippleSpec = { w: 390, h: 250, cx: 195, cy: 86, R: 132, lam: 78, squash: 1.12, edge: 46, fadeTop: [0, 40], fadeBottom: [150, 250] };
/** About thirty frames a second is plenty for a swell. */
const FRAME_MS = 32;

/** How fast the waves go out, and how high they stand. `loud`: how loud it is, from 0 to 1. */
function at(mood: Mood, talking: boolean, loud: number, now: number): { pace: number; swell: number } {
  if (mood === "listening") return { pace: 1.3 + loud * 1.2, swell: 1.15 + loud * 1.9 };
  if (talking) return { pace: 1.5, swell: 1.35 + 0.35 * Math.sin(now / 210) * Math.sin(now / 530) };
  if (mood === "thinking") return { pace: 3, swell: 1.35 };
  return { pace: 1, swell: 1 };
}

export function Dots({ mood, talking }: { mood: Mood; talking: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const is = useRef({ mood, talking });
  useEffect(() => {
    is.current = { mood, talking };
  }, [mood, talking]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      drawRipple(el, DOTS, "green");
      return;
    }
    // The drawer's own measure of how loud it is (useTalk).
    const sheet = el.closest<HTMLElement>("[role=dialog]");
    let phase = 0;
    let swell = 1;
    let pace = 1;
    let last = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const passed = now - last;
      if (passed < FRAME_MS) return;
      last = now;
      const want = at(is.current.mood, is.current.talking, Number(sheet?.style.getPropertyValue("--level") || 0), now);
      // It gets there by itself, and never jumps.
      pace += (want.pace - pace) * 0.12;
      swell += (want.swell - swell) * 0.28;
      phase += (Math.min(passed, 100) / RING_PERIOD_MS) * 2 * Math.PI * pace;
      drawRipple(el, DOTS, "green", phase, swell);
    };
    drawRipple(el, DOTS, "green", phase, swell);
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className={m.dots} aria-hidden="true">
      <canvas ref={canvas} style={{ width: DOTS.w, height: DOTS.h }} />
    </div>
  );
}
