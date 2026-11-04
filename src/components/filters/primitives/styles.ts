// Sigma Filters palette as class strings (docs/sigma-filters-design-2026-11-04.md
// §3.8). Literal hex, never ink tokens: the preview routes do not mount
// TwoToneTheme, so an ink class would render a step lighter there
// (src/lib/ui/surface.ts:27-35), and an ink class with an alpha suffix
// slips the remap entirely (src/components/dock/constants.ts:146-151). No blue anywhere — the muted rose of an
// exclude chip is the only non-green accent.
//
//   #0e100e ground   #151815 plate    #161916 control   #1e221e active
//   #232723 border   #2c322c strong   #2a2e2a switch off
//   #8b938b muted    #c9d1c9 body     green-500/400/300 accent

/** A text / number input (Min, Max, Above, Find a filter). */
export const INPUT =
  "h-8 w-full min-w-0 rounded-lg border border-[#232723] bg-[#161916] px-2.5 text-[12px] tabular-nums text-white placeholder:text-[#6b736b] transition focus:border-green-400/50 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40";

/** The red ring an invalid range row wears. */
export const INPUT_INVALID = "border-rose-400/70 focus:border-rose-400/80";

/** A 32×32 header icon button. */
export const ICON_BTN =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#161916] text-[#c9d1c9] transition hover:bg-[#1e221e] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60 disabled:cursor-not-allowed disabled:opacity-40";

/** A group action on the right of a heading ("Select All"). */
export const GROUP_ACTION =
  "rounded-md px-1.5 py-0.5 text-[11px] font-bold text-green-300 transition hover:text-green-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60 disabled:cursor-not-allowed disabled:text-[#8b938b] disabled:opacity-60";

/** A small count badge (tab counts, section counts). */
export const COUNT_BADGE =
  "inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-green-500/20 px-1 text-[10px] font-extrabold tabular-nums text-green-300";

/** The muted micro-tag under a disabled control, and the coverage tag beside
 *  an enabled field's label. Real text, so a screen reader announces it. */
export const MICRO_TAG = "text-[9.5px] font-semibold leading-tight text-[#8b938b]";

/** The focus ring every pressable in the modal shares. */
export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60";
