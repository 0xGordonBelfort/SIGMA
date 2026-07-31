// ParachuteGlyph — the airdrop parachute, as an inline SVG.
//
// WHY IT IS NOT A LUCIDE IMPORT: lucide-react 0.451.0 (this repo's pin)
// ships NO parachute icon — verified again against
// dist/lucide-react.d.ts (zero matches for "parachute").
// `import { Parachute } from "lucide-react"` is a TYPE ERROR and an
// undefined component at runtime, so every surface that wants one draws
// it. It is authored in lucide's own conventions (24×24 viewBox,
// currentColor stroke, strokeWidth 2, round caps and joins) so it sits in
// a tile next to the real lucide Camera without looking like a different
// family.
//
// WHY IT LIVES HERE: the Diamond Leaderboard header is rendered by THREE
// files — the page, its loading.tsx fallback and the dock/modal panel —
// and they must all draw the same mark. One definition, three callers.
//
// ── THE DRAWING (redrawn 2026-07-31) ─────────────────────────────────
// The previous version was a dome, a centre line, two ribs and a wide
// chevron. At 15px — the only size it is ever used at — the chevron read
// as a downward ARROW, not as shrouds carrying a load, so the mark said
// "download" rather than "airdrop". This one is built from the
// parachute-box grammar instead:
//
//   • canopy    — a wide, shallow dome (rx 10 / ry 8). Wide-and-flat is
//     what separates a parachute from a hot-air balloon at small sizes.
//   • gores     — the hem is scalloped into three lobes rather than cut
//     straight, which is the single cheapest cue that the dome is fabric.
//   • shrouds   — TWO lines, dropping from the OUTER lobe bottoms (not
//     from the canopy's outer tips) to the payload. Running them from the
//     tips closes the outline into a balloon envelope; starting them a
//     lobe inboard keeps open air either side, which is the parachute
//     read.
//   • payload   — a 7×4.5 box hanging below, so the mark means "something
//     is being dropped", not just "a canopy".
//
// TESTED AT 15px, not at 100px: candidates were rasterised at 15×15 (and
// at 30×30 for retina), then magnified with smoothing off to judge the
// actual pixels. What that killed:
//   – A THIRD, CENTRE SHROUD. It looked right at 200px and was fatal at
//     15px: it split the one open void into two ~1.5px slots, which fill
//     in, and the lower half went solid — the mark read as a mushroom.
//     Two shrouds leave a single void wide enough to survive, and two
//     lines still converge, which is all the cue needs.
//   – Apex facet lines and a four-lobe hem, both of which mushed into the
//     canopy stroke.
// A two-lobe hem was also tried; it reads cleaner in isolation but loses
// the fabric cue, so the three lobes stayed. Everything below survives at
// 1×, not just at 2×.
//
// Content sits inside x/y 2–22 so the 2px stroke stays within the 24
// viewBox on every edge.

interface ParachuteGlyphProps {
  size?: number;
  className?: string;
}

export function ParachuteGlyph({ size = 15, className }: ParachuteGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
      focusable="false"
    >
      {/* Canopy dome — wide and shallow. */}
      <path d="M2 10a10 8 0 0 1 20 0" />
      {/* Scalloped hem: three gores, absolute Q segments so the lobe
          junctions land exactly on the dome's ends (2 / 8.67 / 15.33 / 22). */}
      <path d="M2 10Q5.33 14 8.67 10 12 14 15.33 10 18.67 14 22 10" />
      {/* Shrouds — from the OUTER lobes' lowest points (y=12) down to the
          load. Two, not three: see the note above. */}
      <path d="M5.33 12L9.5 17.5" />
      <path d="M18.67 12L14.5 17.5" />
      {/* The payload being dropped. */}
      <rect x="8.5" y="17.5" width="7" height="4.5" rx="1" />
    </svg>
  );
}
