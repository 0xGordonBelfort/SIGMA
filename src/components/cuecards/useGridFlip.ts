"use client";

// useGridFlip — pump.fun-style conveyor-belt animation for cue-card
// grids (round 19). Generic FLIP: on ANY change to the key list (a new
// launch entering at slot 1, a filter re-rank, an item dropping off the
// end), cells that MOVED slide from their previous slot to the new one,
// and cells that are NEW slide+fade into place. Pure transforms via
// WAAPI (no layout thrash — one offsetLeft/offsetTop read per cell per
// commit, then compositor-driven animations with default fill:"none" so
// the resting DOM state is always the true final layout, even when the
// tab is hidden and animations are suspended).
//
// Positions are measured with offsetLeft/offsetTop (layout-relative,
// scroll-independent) so scrolling between insertions can never skew
// the deltas the way viewport rects would.
//
// Usage:
//   const register = useGridFlip(items.map((i) => i.key));
//   ... <div ref={register(item.key)}>…</div>

import { useCallback, useLayoutEffect, useRef } from "react";

const MOVE_MS = 450;
const ENTER_MS = 480;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

interface Pos {
  left: number;
  top: number;
}

export function useGridFlip(keys: string[]) {
  const els = useRef(new Map<string, HTMLElement>());
  const prevPos = useRef<Map<string, Pos> | null>(null);
  const lastSig = useRef<string | null>(null);
  const keySig = keys.join("|");

  // No deps — runs after EVERY commit so the recorded positions are
  // always fresh (a hover/star re-render between insertions must not
  // stale the baseline). Animations only fire when the KEY LIST
  // actually changed.
  useLayoutEffect(() => {
    const prev = prevPos.current;
    const changed = lastSig.current !== null && lastSig.current !== keySig;
    const next = new Map<string, Pos>();
    for (const [k, el] of els.current) {
      if (!el.isConnected) continue;
      next.set(k, { left: el.offsetLeft, top: el.offsetTop });
    }
    if (changed && prev) {
      for (const [k, el] of els.current) {
        const now = next.get(k);
        if (!now) continue;
        const was = prev.get(k);
        if (was) {
          const dx = was.left - now.left;
          const dy = was.top - now.top;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
            el.animate(
              [
                { transform: `translate(${dx}px, ${dy}px)` },
                { transform: "translate(0, 0)" },
              ],
              { duration: MOVE_MS, easing: EASE }
            );
          }
        } else {
          // Fresh key — the pump.fun "new pair slides in" entrance.
          el.animate(
            [
              { transform: "translateX(-34px) scale(0.94)", opacity: 0 },
              { transform: "none", opacity: 1 },
            ],
            { duration: ENTER_MS, easing: EASE }
          );
        }
      }
    }
    prevPos.current = next;
    lastSig.current = keySig;
  });

  return useCallback(
    (key: string) => (el: HTMLElement | null) => {
      if (el) els.current.set(key, el);
      else els.current.delete(key);
    },
    []
  );
}
