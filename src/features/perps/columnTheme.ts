// The right-hand column's own surface colours: ONE warm charcoal family in
// place of the app's two-tone green-black (founder, 2026-11-21). They apply
// to the perps tab's right column only — the first two columns and the rest
// of Sigma keep the house colours in max-ai/tokens.ts. Literal hex, like the
// house tokens, because these routes render outside the themed app shell.
export const COLUMN = {
  /** The column's own background. */
  bg: "#1c1b19",
  /** A card or bubble sitting on it. */
  card: "#232220",
  /** Hairlines and card borders. */
  border: "#35322e",
  /** A tile, well or input inside a card. */
  tile: "#2b2927",
} as const;

/** Card frame for the column: same shape as the house CARD, charcoal surface. */
export const COLUMN_CARD = "rounded-2xl border border-[#35322e] bg-[#232220]";
/** A well inside a column card. */
export const COLUMN_WELL = "rounded-lg border border-[#35322e]";
