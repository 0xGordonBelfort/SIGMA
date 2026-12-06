// The funding view's arithmetic (founder, 2026-12-06). Pure: reads nothing.
//
// The venue pays funding on the hour. The funding view has a timeframe of its
// own — 1h, 8h or 1d — and draws one point per period:
//
//   1h   an hour's rate, as it was paid.
//   8h   the rate over the eight hours: those hours' average rate, taken over
//   1d   the whole period (for a finished period, the sum of what was paid).
//        The latest period is still under way, so it reads at the pace of its
//        hours so far, never as a half-filled sum.
//
// Eight-hour periods are cut at 00:00, 08:00 and 16:00 UTC and days at 00:00
// UTC, as the venue cuts its candles. A period short of its hours is drawn
// only when it is the latest one; an older one that is short is the edge of
// what has been read, and the line stops there rather than draw a figure made
// of too few hours.
//
// THE TANDEM: a pick in the chart's timeframe box moves the funding view to
// the timeframe that goes with the candles (fundingFrameFor). A pick in the
// funding view's own row changes the funding view alone.

export const FUNDING_FRAMES = ["1h", "8h", "1d"] as const;
export type FundingFrame = (typeof FUNDING_FRAMES)[number];

/** The hours in one period. */
export const FUNDING_HOURS: Record<FundingFrame, number> = { "1h": 1, "8h": 8, "1d": 24 };

/** How many periods the view draws: the candles a chart shows at a time. */
export const FUNDING_PERIODS = 230;

/** The most hours one request for funding history covers. The venue returns
 *  at most 500 rows, the OLDEST first from the start asked for, so a longer
 *  stretch is asked for in pieces. */
export const FUNDING_WINDOW_HOURS = 480;

const HOUR_MS = 3_600_000;
/** The hour a payment belongs to, by number since 1970 (the venue stamps a
 *  payment a few milliseconds past its hour). */
export const fundingHour = (ms: number): number => Math.round(ms / HOUR_MS);

/** The funding timeframe that goes with one of the chart's own: 1h up to
 *  hourly candles (LIVE included), 8h for four-hour ones, 1d from daily up. */
export function fundingFrameFor(timeframe: string): FundingFrame {
  if (timeframe === "4h") return "8h";
  if (timeframe === "1d" || timeframe === "1w" || timeframe === "1M") return "1d";
  return "1h";
}

export interface FundingPeriod {
  /** The period's start, unix seconds. */
  time: number;
  /** The rate over the whole period, as a fraction. */
  rate: number;
  /** The hours of it that were read (fewer than the period's only for the
   *  latest one). */
  hours: number;
}

/** The latest `count` periods of `frame`, oldest first, from the hours held
 *  (`rates`: hour number → that hour's rate), as far back from `newest` as
 *  they run without a break. */
export function fundingPeriods(
  rates: ReadonlyMap<number, number>,
  newest: number,
  frame: FundingFrame,
  count = FUNDING_PERIODS
): FundingPeriod[] {
  const per = FUNDING_HOURS[frame];
  const out: FundingPeriod[] = [];
  let h = newest;
  while (out.length < count && rates.has(h)) {
    const key = Math.floor(h / per);
    let sum = 0;
    let n = 0;
    while (rates.has(h) && Math.floor(h / per) === key) {
      sum += rates.get(h) as number;
      n++;
      h--;
    }
    // Only the latest period may be short of its hours: it is still under way.
    if (n < per && out.length > 0) break;
    out.push({ time: key * per * 3600, rate: (sum / n) * per, hours: n });
  }
  return out.reverse();
}

/** The stretches of hours still to be read before `frame` has its `count`
 *  periods: the first break going back from `newest`, as [from, to] hour
 *  numbers of at most FUNDING_WINDOW_HOURS each, oldest first. Empty when
 *  every hour the periods need is held. */
export function missingFundingWindows(
  rates: ReadonlyMap<number, number>,
  newest: number,
  frame: FundingFrame,
  count = FUNDING_PERIODS
): [number, number][] {
  const per = FUNDING_HOURS[frame];
  const oldest = (Math.floor(newest / per) - (count - 1)) * per;
  let h = newest;
  while (rates.has(h)) h--;
  const to = h;
  if (to < oldest) return [];
  while (h > oldest && !rates.has(h - 1)) h--;
  const out: [number, number][] = [];
  for (let from = h; from <= to; from += FUNDING_WINDOW_HOURS) out.push([from, Math.min(to, from + FUNDING_WINDOW_HOURS - 1)]);
  return out;
}

/** What a period's rate comes to over a year, as a fraction. */
export const fundingApr = (rate: number, frame: FundingFrame): number => rate * (8760 / FUNDING_HOURS[frame]);

/** A rate as the view writes it: percent, the sign written out. */
export function fundingPct(rate: number, places = 4): string {
  const pct = rate * 100;
  return `${pct < 0 ? "−" : "+"}${Math.abs(pct).toFixed(places)}%`;
}
