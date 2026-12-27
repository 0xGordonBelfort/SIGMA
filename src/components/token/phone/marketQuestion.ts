// The yes or no question a market on a thesis asks, written from the thesis:
// which side of its target the asset trades on at the close. Until a target is
// set it asks only whether the asset trades the thesis's way, and no market
// opens on that. The person posting it may write their own over it. Pure:
// tabMath.check.ts runs it.
//
// YES ALWAYS AGREES WITH THE THESIS (founder, 2026-12-11: bullish or long is
// Yes above the target, bearish or short is Yes below it), wherever the price
// stands today. A bullish thesis whose target the price has passed still asks
// "above".

import type { ThesisStance } from "@/lib/thesis/types";
import { closesWords } from "./phoneTradeMath";
import { targetCapText, targetUsdText } from "./targetPick";

/** What POST /api/launchpad/[mint]/thesis-markets takes for one. */
export const QUESTION_MIN = 15;
export const QUESTION_MAX = 200;

/** What a question calls a collection: what trades of it is its floor. */
export const floorNamed = (name: string): string => `the ${name.trim()} floor`;

export function marketQuestion({
  name,
  stance,
  days,
  targetUsd,
  targetCap,
}: {
  /** The asset as the question names it: its ticker. */
  name: string;
  stance: ThesisStance;
  /** How long the market stays open. */
  days: number;
  /** The price it is decided on. */
  targetUsd: number | null;
  /** That price as a market cap, where the thesis reads in one. */
  targetCap: number | null;
}): string {
  const words = closesWords(days);
  if (targetUsd == null) return `Will ${name} trade ${stance === "SHORT" ? "lower" : "higher"} in ${words}?`;
  const way = stance === "SHORT" ? "below" : "above";
  return targetCap != null
    ? `Will ${name} trade ${way} a ${targetCapText(targetCap)} market cap in ${words}?`
    : `Will ${name} trade ${way} ${targetUsdText(targetUsd)} in ${words}?`;
}
