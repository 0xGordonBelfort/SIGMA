// The chart's time axis for instants that are NOT bar times (ChartAdapter.
// timeSpan): pure, so liquidationChart.check.ts can run it without a chart.
import type { TimeSpan } from "../types";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Builds a TimeSpan from the chart's bar open times (ascending, unix
 *  seconds) and the chart's x of a bar's CENTRE (`centreX`, the library's
 *  timeToCoordinate). Bar i covers [t_i, t_i+1), drawn from halfway to the
 *  previous centre to halfway to the next, so an instant inside it is placed
 *  by linear interpolation between those edges.
 *
 *  The chart's interval is the SMALLEST gap between bar times, not the last
 *  one: the venue sends no candle for an interval without a trade, so on a
 *  quiet market the last two bars can be hours apart. The last bar lasts one
 *  interval; after it the chart's own whitespace carries on at one bar
 *  spacing per interval (as the library places logical indices past the
 *  last bar), up to `until` (e.g. now) when that is later — so a map that
 *  runs to now lands where the chart would put now, even when the last trade
 *  was a while ago. Outside [first open, to]: null. Fewer than two bars, or a
 *  bar the chart cannot place: no span. */
export function timeSpanFromBars(
  times: readonly number[],
  centreX: (time: number) => number | null,
  until?: number
): TimeSpan | null {
  const n = times.length;
  if (n < 2) return null;
  const from = times[0];
  let step = Infinity;
  for (let i = 1; i < n; i += 1) {
    const d = times[i] - times[i - 1];
    if (!(d > 0)) return null; // not ascending: not a time axis
    if (d < step) step = d;
  }
  if (!finite(step)) return null;
  const last = times[n - 1];
  const to = finite(until) && until > last + step ? until : last + step;
  const centre = new Map<number, number | null>();
  const cx = (i: number): number | null => {
    if (!centre.has(i)) {
      const x = centreX(times[i]);
      centre.set(i, finite(x) ? x : null);
    }
    return centre.get(i) ?? null;
  };
  /** Left edge of bar i in px: halfway between its centre and its neighbour's. */
  const left = (i: number): number | null => {
    const a = cx(i);
    const b = i + 1 < n ? cx(i + 1) : cx(i - 1);
    if (a === null || b === null) return null;
    const half = Math.abs(b - a) / 2;
    return a - half;
  };
  const toX = (time: number): number | null => {
    if (!finite(time) || time < from || time > to) return null;
    if (time >= last) {
      // The last bar and the whitespace after it: one bar spacing (the last
      // two centres', adjacent logical indices) per interval.
      const l = left(n - 1);
      const a = cx(n - 1);
      if (l === null || a === null) return null;
      return l + ((time - last) / step) * (2 * (a - l));
    }
    // The last bar whose open is at or before `time`.
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= time) lo = mid;
      else hi = mid - 1;
    }
    const i = lo;
    const span = times[i + 1] - times[i];
    const l = left(i);
    const a = cx(i);
    if (l === null || a === null || !(span > 0)) return null;
    const w = 2 * (a - l);
    return l + ((time - times[i]) / span) * w;
  };
  return { from, to, toX };
}
