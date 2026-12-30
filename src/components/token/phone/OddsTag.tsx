"use client";

// A thesis market's odds, as its card says them: the side in the lead and its
// percent, in that side's colour, blue for Yes and red for No ("we would display
// odds on whatever one is in the lead", founder, 2026-12-24). Level, it is grey.
//
// A percentage wheel stood before the words until 2026-12-30: "on thesis market
// bubbles the yes or no with the % doesn't need the wheel". The market itself is
// a chart (MarketPage).

import { cn } from "@/lib/utils";
import type { MarketOdds } from "./tabMath";
import x from "./tokenTabs.module.css";

export const SIDE_COLOUR = { Yes: "#3ea6ff", No: "#fb7185", level: "#9899a3" } as const;

export const oddsColour = (odds: MarketOdds): string => SIDE_COLOUR[odds.leader ?? "level"];

/** "YES 64%", "NO 58%", "50/50". */
export const oddsWords = (odds: MarketOdds): string => (odds.leader === null ? "50/50" : `${odds.leader.toUpperCase()} ${odds.pct}%`);

/** The same, as a screen reader says it. */
export const oddsSpoken = (odds: MarketOdds): string =>
  odds.leader === null ? "Yes and No are level" : `${odds.leader} leads at ${odds.pct} percent`;

/** The odds beside a thesis's figures. */
export function OddsTag({ odds }: { odds: MarketOdds }) {
  return (
    <span className={cn(x.odds, "tabular-nums")} style={{ color: oddsColour(odds) }}>
      <span className="sr-only">{oddsSpoken(odds)}</span>
      <span aria-hidden="true">{oddsWords(odds)}</span>
    </span>
  );
}
