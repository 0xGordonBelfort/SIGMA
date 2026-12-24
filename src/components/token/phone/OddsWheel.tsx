"use client";

// A thesis market's odds as a wheel (founder, 2026-12-24: "a percentage wheel
// that turns red for no, blue for yes and shows which one is in the lead").
// The wheel is the leading side's: its colour, and as much of the round as its
// chance. Level, it is grey.
//
// It stands beside a thesis's figures on its card, with the side and the percent
// next to it. The market itself is a chart (MarketPage), not a wheel: he saw
// both (the same day: "we should stick with the chart version").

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

export function OddsRing({ odds, size, stroke }: { odds: MarketOdds; size: number; stroke: number }) {
  const r = (size - stroke) / 2;
  const round = 2 * Math.PI * r;
  // The line's round ends each reach half its width past the arc: taken off,
  // so 64% covers 64% of the wheel.
  const arc = Math.max(0.01, (round * odds.pct) / 100 - stroke);
  const lead = (stroke / 2 / r) * (180 / Math.PI);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="none" aria-hidden="true" style={{ display: "block", overflow: "visible" }}>
      <circle cx={size / 2} cy={size / 2} r={r} stroke="#262b2b" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={oddsColour(odds)}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${arc} ${round}`}
        transform={`rotate(${-90 + lead} ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}

/** The wheel beside a thesis's figures. A perp keeps its own side there
 *  ("x10 LONG"), so its wheel says the percent alone. */
export function OddsTag({ odds, bare = false }: { odds: MarketOdds; bare?: boolean }) {
  return (
    <span className={cn(x.odds, "tabular-nums")} style={{ color: oddsColour(odds) }}>
      <OddsRing odds={odds} size={26} stroke={4.5} />
      <span className="sr-only">{oddsSpoken(odds)}</span>
      <span aria-hidden="true">{bare && odds.leader !== null ? `${odds.pct}%` : oddsWords(odds)}</span>
    </span>
  );
}
