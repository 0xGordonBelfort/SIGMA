"use client";

// PerpsComingSoonScribble — the hand-annotation on the Sigma Terminal's
// Perps tab: one yellow line struck through the button, the words
// "COMING SOON" in yellow handwritten capitals, and a small arced arrow at
// the top-left that starts at the Perps tab, arcs over, and points down at
// those words (founder 2026-11-04: it used to run right to left, out of
// empty space).
//
// ⚠️ THIS IS NEW WORK, NOT A RESTORATION. The brief called it "the Perps
// scribble restored", but there was never a scribble in the tree: no
// handwritten markup, no rotate utilities, no handwriting font anywhere in
// the working tree or in reachable history. Nothing was recovered — this is
// the first implementation, drawn from the founder's description.
//
// ⚠️ WHY IT IS BUILT TO FIT INSIDE A 40px BAND. The Terminal tablist is
// wrapped in `overflow-x-auto` (TerminalHeader's own overflow guard, so the
// pill tray can never spill over the left sidebar or the dock column), and
// overflow-x:auto forces overflow-y to auto — so ANYTHING drawn outside the
// scroller's box is CLIPPED, including an arrow drawn above a pill. The
// scroller's height is the tray's: p-1 + h-8 pill = 40px.
//   • The strike line is drawn INSIDE the pill's own box (a ±3px wobble
//     about the pill's centre line), so it cannot overflow at all.
//   • The note (words + arrow) is a flex SIBLING of the tray inside the same
//     scroller, self-stretched to that 40px band and laid out entirely
//     within it. Nothing relies on overflow escaping, and nothing is
//     absolutely positioned against a measured box — so it survives the
//     scroller actually scrolling on a 13" screen, which a measured overlay
//     anchored outside the scroller would not.
//
// ⚠️ NO HANDWRITING WEBFONT IS LOADED and one may not be added from a CDN.
// The "handwritten" feel is a cursive system stack with the generic
// `cursive` family as a real fallback, plus a few degrees of rotation and a
// deliberately uneven SVG stroke. On a machine with none of the named faces
// the words still render — in the platform's cursive, or worst case its
// default — so the message never disappears.
//
// ACCESSIBILITY: "coming soon" is REAL TEXT, not a drawing. The drawn marks
// (strike line, arrow) are aria-hidden decoration; the words are in the
// accessibility tree and read aloud. The Perps tab itself stays a live control — it still switches to
// the Perps surface, which repeats the message in prose.

import { cn } from "@/lib/utils";

/** Cursive system stack. Mac first (Bradley Hand ships with macOS), then
 *  Windows' script faces, then the generic `cursive` family so a machine
 *  with none of them still gets *a* handwritten face rather than falling
 *  all the way back to the UI sans. */
const HAND_STACK =
  '"Bradley Hand", "Segoe Print", "Segoe Script", "Comic Sans MS", cursive';

/**
 * The yellow line struck through the Perps tab button.
 *
 * Render it as the second child of a `relative` wrapper around the tab:
 *
 *   <span className="relative inline-flex">
 *     <TabButton label="Perps" active={isPerps} … />
 *     <PerpsStrikeLine active={isPerps} />
 *   </span>
 *
 * It is a stretched SVG rather than a rotated div so the stroke can wobble
 * like a pen stroke instead of reading as a border. `preserveAspectRatio
 * ="none"` stretches the path to whatever the pill's width turns out to be;
 * `vectorEffect="non-scaling-stroke"` keeps the stroke an even 2px while
 * that happens. The 10-unit-tall viewBox maps to a 10px strip centred on
 * the pill, so the line stays ~11px clear of the pill's top and bottom —
 * well inside the tray, nowhere near the scroller's clip.
 *
 * ⚠️ `active` is not decoration. TabButton lifts and scales its pill when
 * selected (-3px / 1.04), and this line is a SIBLING of the pill, not a
 * child — so without mirroring that transform the stroke would detach and
 * float below the pill the moment Perps is the open tab. The lift lives on
 * an outer wrapper and the vertical centring on the inner <svg> so the two
 * translate-y values compose instead of overwriting each other (Tailwind
 * writes both into the same --tw-translate-y). `active` also lightens the
 * stroke, because yellow-300 on the active pill's green-500 fill is a much
 * weaker read than yellow-300 on ink.
 */
export function PerpsStrikeLine({ active }: { active?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        // Same duration/easing as TabButton so the two move as one.
        "pointer-events-none absolute inset-0 transition-all duration-200 ease-out",
        active && "-translate-y-[3px] scale-[1.04]"
      )}
    >
      <svg
        viewBox="0 0 100 10"
        preserveAspectRatio="none"
        className="absolute inset-x-0.5 top-1/2 h-[10px] -translate-y-1/2"
      >
        <path
          d="M1.5 7.4 C 22 3.9, 46 8.1, 66 4.6 S 88 6.2, 98.5 2.8"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          className={active ? "text-yellow-200" : "text-yellow-300"}
        />
      </svg>
    </span>
  );
}

/**
 * The "COMING SOON" note that sits immediately right of the tab tray.
 *
 * Mount it as a sibling of the `role="tablist"` tray, inside the same
 * overflow scroller — NOT inside the tray, which should contain only tabs,
 * and NOT outside the scroller, which would unglue it from the Perps pill
 * the moment the tray scrolls.
 *
 * `pointer-events-none` is deliberate: this is annotation, not a control, so
 * it must never swallow a click aimed at the Perps tab beside it. (NO DEAD
 * CONTROLS — the way to satisfy that rule here is for the note not to look
 * or behave like a control at all; the tab next to it is the control.)
 */
export function PerpsComingSoonNote({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        // w-[92px] is the measured budget for "COMING SOON" at 11px in the
        // cursive stack plus the arrow's 26px; a face that renders wider
        // simply extends the scroller's own scroll width, which is why this
        // sits INSIDE the scroller and not loose in the header row.
        "pointer-events-none relative ml-1.5 w-[92px] shrink-0 self-stretch select-none",
        className
      )}
    >
      {/* Arced arrow, top-left. It starts at the left edge — beside the
          Perps tab it annotates — humps up over the middle, and comes down
          on the right with its head aimed at the words below. 26×13 units
          drawn into a 26×13 box, so one unit is one pixel and the stroke
          needs no scaling correction. */}
      <svg
        aria-hidden
        viewBox="0 0 26 13"
        className="absolute left-0 top-[3px] h-[13px] w-[26px] text-yellow-300"
      >
        <path
          d="M2 11 C 4 2, 16 1, 21 9"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
        {/* Arrowhead — two barbs opening back up the arc from its tip. */}
        <path
          d="M16.6 6.6 L21 9 L20.8 4"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {/* The words. Real text, uppercase, yellow, tilted a few degrees so it
          reads as written on rather than typeset into the nav. */}
      <span
        className="absolute bottom-[4px] left-0 -rotate-[4deg] whitespace-nowrap text-[11px] font-bold uppercase leading-none tracking-wide text-yellow-300"
        style={{ fontFamily: HAND_STACK }}
      >
        Coming soon
      </span>
    </span>
  );
}
