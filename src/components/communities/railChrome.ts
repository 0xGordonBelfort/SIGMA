// Ranking-panel chrome shared by Top Communities and Top Pre-launches.
//
// Extracted rather than copied, for the same reason cardGrid.ts exists: the
// founder's ask was "same layout as the communities one", and a copied class
// string is only the same layout until somebody retunes one of them.
//
// Both panels began as 320px right rails beside the card grids. Since
// 2026-11-24 they are Docking Station views (LeaderboardsDockPanel), which
// exist only from 1200px up, so the sub-1080px snap-carousel branch of
// RAIL_LIST_CLASS / RAIL_ROW_CLASS no longer renders anywhere; it is kept
// rather than unpicked from the shared strings.

/** Vertical list ≥1080px, 232px snap-carousel pills below. */
export const RAIL_LIST_CLASS =
  "no-scrollbar flex snap-x gap-2 overflow-x-auto p-1 pb-2 min-[1080px]:flex-col min-[1080px]:snap-none min-[1080px]:gap-0 min-[1080px]:overflow-visible min-[1080px]:p-0";

export const RAIL_ROW_CLASS =
  "flex w-[232px] shrink-0 snap-start items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-2 transition max-[1079px]:hover:-translate-y-0.5 max-[1079px]:hover:border-white/20 max-[1079px]:hover:bg-white/5 min-[1080px]:w-auto min-[1080px]:border-0 min-[1080px]:bg-transparent min-[1080px]:px-2.5 min-[1080px]:py-[7px] min-[1080px]:hover:translate-x-0.5 min-[1080px]:hover:bg-white/[0.04]";

/** The panel shell — rounded card, header rule, the lot. */
export const RAIL_PANEL_CLASS =
  "rounded-2xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]";

export const RAIL_HEADER_CLASS =
  "mb-1 flex items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2 pt-1.5";

/** Top-3 glow on the rank numeral + the headline figure. */
/** ⚠️ COPIED FROM THE LIVE VALUE, not chosen: CommunitiesView's own MC_GLOW
 *  is 8px/0.40. An earlier draft of this file guessed 10px/0.45, which would
 *  have made the two rails glow differently while claiming to be "the same
 *  layout". */
export const MC_GLOW = { textShadow: "0 0 8px rgba(74,222,128,0.4)" } as const;
