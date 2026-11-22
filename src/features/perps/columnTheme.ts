// The right-hand column's surface colours. They are the SAME two-tone
// green-black as the rest of the tab: a warm charcoal was tried on
// 2026-11-21 and reverted the same day at the founder's request ("match the
// left and middle columns exactly"). The names stay so the column's files
// keep one place to read their surfaces from; the values are the house ones
// in max-ai/tokens.ts and must stay equal to them.
export const COLUMN = {
  /** The column's own background: the page colour. */
  bg: "#0e100e",
  /** A card or bubble sitting on it. */
  card: "#151815",
  /** Hairlines and card borders. */
  border: "#232723",
  /** A tile, well or input inside a card. */
  tile: "#1e221e",
} as const;

/** Card frame for the column: identical to the house CARD. */
export const COLUMN_CARD = "rounded-2xl border border-[#232723] bg-[#151815]";
/** A well inside a column card: identical to the house WELL. */
export const COLUMN_WELL = "rounded-lg border border-[#232723]";

/** Place Order's green, fill and text (PerpsTicket): one recipe, so anything
 *  that must be "the same green as Place Order" (Close All, armed) is it
 *  exactly rather than an approximation. */
export const PLACE_ORDER_GREEN = "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]";
