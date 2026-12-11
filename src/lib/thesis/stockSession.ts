// When a stock market may end (thesis resolution spec, decision 5, a default
// the founder accepted on 2026-12-11): "Stock deadlines only inside the
// settlement feed's trading hours, from an exchange calendar with half-days
// and holidays: at least 15 minutes after the open, before the close."
//
// Why: the Chainlink equity feeds a stock market settles on write a round on
// a 0.5% move or every 24 hours, during US-equity hours only, and Pyth's core
// equity feeds (the cross-check) cover only 09:30–16:00 New York time on
// weekdays. A deadline outside that session has no fresh round until the next
// one, so the regular session, the hours both feeds write, is the window.
//
// Pure and client-safe: Intl with the zone name (never a fixed UTC offset, so
// daylight saving is the zone database's job). The calendar is NYSE's own
// (nyse.com/trade/hours-calendars, checked 2026-12-11). A date past
// NYSE_CALENDAR_LAST_DAY is refused rather than guessed at: extend the lists
// each year. Announced splits and ex-dates are NOT checked (no corporate-
// actions source is wired): the spec's "never across a split or ex-date"
// is still open.

export const STOCK_SESSION = {
  timeZone: "America/New_York",
  /** 09:30 */
  openMin: 9 * 60 + 30,
  /** 16:00 */
  closeMin: 16 * 60,
  /** 13:00 on an early-close day */
  earlyCloseMin: 13 * 60,
  /** "at least 15 minutes after the open" */
  openBufferMin: 15,
} as const;

export const NYSE_CALENDAR_CHECKED_ON = "2026-12-11";
/** The last day the lists below cover. */
export const NYSE_CALENDAR_LAST_DAY = "2027-12-31";

/** Full closures. */
export const NYSE_CLOSED: ReadonlySet<string> = new Set([
  // 2026
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
  "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  // 2027
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
  "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);

/** Early closes (13:00). */
export const NYSE_EARLY_CLOSE: ReadonlySet<string> = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

const MINUTE_MS = 60_000;

const NY = new Intl.DateTimeFormat("en-US", {
  timeZone: STOCK_SESSION.timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** An instant as New York sees it: its date ("2026-12-14") and minute of day. */
function newYork(ms: number): { ymd: string; minutes: number } {
  const parts = NY.formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { ymd: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The allowed minutes of a day, [start, end), or null when the market is
 *  closed that day (a weekend, a holiday, or a day the calendar does not
 *  cover yet). */
export function sessionMinutes(ymd: string): { start: number; end: number } | null {
  if (ymd > NYSE_CALENDAR_LAST_DAY || NYSE_CLOSED.has(ymd)) return null;
  const [y, m, d] = ymd.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (weekday === 0 || weekday === 6) return null;
  return {
    start: STOCK_SESSION.openMin + STOCK_SESSION.openBufferMin,
    end: NYSE_EARLY_CLOSE.has(ymd) ? STOCK_SESSION.earlyCloseMin : STOCK_SESSION.closeMin,
  };
}

/** The instant a New York wall-clock minute falls on (standard or daylight
 *  time, whichever the zone database says applies that day). */
function fromNewYork(ymd: string, minutes: number): number | null {
  const [y, m, d] = ymd.split("-").map(Number);
  for (const offsetHours of [5, 4]) {
    const ms = Date.UTC(y, m - 1, d, 0, minutes) + offsetHours * 3_600_000;
    const at = newYork(ms);
    if (at.ymd === ymd && at.minutes === minutes) return ms;
  }
  return null;
}

/** True when a stock market may end at this instant. */
export function inStockSession(ms: number): boolean {
  if (!Number.isFinite(ms)) return false;
  const at = newYork(ms);
  const s = sessionMinutes(at.ymd);
  return s != null && at.minutes >= s.start && at.minutes < s.end;
}

/** The first allowed minute at or after `ms`, or null within ten days. */
export function nextStockSessionMinute(ms: number): number | null {
  const t = Math.ceil(ms / MINUTE_MS) * MINUTE_MS;
  const at = newYork(t);
  for (let i = 0; i < 10; i++) {
    const day = addDays(at.ymd, i);
    const s = sessionMinutes(day);
    if (!s) continue;
    if (i === 0) {
      if (at.minutes < s.start) return fromNewYork(day, s.start);
      if (at.minutes < s.end) return t;
      continue;
    }
    return fromNewYork(day, s.start);
  }
  return null;
}

/** The last allowed minute at or before `ms`, or null within ten days. */
export function prevStockSessionMinute(ms: number): number | null {
  const t = Math.floor(ms / MINUTE_MS) * MINUTE_MS;
  const at = newYork(t);
  for (let i = 0; i < 10; i++) {
    const day = addDays(at.ymd, -i);
    const s = sessionMinutes(day);
    if (!s) continue;
    if (i === 0) {
      if (at.minutes >= s.end) return fromNewYork(day, s.end - 1);
      if (at.minutes >= s.start) return t;
      continue;
    }
    return fromNewYork(day, s.end - 1);
  }
  return null;
}
