// The yes or no question a market on a thesis asks, written from the thesis:
// with a target, whether the asset gets there by the close; without one,
// whether it trades the thesis's way. The person posting it may write their
// own over it. Pure: tabMath.check.ts runs it.

import type { ThesisStance } from "@/lib/thesis/types";
import { closesWords } from "./phoneTradeMath";
import { targetCapText, targetUsdText } from "./targetPick";

/** What POST /api/launchpad/[mint]/thesis-markets takes for one. */
export const QUESTION_MIN = 15;
export const QUESTION_MAX = 200;

export function marketQuestion({
  name,
  stance,
  days,
  targetUsd,
  targetCap,
  priceNow,
}: {
  /** The asset as the question names it: its ticker. */
  name: string;
  stance: ThesisStance;
  /** How long the market stays open. */
  days: number;
  /** The thesis's price to reach. */
  targetUsd: number | null;
  /** That price as a market cap, where the thesis reads in one. */
  targetCap: number | null;
  priceNow: number | null;
}): string {
  const words = closesWords(days);
  if (targetUsd == null) return `Will ${name} trade ${stance === "SHORT" ? "lower" : "higher"} in ${words}?`;
  // The side of today's price the target is on says "above" or "below"; with
  // no price today, the stance does.
  const way = (priceNow != null && priceNow > 0 ? targetUsd < priceNow : stance === "SHORT") ? "below" : "above";
  return targetCap != null
    ? `Will ${name} trade ${way} a ${targetCapText(targetCap)} market cap in ${words}?`
    : `Will ${name} trade ${way} ${targetUsdText(targetUsd)} in ${words}?`;
}
