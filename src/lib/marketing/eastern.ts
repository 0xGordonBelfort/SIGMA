// Eastern-time gate for the daily X poll.
//
// PURE: Intl only, no Date.now() — every function takes the instant so the
// verify gate can pin the DST boundaries (2026-03-08, 2026-11-01) and the cron
// route can pass the request time.
//
// WHY WALL-CLOCK AND NOT A UTC HOUR
// The product promise is "refreshes at 7 PM Eastern", every day, all year,
// and since 2026-10-02 the day's poll continues hourly through 11 PM while
// accounts are still unread (spec §11.5). Vercel cron is UTC-only, so
// vercel.json fires the route at SIX slots — 23:00Z and 00:00Z through
// 04:00Z — which is every UTC hour that is 7–11 PM in New York under either
// offset (EDT: 23,0,1,2,3 · EST: 0,1,2,3,4). The route keeps the invocations
// that are actually 7–11 PM in New York and answers the rest with a no-op;
// 23:00Z in winter is 6 PM and 04:00Z in summer is midnight. This file is
// that decision.

import { POLL_HOUR_EASTERN, POLL_LAST_HOUR_EASTERN } from "@/lib/marketing/constants";

const TIME_ZONE = "America/New_York";

// One formatter per process: Intl.DateTimeFormat construction is the expensive
// part (locale data load), formatting is cheap.
const HOUR_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "numeric",
  hour12: false,
});

const PARTS_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** The hour (0–23) in New York at `date`. `hour12: false` yields "24" for
 *  midnight in some engines; normalised to 0 so `=== 19` is the only check
 *  callers ever need. */
export function easternHour(date: Date): number {
  return Number(HOUR_FMT.format(date)) % 24;
}

/** True during the 7 PM hour in New York — the day's START. The cron fires on
 *  the hour, so a whole-hour window tolerates scheduler drift without a second
 *  start: the UTC cron slots are an hour apart and only one can land inside it. */
export function isSevenPmEastern(date: Date): boolean {
  return easternHour(date) === POLL_HOUR_EASTERN;
}

/** True during any hour the poll may run in New York: the 7 PM start or a
 *  continuation hour through 11 PM. The route decides between the two with
 *  isSevenPmEastern; this is the outer gate that costs no database read. */
export function isPollHourEastern(date: Date): boolean {
  const h = easternHour(date);
  return h >= POLL_HOUR_EASTERN && h <= POLL_LAST_HOUR_EASTERN;
}

export interface EasternParts {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** New York wall-clock components of `date`. */
export function easternParts(date: Date): EasternParts {
  const out: Record<string, number> = {};
  for (const p of PARTS_FMT.formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out.year ?? 0,
    month: out.month ?? 0,
    day: out.day ?? 0,
    hour: (out.hour ?? 0) % 24,
    minute: out.minute ?? 0,
    second: out.second ?? 0,
  };
}

/** "YYYY-MM-DD" of the New York calendar day containing `date` — the natural
 *  idempotency key for "did today's poll already run". */
export function easternDateKey(date: Date): string {
  const p = easternParts(date);
  const mm = String(p.month).padStart(2, "0");
  const dd = String(p.day).padStart(2, "0");
  return `${p.year}-${mm}-${dd}`;
}

/** UTC offset of New York at `date`, in ms (negative: EST −5h, EDT −4h).
 *  Derived from the formatter rather than a table so a future rule change in
 *  the tz database is picked up by the runtime, not by us. */
function easternOffsetMs(date: Date): number {
  const p = easternParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // Drop sub-second ms: the formatter has no millisecond field.
  const truncated = date.getTime() - (date.getTime() % 1000);
  return asUtc - truncated;
}

/** The instant that is `hour`:00:00 in New York on the New York calendar day
 *  (y, m, d). The offset is sampled at a first guess, then re-sampled at the
 *  guess itself so a day that crosses a DST switch resolves to the correct
 *  offset — transitions happen at 02:00 local, never at 19:00, so two passes
 *  always converge. */
function easternWallClockToInstant(year: number, month: number, day: number, hour: number): Date {
  const wall = Date.UTC(year, month - 1, day, hour, 0, 0);
  let guess = new Date(wall - easternOffsetMs(new Date(wall)));
  guess = new Date(wall - easternOffsetMs(guess));
  return guess;
}

/**
 * 7:00:00 PM New York on the New York calendar day that contains `date` —
 * the instant the day's poll started (or will start, before 7 PM). An
 * account is "read today" when its lastPolledAt is at or after this, so the
 * continuation hours and the end-of-run recount both filter on it; a 10:30 PM
 * run and a 7:05 PM run on the same New York day agree on the same instant,
 * and midnight UTC never splits a day in two.
 */
export function todaysPollStart(date: Date): Date {
  const p = easternParts(date);
  return easternWallClockToInstant(p.year, p.month, p.day, POLL_HOUR_EASTERN);
}

/**
 * The next 7:00 PM New York strictly after `date` — the leaderboard's
 * "refreshes at" line. If it is 7 PM Eastern right now (any minute of the
 * hour) the answer is tomorrow's, because today's run is already under way.
 * The continuation hours finish the same day's read; the next START is still
 * tomorrow's 7 PM, so this line needs no change for them.
 */
export function nextSevenPmEastern(date: Date): Date {
  const p = easternParts(date);
  const today = easternWallClockToInstant(p.year, p.month, p.day, POLL_HOUR_EASTERN);
  if (today.getTime() > date.getTime()) return today;
  // Date.UTC normalises day overflow (e.g. the 32nd → next month), so the
  // calendar arithmetic is free.
  return easternWallClockToInstant(p.year, p.month, p.day + 1, POLL_HOUR_EASTERN);
}
