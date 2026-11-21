// Market volume as its own indicator: the last 24 hours of traded notional
// against this market's own daily average. It measures ACTIVITY. It says
// nothing about direction and it carries no weight in the market read or in
// the seven checks.
import type { VolumeRead } from "./analysisTypes";

/** At or above this multiple of the average, volume reads "high". */
export const VOLUME_HIGH = 1.5;
/** At or below this multiple, "low". */
export const VOLUME_LOW = 0.6;
/** Fewer full days than this and there is no fair average to compare to. */
export const VOLUME_MIN_DAYS = 5;

const times = (r: number) => (r >= 10 ? r.toFixed(0) : r.toFixed(1));

/** `dailyUsd` is the notional of each COMPLETE past day, any order; the
 *  current partial day must not be in it. */
export function readVolume(input: { volume24hUsd: number; dailyUsd: number[] }): VolumeRead | null {
  const v = input.volume24hUsd;
  if (!Number.isFinite(v) || v < 0) return null;
  const days = input.dailyUsd.filter((d) => Number.isFinite(d) && d >= 0);
  const avg = days.length >= VOLUME_MIN_DAYS ? days.reduce((s, d) => s + d, 0) / days.length : null;
  const ratio = avg != null && avg > 0 ? v / avg : null;
  const level = ratio == null ? null : ratio >= VOLUME_HIGH ? "high" : ratio <= VOLUME_LOW ? "low" : "typical";
  return {
    volume24hUsd: v,
    avgDailyUsd: avg,
    ratio,
    level,
    days: days.length,
    detail:
      ratio == null
        ? `Not enough history to compare: needs ${VOLUME_MIN_DAYS} full days.`
        : level === "typical"
          ? `The last 24 hours traded ${times(ratio)}× this market's ${days.length}-day daily average.`
          : `The last 24 hours traded ${times(ratio)}× this market's ${days.length}-day daily average, ${level === "high" ? "well above" : "well below"} usual.`,
  };
}

export const VOLUME_DEFINITION =
  "Notional traded in the last 24 hours against this market's own daily average. It measures activity, not direction.";

export const volumeWord = (r: VolumeRead | null) =>
  r?.level == null ? "No history" : r.level === "high" ? "High" : r.level === "low" ? "Low" : "Typical";
