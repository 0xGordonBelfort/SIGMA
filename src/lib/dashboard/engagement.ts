// The hearts, replies, reposts and calls a launch shows under the Demo switch.
// No launch keeps a count of its own yet, so with the switch off there is
// nothing to show and each caller says so. The holders beside them are real.

import type { CreatorLaunchVM } from "./types";

/** Deterministic per-mint pseudo-count so demo figures are stable. */
function seeded(mint: string, salt: number, max: number): number {
  let h = salt;
  for (let i = 0; i < mint.length; i++) h = (h * 31 + mint.charCodeAt(i)) >>> 0;
  return h % max;
}

export interface SampleEngagement {
  hearts: number;
  replies: number;
  reposts: number;
  calls: number;
}

export function sampleEngagement(l: Pick<CreatorLaunchVM, "mint" | "holderCount">): SampleEngagement {
  return {
    hearts: seeded(l.mint, 7, 4200) + Math.round(l.holderCount * 1.4),
    replies: seeded(l.mint, 13, 900) + Math.round(l.holderCount * 0.3),
    reposts: seeded(l.mint, 29, 600) + Math.round(l.holderCount * 0.2),
    calls: seeded(l.mint, 41, 160),
  };
}
