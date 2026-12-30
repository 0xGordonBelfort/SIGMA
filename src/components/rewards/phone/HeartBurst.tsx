"use client";

// What comes off a heart on a phone. Founder, 2026-12-30: "the heart engagement
// button on the desk top evokes a diamond explosion animation. I'd like to see a
// subtle one on mobile every time someone hearts a post and then the diamond
// counter should go up on that post", and of its size: "Maybe just a couple
// diamonds ... Screen is smaller so the animation should be smaller".
//
// Two little diamonds pop off the heart and a third goes over to the post's own
// ◆, where a small "+1" rises as it lands. Where a heart has no ◆ beside it
// (under a holder's row), three pop off it and that is all.
//
// Drawn by DiamondRewards (`small`), over the whole window; the movement is all
// in heartBurst.module.css.

import type { CSSProperties } from "react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import s from "./heartBurst.module.css";

interface Pt {
  x: number;
  y: number;
}

export interface HeartBurstAt {
  id: string;
  /** The middle of the heart. */
  from: Pt;
  /** The middle of the post's ◆. */
  to: Pt | null;
}

/** When the diamond lands on the ◆, and when the last of it is gone. */
export const LANDS_MS = 620;
export const GONE_MS = 1_700;

/** Across, up, and how far it turns. */
const TWO = [
  [-17, -19, -20],
  [11, -27, 14],
] as const;
const THREE = [
  [-19, -16, -20],
  [-1, -28, 4],
  [18, -18, 20],
] as const;

const at = (p: Pt, more: Record<`--${string}`, string> = {}): CSSProperties => ({ left: p.x, top: p.y, ...more }) as CSSProperties;

export function HeartBurst({ burst: { from, to } }: { burst: HeartBurstAt }) {
  return (
    <>
      {(to ? TWO : THREE).map(([x, y, turn]) => (
        <span key={x} className={s.pop} style={at(from, { "--x": `${x}px`, "--y": `${y}px`, "--turn": `${turn}deg` })}>
          <DiamondGlyph size={12} glow={false} />
        </span>
      ))}
      {to ? (
        <>
          <span className={s.over} style={at(from, { "--x": `${to.x - from.x}px`, "--y": `${to.y - from.y}px`, "--lands": `${LANDS_MS}ms` })}>
            <span className={s.arc}>
              <DiamondGlyph size={12} glow={false} />
            </span>
          </span>
          <span className={s.one} style={at(to, { "--lands": `${LANDS_MS}ms` })}>
            +1
          </span>
        </>
      ) : null}
    </>
  );
}
