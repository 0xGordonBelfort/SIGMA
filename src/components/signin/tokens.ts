// The sign-in design's tokens, from the approved canvas (founder, 2026-12-20).
// Literal hex on purpose: the ink scale is repainted on (app) routes, and these
// screens must match the canvas exactly. Shared by the front screen, the
// consent sheet, the email and code steps, the profile steps, the award and the
// tour, so the sequence reads as one app.

/** Field and card fill. */
export const FIELD = "#141416";
/** Raised surfaces: the round header buttons, chips. */
export const SURF = "#1c1c1f";
/** Hairlines on fields, cards and chips. */
export const LINE = "#2c2c31";
/** Secondary text. */
export const SUB = "#a1a1aa";
/** Field labels. */
export const LABEL = "#d4d4d8";
/** Placeholder text (5.45:1 on FIELD). */
export const PLACEHOLDER = "#8b8b94";
/** The action green and the label on it. Green is for actions and states only. */
export const GREEN = "#4ade80";
export const ON_GREEN = "#052e16";

/** Page base. */
export const BASE_CLASS = "min-h-[100dvh] bg-black text-white antialiased";

/** The 56px green primary button (enabled). */
export const PRIMARY_CLASS =
  "flex h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-[#4ade80] text-[17px] font-bold text-[#052e16] transition hover:bg-[#5ee38f] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black";
/** The same button, disabled. */
export const PRIMARY_DISABLED_CLASS =
  "flex h-14 w-full cursor-not-allowed items-center justify-center gap-2 rounded-[18px] bg-[#232723] text-[17px] font-bold text-[#8b938b]";
/** The 48px round header button (back, close). */
export const CIRCLE_CLASS =
  "flex h-12 w-12 flex-none items-center justify-center rounded-full border border-[#2c2c31] bg-[#1c1c1f] transition hover:bg-[#232327] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
/** A 56px text field: 16px corners, 17px text. Add the border colour per state. */
export const FIELD_CLASS =
  "h-14 w-full rounded-[16px] border border-[#2c2c31] bg-[#141416] px-4 text-[17px] text-white placeholder:text-[#8b8b94] transition focus:border-white focus:outline-none";
/** 14px semibold field label. */
export const LABEL_CLASS = "text-[14px] font-semibold text-[#d4d4d8]";
/** Step heading: 28px bold, tight tracking. */
export const H1_CLASS = "text-[28px] font-bold leading-[1.15] tracking-[-0.02em]";
/** Step subtitle: 16px grey. */
export const SUB_CLASS = "text-[16px] leading-[23px] text-[#a1a1aa]";
