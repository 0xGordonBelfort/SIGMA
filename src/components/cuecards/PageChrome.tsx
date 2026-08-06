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
  "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 min-[1100px]:grid-cols-5 gap-x-4 gap-y-[26px] px-[60px]";

/** Round 29 (ws3): the 4-per-row variant used while the right rail is slid
 *  OUT — the cards keep their 5-col size instead of shrinking to share the
 *  narrower column with the rail. Same gaps/cushion as the 5-col class. */
export const CUE_GRID_4COL_CLASS =
  "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 min-[1100px]:grid-cols-4 gap-x-4 gap-y-[26px] px-[60px]";

/** The 3-per-row variant, for the For You feed's Creators tab (founder
 *  2026-08-05: match the Terminal's Creators tab; 2026-08-06: three to a row,
 *  up from two). Identical gaps to every class above — 16px column, 26px row —
 *  so the grammar is the same one; only the column count is pinned.
 *
 *  NO px-[60px] cushion, deliberately. That padding exists to pull cards
 *  toward the centre of the Terminal's FULL-WIDTH column; the feed column is
 *  already narrow and padded by the timeline, so 120px of extra inset there
 *  would squeeze three cards to well under the Terminal's own card width. */
export const CUE_GRID_3COL_CLASS =
  "grid grid-cols-3 gap-x-4 gap-y-[26px]";
