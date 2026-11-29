// VOLUME, its own weighted signal (founder, 2026-11-28), read on the
// Confidence timeframe's closed candles:
//   • a volume EXTREME — a spike on an up or a down candle — signals a trend
//     shift, and is scored as a warning against the move that led into it;
//   • price RISING while volume diminishes is a possible trap (a bounce that
//     buyers are not backing); price FALLING while volume shrinks is a
//     possible breakdown trap;
//   • price and volume rising together confirm the move.
// It also gives the current volume REGIME (high / medium / low), for its own
// sentence only: the Fibonacci entry zone is picked by the impulse's volume
// (fib.ts impulseRegime and FIB_RULES), not by this.
import type { Bar } from "../types";
import type { VolumeRead } from "./types";

export const VOLUME_RULES = {
  /** The long average: this many closed candles before the newest. */
  avgLen: 50,
  /** The regime compares the last `recent` candles with the long average. */
  recent: 5,
  regimeHigh: 1.3,
  regimeLow: 0.8,
  /** The newest closed candle at this many times the long average is a spike. */
  spike: 2.5,
  /** The leg into a spike is measured over this many candles before it. */
  legLen: 10,
  /** Traps and confirmation look at this many candles… */
  window: 6,
  /** …against the volume of the same number before them: under this ratio is
   *  "diminishing"… */
  fading: 0.75,
  /** …over this one, "rising". */
  rising: 1.25,
  /** Price must have moved at least this share over the window to count as
   *  rising or falling. */
  minMove: 0.0025,
} as const;

const V = VOLUME_RULES;
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

export function readVolume(bars: Bar[]): VolumeRead {
  const none = (detail: string): VolumeRead => ({ strength: null, regime: null, event: null, warning: null, ratio: null, detail });
  const usable = bars.filter((b) => Number.isFinite(b.volume) && b.volume >= 0);
  if (usable.length !== bars.length) return none("Volume is not available for these candles.");
  if (bars.length < V.window * 2 + V.recent + 10) return none(`Needs ${V.window * 2 + V.recent + 10} closed candles to read volume.`);
  const vols = bars.map((b) => b.volume);
  const n = bars.length;
  const lastVol = vols[n - 1];
  const before = vols.slice(Math.max(0, n - 1 - V.avgLen), n - 1);
  const avg = mean(before);
  if (!(avg > 0)) return none("No volume traded on these candles.");
  const ratio = lastVol / avg;
  const recentAvg = mean(vols.slice(n - V.recent));
  const regimeRatio = recentAvg / avg;
  const regime: VolumeRead["regime"] = regimeRatio >= V.regimeHigh ? "high" : regimeRatio < V.regimeLow ? "low" : "medium";
  const x = (r: number) => `${r >= 10 ? r.toFixed(0) : r.toFixed(1)}×`;

  // 1. The extreme: a spike on the newest closed candle, scored against the
  //    leg that led into it (a spike after a rise warns of a top, after a
  //    fall of a bottom).
  if (ratio >= V.spike) {
    const legFrom = bars[Math.max(0, n - 1 - V.legLen)].close;
    const legTo = bars[n - 2].close;
    const up = legTo >= legFrom;
    const warning = `Volume spike: ${x(ratio)} the average on the last candle after a ${up ? "rise" : "fall"} — a possible trend shift ${up ? "down" : "up"}.`;
    return { strength: up ? -0.7 : 0.7, regime, event: "spike", warning, ratio, detail: warning };
  }

  // 2. Price against volume over the window.
  const w = V.window;
  const priceFrom = bars[n - 1 - w].close;
  const priceTo = bars[n - 1].close;
  const move = priceFrom > 0 ? priceTo / priceFrom - 1 : 0;
  const volNow = mean(vols.slice(n - w));
  const volThen = mean(vols.slice(n - 2 * w, n - w));
  const volTrend = volThen > 0 ? volNow / volThen : 1;
  // The leg before the window, for whether a rise is a BOUNCE (it follows a
  // fall) or a fall a BREAKDOWN (it follows a rise or a range).
  const priorFrom = bars[Math.max(0, n - 1 - 3 * w)].close;
  const prior = priorFrom > 0 ? priceFrom / priorFrom - 1 : 0;
  if (move >= V.minMove && volTrend <= V.fading) {
    const bounce = prior < 0;
    const warning = `${bounce ? "Bounce" : "Rally"} on fading volume: price is up ${(move * 100).toFixed(1)}% while volume fell to ${x(volTrend)} — a possible trap.`;
    return { strength: bounce ? -0.6 : -0.4, regime, event: "bounce-trap", warning, ratio, detail: warning };
  }
  if (move <= -V.minMove && volTrend <= V.fading) {
    const breakdown = prior >= 0;
    const warning = `${breakdown ? "Breakdown" : "Drop"} on shrinking volume: price is down ${(Math.abs(move) * 100).toFixed(1)}% while volume fell to ${x(volTrend)} — a possible breakdown trap.`;
    return { strength: breakdown ? 0.6 : 0.4, regime, event: "breakdown-trap", warning, ratio, detail: warning };
  }
  if (move >= V.minMove && volTrend >= V.rising)
    return { strength: 0.4, regime, event: "confirm-up", warning: null, ratio, detail: `Price and volume are rising together (volume ${x(volTrend)}): the move up is backed.` };
  if (move <= -V.minMove && volTrend >= V.rising)
    return { strength: -0.4, regime, event: "confirm-down", warning: null, ratio, detail: `Price is falling on rising volume (${x(volTrend)}): the move down is backed.` };
  return {
    strength: 0,
    regime,
    event: null,
    warning: null,
    ratio,
    detail: `Volume is ${regime === "high" ? "high" : regime === "low" ? "low" : "about average"} (${x(regimeRatio)} the average) with no spike or trap.`,
  };
}
