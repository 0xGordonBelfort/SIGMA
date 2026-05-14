"use client";

// MaxAwakeningPrewarm — invisible off-screen MaxOrb that runs the
// awakening sequence in the background so the V8 JIT + GPU filter
// pipeline are warm by the time the user opens the MaxCoPilotDrawer
// (or the legacy MaxAIModal). Eliminates the ~2-second stutter that
// otherwise lands when the visible awakening orb first hits its
// peak draw load — by then this prewarm orb has already paid all
// the first-time costs (JIT tier-up of revsPerSec / planeVariation /
// erraticness, GPU filter-buffer allocation for the 35px drop-shadow
// blur radius at this canvas size, sprite + trail buffer setup).
//
// What it does:
//
//   1. Mounts a same-size (220px) <MaxOrb awakening glow /> when
//      the live-room shell mounts. Same size matters — the GPU
//      filter buffer is per-instance and per-dimension, so warming
//      a 72px orb (e.g., the cohost tile) doesn't preallocate the
//      buffer the 220px drawer orb needs.
//
//   2. Positions the orb inside a clipped 1×1 container at the
//      very corner of the viewport. The browser still renders the
//      canvas + filter (so the GPU pipeline gets exercised), but
//      the visual footprint is one transparent pixel. `aria-hidden`
//      + `pointer-events-none` keep it out of accessibility trees.
//
//   3. Unmounts after PREWARM_DURATION_MS (currently 12 s) so we
//      don't pay rAF cost forever. 12 s is comfortably past the
//      orb's internal T_ACCEL_END (3 s) plus enough headroom for
//      V8 to finish tier-up'ping every hot loop body it sees.
//
// Why mount this at the shell level (not in MaxCoHostTile or the
// drawer itself):
//
//   • In the drawer: the prewarm would only fire when the drawer
//     opens — too late, the visible orb mounts at the same instant
//     and pays the costs concurrently.
//   • In MaxCoHostTile: that tile only renders when coPilotEnabled.
//     Putting prewarm at the shell layer keeps the JIT warm for
//     every live-room entry, regardless of whether Max is the
//     room's cohost — handy if Max gets a "summon Max" button
//     later that opens the drawer without a cohost tile.
//
// Cost: one extra 220px canvas + rAF loop for 12 seconds at room
// entry. ~1-2% CPU on a modern device, negligible network. Net
// win: smooth awakening every time, no first-paint hiccup.

import { useEffect, useState } from "react";
import { MaxOrb } from "@/components/max/MaxOrb";

/** How long the prewarm orb stays mounted. Past this we tear it
 *  down — the JIT cache + GPU pipeline state persist across the
 *  unmount, so subsequent visible awakenings still benefit. */
const PREWARM_DURATION_MS = 12_000;

/** Size of the prewarm orb. MUST match the visible awakening orb
 *  in MaxCoPilotDrawer (currently 220) so the GPU filter buffer
 *  is pre-allocated at the right dimensions. */
const PREWARM_SIZE = 220;

export function MaxAwakeningPrewarm() {
  const [mounted, setMounted] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => setMounted(false), PREWARM_DURATION_MS);
    return () => clearTimeout(t);
  }, []);

  if (!mounted) return null;

  return (
    <div
      aria-hidden
      // Inline style — Tailwind utility classes for this exact
      // pattern (visibility-hidden render but still composited)
      // are fiddly across browsers. Spelling it out keeps the
      // intent obvious + the rule un-overridable.
      style={{
        position: "fixed",
        // Park at the bottom-right corner, clipped to 1×1.
        right: 0,
        bottom: 0,
        width: 1,
        height: 1,
        // The orb's natural footprint (220px + ~55% halo bleed)
        // would push the page's scrollable area; `overflow: hidden`
        // on the outer container prevents that.
        overflow: "hidden",
        // Behind everything visible. The visible chrome paints
        // over it; the canvas + filter still run.
        zIndex: -1,
        opacity: 0,
        pointerEvents: "none",
      }}
    >
      <MaxOrb
        size={PREWARM_SIZE}
        awakening
        glow
        // Steady-state animation classes don't matter here — once
        // awakening completes the orb stays in chaos forever, and
        // we unmount before the user could notice anyway.
      />
    </div>
  );
}
