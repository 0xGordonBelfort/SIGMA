// Locked page chrome for the cue-card token pages: Σ SIGMA TERMINAL mono
// eyebrow + h1 + subtitle over the page background (no card container),
// exactly the V15 mockup's topbar. Server-safe presentational component.

import type { ReactNode } from "react";

export function CueCardPageChrome({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
          <span
            className="text-green-400"
            style={{ textShadow: "0 0 10px rgba(74,222,128,0.55)" }}
          >
            Σ
          </span>
          SIGMA TERMINAL
        </div>
        <h1 className="mt-2 text-[26px] font-extrabold leading-[1.1] tracking-tight text-white">
          {title}
        </h1>
        <p className="mt-1.5 text-[13.5px] text-ink-400">{subtitle}</p>
      </div>
      {children}
    </header>
  );
}

/** The locked responsive card grid: repeat(auto-fill, minmax(200px, 1fr)),
 *  26px row / 16px column gaps. */
export const CUE_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-4 gap-y-[26px]";

/** Terminal-embed variant of the cue grid — capped at EXACTLY 5 per row at
 *  desktop review widths (user, round 7: auto-fill was flowing ~7 across the
 *  Terminal's full-width column). Below ~1100px it steps down (4 → 3 → 2)
 *  so cards are never squeezed unreadably. Same gaps + card behavior as
 *  CUE_GRID_CLASS; only the column template differs. px-[60px] (round 17,
 *  doubled from round 15's 30px): a 60px cushion on BOTH sides — the
 *  fluid tracks absorb the 120px, so the cards nudge toward center and
 *  shrink to fit (still exactly 5/row, gaps unchanged). Scoped to the
 *  Terminal's Creators / Pre-Sales / Predictions grids (this constant's
 *  only users); the token-pages-preview grids (CUE_GRID_CLASS) and the
 *  board are untouched. */
export const CUE_GRID_5COL_CLASS =
  // CONTAINER-query tiers (round: responsive audit). The old viewport tiers
  // ignored the ~333px the left nav + gutters take from this grid's column,
  // so 1100–1439px viewports held 5 tracks at ~117–160px — far under the
  // 200px minimum the locked grammar declares. Thresholds are the exact
  // column widths where N tracks clear 200px (N·200 + (N−1)·16 + 120px
  // cushion). Hosts must sit under an `@container` ancestor — both grid
  // consumers declare one on their board column.
  // max-md tier: the BASE tier was never scoped for phones — the
  // unconditional px-[60px] eats 120px of a 343px column, leaving ~87px per
  // card against the 200px minimum this file's grammar declares, so the
  // MC/bond line overflows its track into the neighbouring card. Every
  // @[...] tier keeps its exact current geometry.
  "grid grid-cols-2 @[752px]:grid-cols-3 @[968px]:grid-cols-4 @[1184px]:grid-cols-5 gap-x-4 gap-y-[26px] px-[60px] max-md:px-0 max-md:grid-cols-1";

/** The DOCK-OPEN variant of the Terminal cue grid (round 42; replaces
 *  round 29/35's flat CUE_GRID_4COL_CLASS, which had no consumers left).
 *
 *  The founder asked for THREE tiers, not two: "three cards wide when the
 *  docking station is open on smaller screens, four cards wide when open
 *  on wide screens, and five cards wide when the docking station is
 *  closed." Five is CUE_GRID_5COL_CLASS above; this class carries BOTH of
 *  the dock-open tiers, because the 3→4 step is a pure function of
 *  viewport width and belongs in a media query rather than in React
 *  state — a window drag across the threshold then reflows with zero
 *  re-renders.
 *
 *  ⚠️ `min-[1850px]` is the same number as DOCK_GRID_4COL_MIN_PX in
 *  components/dock/DockUxContext.tsx, which is where the measurement
 *  justifying it is written down, and which the grids use to keep their
 *  `data-cols` test hook honest. It is duplicated here as a LITERAL
 *  because Tailwind's JIT scans source text and cannot resolve an
 *  imported constant. Change one, change the other.
 *
 *  Summary of that measurement: the board column is `viewport − 877`
 *  with the dock extended, so four tracks measure (viewport − 1045)/4 —
 *  98.75px at 1440 and 158.75px at 1680, against the 200px minimum track
 *  the locked CUE_GRID_CLASS declares. 1850 is the first width where four
 *  tracks clear 200px. Same gaps and the same px-[60px] cushion as its
 *  siblings, so only the column count differs. */
export const CUE_GRID_DOCK_OPEN_CLASS =
  // Same container-query math as CUE_GRID_5COL_CLASS above. @[968px] lands
  // where 4 tracks clear the 200px minimum — with the dock extended
  // (column = viewport − 877) that resolves at a ~1845px viewport, i.e.
  // the same threshold DOCK_GRID_4COL_MIN_PX documented, now expressed in
  // the coordinate system that stays correct if the dock or nav change
  // width. Divergence from the round-42 note: below a 752px column this
  // steps to 2 (not 3) — three sub-160px cards violate the locked 200px
  // card minimum, which wins over the tier count.
  // max-md tier: same phone repair as CUE_GRID_5COL_CLASS above — the base
  // tier's px-[60px] leaves ~87px tracks at 375px, well under the locked
  // 200px card minimum, and the card's metric line overflows.
  "grid grid-cols-2 @[752px]:grid-cols-3 @[968px]:grid-cols-4 gap-x-4 gap-y-[26px] px-[60px] max-md:px-0 max-md:grid-cols-1";

/** The 3-per-row variant, for the For You feed's Creators tab (founder
 *  2026-08-05: match the Terminal's Creators tab; 2026-08-06: three to a row,
 *  up from two). Identical gaps to every class above — 16px column, 26px row —
 *  so the grammar is the same one; only the column count is pinned.
 *
 *  NO px-[60px] cushion, deliberately. That padding exists to pull cards
 *  toward the centre of the Terminal's FULL-WIDTH column; the feed column is
 *  already narrow and padded by the timeline, so 120px of extra inset there
 *  would squeeze three cards to well under the Terminal's own card width.
 *
 *  Two-up below md (768px): hard three columns rendered ~87px-wide cards in
 *  the feed column at 375px. The founder's three-to-a-row holds everywhere
 *  it does today. */
export const CUE_GRID_3COL_CLASS =
  "grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-[26px]";
