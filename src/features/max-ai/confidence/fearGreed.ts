// FEAR AND GREED in the Confidence score (founder, 2026-11-28).
//
// THE V. The reading is contrarian and its pull is a V around neutral:
//   • at 50 it contributes nothing;
//   • from 50 down to 25 the bullish pull grows on a gentle slope, and below
//     25 it ramps steeply, to full strength at 0;
//   • from 50 up to 60 the bearish pull grows on a gentle slope, and above 60
//     it ramps steeply, to full strength at 100.
//
// NEVER SCORED ALONE. The same reading means opposite trades depending on
// where price is, so the V's pull is applied only through the prevailing
// trend (trend.ts) and the nearest significant higher-timeframe support and
// resistance (levels.ts):
//   FEAR (a bullish pull)
//     at support            → bullish: a bounce candidate, in a downtrend too
//     at resistance         → in a downtrend, bearish (the fear is justified
//                             and the rally is meeting supply); else nothing
//     between the two       → in an uptrend, half bullish (a fearful dip in a
//                             rising market); else nothing
//   GREED (a bearish pull), the mirror
//     at resistance         → bearish: a pullback candidate, in an uptrend too
//     at support            → in an uptrend, bullish (greed holding support
//                             is the trend continuing); else nothing
//     between the two       → in a downtrend, half bearish (a greedy relief
//                             rally in a falling market); else nothing
// Without levels (higher-timeframe candles unavailable) price counts as
// between them.
import type { FearGreed } from "../core/analysisTypes";
import { HTF_LABEL } from "./timeframes";
import type { LevelsRead, Strength, TrendRead } from "./types";

/** The V's two knees and their pull: the gentle slope ends at 25 on the fear
 *  side with a 0.30 pull, and at 60 on the greed side with a 0.12 pull. */
export const FG_FEAR_KNEE = 25;
export const FG_GREED_KNEE = 60;
export const FG_FEAR_KNEE_PULL = 0.3;
export const FG_GREED_KNEE_PULL = 0.12;

/** The V: a reading 0..100 to a contrarian pull, +1 (full bullish, at 0) …
 *  −1 (full bearish, at 100), 0 at 50. Null for a reading out of range. */
export function fearGreedPull(value: number): number | null {
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  if (value <= FG_FEAR_KNEE) return FG_FEAR_KNEE_PULL + (1 - FG_FEAR_KNEE_PULL) * ((FG_FEAR_KNEE - value) / FG_FEAR_KNEE);
  if (value < 50) return FG_FEAR_KNEE_PULL * ((50 - value) / (50 - FG_FEAR_KNEE));
  if (value <= FG_GREED_KNEE) return -FG_GREED_KNEE_PULL * ((value - 50) / (FG_GREED_KNEE - 50));
  return -(FG_GREED_KNEE_PULL + (1 - FG_GREED_KNEE_PULL) * ((value - FG_GREED_KNEE) / (100 - FG_GREED_KNEE)));
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));

export interface FearGreedSignal {
  strength: Strength | null;
  /** The raw V pull before location and trend. */
  pull: number | null;
  detail: string;
}

export function readFearGreed(
  fearGreed: FearGreed | null | undefined,
  trend: Pick<TrendRead, "direction">,
  levels: LevelsRead | null
): FearGreedSignal {
  if (fearGreed == null || !Number.isFinite(fearGreed.value) || fearGreed.value < 0 || fearGreed.value > 100)
    return { strength: null, pull: null, detail: "Fear and Greed is not connected on this surface." };
  // Rounded once, so the pull and the number in the sentence agree.
  const v = Math.round(fearGreed.value);
  const pull = fearGreedPull(v)!;
  const reading = `Fear and Greed is ${v} (${fearGreed.label})`;
  if (pull === 0) return { strength: 0, pull, detail: `${reading}: neutral, it adds nothing.` };
  const loc = levels?.location ?? "mid";
  const dir = trend.direction;
  const where =
    loc === "support" && levels?.support
      ? `at the ${HTF_LABEL[levels.tf]} support near ${fmt(levels.support.price)}`
      : loc === "resistance" && levels?.resistance
        ? `at the ${HTF_LABEL[levels.tf]} resistance near ${fmt(levels.resistance.price)}`
        : levels
          ? `between the ${HTF_LABEL[levels.tf]} support and resistance`
          : "with no higher-timeframe level read";
  const trendWords = dir === "up" ? "an uptrend" : dir === "down" ? "a downtrend" : "no clear trend";
  const fear = pull > 0;
  let strength = 0;
  let why: string;
  if (fear) {
    if (loc === "support") {
      strength = pull;
      why = "a bounce candidate";
    } else if (loc === "resistance" && dir === "down") {
      strength = -pull;
      why = "the fear is justified and the rally meets supply: it leans down";
    } else if (loc === "mid" && dir === "up") {
      strength = pull / 2;
      why = "a fearful dip inside a rising market: it leans up, at half weight";
    } else why = "fear away from support in this trend is not a signal on its own";
  } else if (loc === "resistance") {
    strength = pull;
    why = "a pullback candidate";
  } else if (loc === "support" && dir === "up") {
    strength = -pull;
    why = "greed holding support is the trend continuing: it leans up";
  } else if (loc === "mid" && dir === "down") {
    strength = pull / 2;
    why = "a greedy relief rally inside a falling market: it leans down, at half weight";
  } else why = "greed away from resistance in this trend is not a signal on its own";
  return { strength, pull, detail: `${reading}, ${where}, in ${trendWords}: ${why}.` };
}
