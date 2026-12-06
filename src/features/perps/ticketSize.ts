// THE ORDER'S SIZE IN USD, worked out from the ticket's amount: what the
// draft holds, the checks grade and trade() sends (PerpsTicket.tsx). Pure, so
// the self-check runs it (ticketSize.check.ts).
// The ticket's amount is a MARGIN (the perps mockup's Round 7, built
// 2026-12-06): what is typed in the Margin field, or set with its slider, is
// the collateral, and the position's size is that margin times the leverage
// the leverage control shows. A quick-size chip is a position SIZE, as it
// always was, and stands as given at any leverage. At most one of the two is
// set on a ticket; if both ever were, the margin wins, because it is the one
// the field on screen shows.

/** A typed amount as a number, or null when it is not one above zero. */
export const amountOf = (text: string): number | null => {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/** The order's size in USD, to the cent, or null when there is none.
 *  `leverage` null means the multiple is not known yet (the control reads
 *  "—"): a margin then has no size, never one worked out from a number
 *  nobody has seen. A size given as a size needs no leverage. */
export function ticketSizeUsd(t: { size: string; margin: string }, leverage: number | null): number | null {
  const margin = amountOf(t.margin);
  if (margin != null) {
    if (leverage == null || !Number.isFinite(leverage) || !(leverage > 0)) return null;
    const size = Math.round(margin * leverage * 100) / 100;
    return size > 0 ? size : null;
  }
  return amountOf(t.size);
}
