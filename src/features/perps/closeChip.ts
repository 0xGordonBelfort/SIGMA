// The chart's close chip's two-press decision, pure so it can be checked
// (closeChip.check.ts). Close All's pattern (PositionCards): the first press
// only ARMS, the second SENDS; a double-click's tail and a held key's
// auto-repeat are dropped, as is any press while the shared send lock is
// held or trading is not enabled.

export type ClosePress = "drop" | "arm" | "send";

export function closeChipPress(input: {
  armed: boolean;
  /** The shared send lock (sendGuard.ts) is held. */
  locked: boolean;
  /** Trading is enabled (a halt does not matter: a close only takes risk off). */
  canClose: boolean;
  /** MouseEvent.detail: > 1 is the tail of a double click; a keyboard press is 0. */
  detail: number;
}): ClosePress {
  if (input.detail > 1 || input.locked || !input.canClose) return "drop";
  return input.armed ? "send" : "arm";
}

/** What an armed chip is about: the market and the position's size. Any
 *  change disarms (a press armed for one position never closes another). */
export const closeChipKey = (coin: string | null, size: number | null) => `${coin ?? ""}:${size ?? "flat"}`;

/** How much of the chart's position chips the corner row has room for, most
 *  first: 0 everything, 1 TP / SL without its figures, 2 the TP / SL chip as
 *  a pencil alone, 3 no position chips (the position card below the chart
 *  still carries both controls). */
export type ChipsFit = 0 | 1 | 2 | 3;
export const CHIPS_FIT_LEAST: ChipsFit = 3;
/** One step down while the row's slot overflows; never up (a resize or new
 *  figures start again from 0). */
export function nextChipsFit(fit: ChipsFit, overflowing: boolean): ChipsFit {
  return overflowing && fit < CHIPS_FIT_LEAST ? ((fit + 1) as ChipsFit) : fit;
}
