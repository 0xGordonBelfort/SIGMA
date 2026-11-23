// The chart's time-axis labels (founder, 2026-11-23, with the liquidation
// heatmap): hours read "9 AM", "12 PM", "3 PM"; a new day reads "23 Nov"; a
// new month "Nov"; a new year "2026". Only the TEXT of the labels: where the
// chart puts a tick, its spacing, font and colour are the chart's own and
// unchanged.
//
// ONE CLOCK, UTC, for every tick and the crosshair. The library places its
// ticks on UTC boundaries and the venue stamps daily candles at 00:00 UTC; a
// second clock (local hours beside UTC days) misdated candles by up to a day
// — a New York reader saw a 23 Nov daily candle as "22 Nov, 7:00 PM". The
// candles themselves were always UTC; this only names them.
//
// Pure: `timeZone` is a parameter (default UTC) so the check can pin one.

/** lightweight-charts' TickMarkType, by value (v4): Year, Month, DayOfMonth,
 *  Time, TimeWithSeconds. Kept here so this file imports nothing. */
export const TICK = { Year: 0, Month: 1, DayOfMonth: 2, Time: 3, TimeWithSeconds: 4 } as const;

const parts = (seconds: number, timeZone: string | undefined, opts: Intl.DateTimeFormatOptions) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, ...opts }).formatToParts(new Date(seconds * 1000)).map((p) => [p.type, p.value])
  ) as Record<string, string>;

/** "9 AM", or "9:30 AM" when the tick is not on the hour. */
export function hourLabel(seconds: number, timeZone = "UTC"): string {
  const p = parts(seconds, timeZone, { hour: "numeric", minute: "2-digit", hour12: true });
  return `${p.hour}${p.minute && p.minute !== "00" ? `:${p.minute}` : ""} ${(p.dayPeriod ?? "").toUpperCase()}`.trim();
}

/** The axis label for one tick; null for a time the chart gives in another
 *  form (a business day or a string), which then keeps the chart's own. */
export function axisTickLabel(time: unknown, type: number, timeZone = "UTC"): string | null {
  if (typeof time !== "number" || !Number.isFinite(time)) return null;
  switch (type) {
    case TICK.Year:
      return parts(time, timeZone, { year: "numeric" }).year ?? null;
    case TICK.Month:
      return parts(time, timeZone, { month: "short" }).month ?? null;
    case TICK.DayOfMonth: {
      const p = parts(time, timeZone, { day: "numeric", month: "short" });
      return `${p.day} ${p.month}`;
    }
    case TICK.Time:
    case TICK.TimeWithSeconds:
      return hourLabel(time, timeZone);
    default:
      return null;
  }
}

/** The crosshair's time label on the same clock: "23 Nov 2026, 9:00 AM". */
export function crosshairTimeLabel(time: unknown, timeZone = "UTC"): string {
  if (typeof time !== "number" || !Number.isFinite(time)) return String(time ?? "");
  const p = parts(time, timeZone, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${(p.dayPeriod ?? "").toUpperCase()}`;
}

// ── What the chart is handed ────────────────────────────────────────────────
// The library calls a tick formatter with (time, type, LOCALE): the third
// argument is never a time zone, so these take only what they use. A
// formatter that throws stops the chart drawing at all (candles, axes and
// all), so any failure falls back to the chart's own label.

/** timeScale.tickMarkFormatter */
export function chartTickMarkFormatter(time: unknown, type: number): string | null {
  try {
    return axisTickLabel(time, type);
  } catch {
    return null;
  }
}

/** localization.timeFormatter (the crosshair's time label) */
export function chartTimeFormatter(time: unknown): string {
  try {
    return crosshairTimeLabel(time);
  } catch {
    return String(time ?? "");
  }
}
