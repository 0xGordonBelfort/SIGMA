// Wheel-of-Fortune config + landing math for the Diamond Marketplace's Wheel tab.
//
// Spend Green Diamonds to spin for a chance at a rare collectible (Gold / Silver /
// Bronze), double your stake back, or nothing. The visual wheel is built from
// variable-angle wedges whose per-outcome TOTAL arc equals that outcome's exact
// probability × 360° (interleaved so no outcome clumps). A uniform-random landing
// angle therefore yields EXACTLY the published odds — the wheel *is* the RNG, no
// decoupling between what you see and what you get.
import type { DiamondTier } from "./tiers";

export type WheelOutcome = DiamondTier | "green2x" | "nothing";

export interface WheelPrize {
  key: WheelOutcome;
  label: string;
  /** Exact win probability, 0..1. */
  prob: number;
  /** Accent "r,g,b". */
  rgb: string;
}

/** Green Diamonds spent per spin. */
export const SPIN_COST = 100;
/** Green Diamonds paid out by the "2× Green" wedge (2× the stake). */
export const GREEN_REWARD = SPIN_COST * 2;

export const WHEEL_PRIZES: WheelPrize[] = [
  { key: "gold", label: "Gold Diamond", prob: 0.025, rgb: "251,191,36" },
  { key: "silver", label: "Silver Diamond", prob: 0.08, rgb: "226,232,240" },
  { key: "bronze", label: "Bronze Diamond", prob: 0.2, rgb: "251,146,60" },
  { key: "green2x", label: "2× Green Diamonds", prob: 0.1, rgb: "74,222,128" },
  { key: "nothing", label: "No win", prob: 0.595, rgb: "100,116,139" },
];

export interface Wedge {
  outcome: WheelOutcome;
  /** Clockwise-from-top start angle, degrees. */
  start: number;
  deg: number;
}

// Per-outcome arc totals (deg): gold 9 (2.5%), silver 28.8 (8%), bronze 72 (20%),
// green2x 36 (10%), nothing 214.2 (59.5%). Interleaved; sums to exactly 360.
const RAW: Array<[WheelOutcome, number]> = [
  ["nothing", 26.775],
  ["bronze", 18],
  ["nothing", 26.775],
  ["silver", 14.4],
  ["nothing", 26.775],
  ["green2x", 18],
  ["gold", 9],
  ["nothing", 26.775],
  ["bronze", 18],
  ["nothing", 26.775],
  ["silver", 14.4],
  ["nothing", 26.775],
  ["bronze", 18],
  ["green2x", 18],
  ["nothing", 26.775],
  ["bronze", 18],
  ["nothing", 26.775],
];

export const WEDGES: Wedge[] = (() => {
  let acc = 0;
  return RAW.map(([outcome, deg]) => {
    const w: Wedge = { outcome, start: acc, deg };
    acc += deg;
    return w;
  });
})();

/** Wedge containing clockwise-from-top angle p (any real; wrapped to [0,360)).
 *  Internal helper for spinResult. */
function wedgeAt(p: number): Wedge {
  const a = ((p % 360) + 360) % 360;
  for (const w of WEDGES) {
    if (a >= w.start && a < w.start + w.deg) return w;
  }
  return WEDGES[WEDGES.length - 1];
}

/** A uniform landing angle → exact-odds outcome, inset from wedge edges so the
 *  pointer never settles ambiguously on a divider. */
export function spinResult(): { outcome: WheelOutcome; angle: number } {
  const p = Math.random() * 360;
  const w = wedgeAt(p);
  const margin = Math.min(2, w.deg * 0.15);
  const angle = Math.min(Math.max(p, w.start + margin), w.start + w.deg - margin);
  return { outcome: w.outcome, angle };
}

/** Final wheel rotation (deg) that lands `angle` under the fixed top pointer,
 *  always spinning forward from `current` with `turns` extra full revolutions.
 *  Derivation: the pointer (stage angle 0) reads local angle (-R) mod 360, so we
 *  need R ≡ -angle (mod 360). */
export function landingRotation(current: number, angle: number, turns = 6): number {
  const targetMod = (((360 - angle) % 360) + 360) % 360;
  const base = Math.ceil(current / 360) * 360;
  return base + turns * 360 + targetMod;
}
