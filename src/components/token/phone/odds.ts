// A thesis market's odds in words, and its two sides' colours: blue for Yes and red
// for No, whichever is in the lead ("we would display odds on whatever one is in the
// lead", founder, 2026-12-24). The market itself is a chart (MarketPage).

import type { MarketOdds } from "./tabMath";

export const SIDE_COLOUR = { Yes: "#3ea6ff", No: "#fb7185", level: "#9899a3" } as const;

/** "67% YES", "58% NO", "50/50". */
export const oddsWords = (odds: MarketOdds): string => (odds.leader === null ? "50/50" : `${odds.pct}% ${odds.leader.toUpperCase()}`);

/** The same, as a screen reader says it. */
export const oddsSpoken = (odds: MarketOdds): string =>
  odds.leader === null ? "Yes and No are level" : `${odds.leader} leads at ${odds.pct} percent`;
