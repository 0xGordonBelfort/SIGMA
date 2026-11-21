// FOMC schedule for the macro panel: a small static list of Fed-verified
// dates, a parser for the Fed's own calendar.json, and the mapping into the
// risk check's MarketEvent. Pure — no fetch, no clock of its own, no React.
// It must never hold a date that was not read from a federalreserve.gov page,
// never hardcode a UTC offset for Eastern time, and never hold a policy rate
// (it only carries the parser that reads one out of the Fed's own statement).
import type { MacroEvent, MacroEventKind } from "../core/analysisTypes";
import type { MarketEvent } from "../core/riskCheck";

const HOUR_MS = 3_600_000;
const FED = "federalreserve.gov";

// One formatter, reused: constructing Intl.DateTimeFormat is the slow part.
const ET_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function etFields(utcMs: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of ET_PARTS.formatToParts(new Date(utcMs))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return out;
}

/** How far New York's wall clock is from UTC at that instant, in ms (negative). */
function etOffsetMs(utcMs: number): number {
  const f = etFields(utcMs);
  const wall = Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second);
  return wall - Math.floor(utcMs / 1000) * 1000;
}

/** An Eastern wall-clock time as epoch ms. `month` is 1-12. The zone rules
 *  come from Intl, so EST and EDT are both right without a table here. */
export function easternToEpochMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): number {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  // The offset depends on the instant, which is what is being solved for.
  // Guess with the offset at the wall time read as UTC, then correct once:
  // the second pass only differs within a few hours of a DST change.
  const first = wallAsUtc - etOffsetMs(wallAsUtc);
  return wallAsUtc - etOffsetMs(first);
}

/** The Eastern calendar day an instant falls on, "YYYY-MM-DD". */
export function easternDayKey(at: number): string {
  const f = etFields(at);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${f.year}-${p(f.month)}-${p(f.day)}`;
}

const TITLE: Record<MacroEventKind, string> = {
  "fomc-decision": "FOMC decision",
  "fomc-press": "FOMC press conference",
  "fomc-minutes": "FOMC minutes",
  other: "Federal Reserve event",
};

function event(kind: MacroEventKind, at: number, note?: string, title?: string): MacroEvent {
  return {
    id: `${kind}:${easternDayKey(at)}`,
    title: title ?? TITLE[kind],
    at,
    kind,
    impact: kind === "fomc-decision" ? "major" : "minor",
    source: FED,
    ...(note ? { note } : {}),
  };
}

const TENTATIVE =
  "Date tentative until the Fed confirms it at the preceding meeting. 2:00 p.m. Eastern is the usual release time.";

/** Statement at 2:00 p.m. Eastern on the meeting's second day. */
const decision = (y: number, m: number, d: number, note: string) =>
  event("fomc-decision", easternToEpochMs(y, m, d, 14, 0), note);

/** The fallback when calendar.json cannot be read, and the only source for
 *  2027 (calendar.json stops at December 2026). Verified 2026-11-20 against
 *  the Fed's own pages; nothing here is inferred from a "usual" pattern
 *  except the 2:00 p.m. time on the 2027 rows, which the note says.
 *
 *  Deliberately absent:
 *  - October 26-27 2027. The Fed's 2026-11-12 release says that meeting is a
 *    monetary policy strategy meeting with NO policy decision.
 *  - Any Summary of Economic Projections flag for 2027: the calendar page
 *    carries no asterisks for that year.
 *  - Press conferences and minutes for 2027: not published yet. */
export const STATIC_FOMC: MacroEvent[] = [
  // https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm — "December 8-9*"
  // (* = Summary of Economic Projections). verified 2026-11-20
  decision(2026, 12, 9, "Two-day meeting, December 8-9. Includes a Summary of Economic Projections."),
  // https://www.federalreserve.gov/json/calendar.json — "FOMC Press Conference",
  // 2:30 p.m., 2026-12-09. verified 2026-11-20
  event("fomc-press", easternToEpochMs(2026, 12, 9, 14, 30)),
  // https://www.federalreserve.gov/json/calendar.json — "FOMC Minutes" of the
  // December 8-9 meeting, 2:00 p.m., 2026-12-30. verified 2026-11-20
  event("fomc-minutes", easternToEpochMs(2026, 12, 30, 14, 0), "Minutes of the December 8-9 meeting."),

  // 2027 decision meetings, all from
  // https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm and confirmed by
  // https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm
  // ("policy decision as usual on the second day of each meeting, except the
  // October 26-27 meeting"). verified 2026-11-20
  decision(2027, 1, 27, `Two-day meeting, January 26-27. ${TENTATIVE}`),
  decision(2027, 3, 17, `Two-day meeting, March 16-17. ${TENTATIVE}`),
  decision(2027, 4, 28, `Two-day meeting, April 27-28. ${TENTATIVE}`),
  decision(2027, 6, 9, `Two-day meeting, June 8-9. ${TENTATIVE}`),
  decision(2027, 7, 28, `Two-day meeting, July 27-28. ${TENTATIVE}`),
  decision(2027, 9, 15, `Two-day meeting, September 14-15. ${TENTATIVE}`),
  decision(2027, 11, 17, `Two-day meeting, November 16-17. ${TENTATIVE}`),
];

/** calendar.json descriptions are HTML with the markup entity-escaped. */
function plainText(html: string): string {
  const decoded = html
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
  return decoded
    .replace(/<\/p>|<br\s*\/?>/gi, ". ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/(\s*\.)+/g, ".")
    .replace(/\s+([.,])/g, "$1")
    .trim();
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Reads the FOMC entries out of the Fed's calendar.json
 *  (`{ events: [{ title, type, month: "YYYY-MM", days: "9", time: "2:00 p.m.",
 *  description? }] }`, times Eastern). An entry with no readable date or time
 *  is dropped rather than given a default: a guessed time would be invented. */
export function parseFedCalendar(json: unknown): MacroEvent[] {
  if (typeof json !== "object" || json === null) return [];
  const list = (json as { events?: unknown }).events;
  if (!Array.isArray(list)) return [];

  const out: MacroEvent[] = [];
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const e = raw as Record<string, unknown>;
    if (str(e.type) !== "FOMC") continue;

    const month = /^(\d{4})-(\d{1,2})$/.exec(str(e.month)?.trim() ?? "");
    // A multi-day entry ("8-9") lands on its LAST day: the decision is
    // announced on the meeting's final day.
    const day = /(\d{1,2})\D*$/.exec(str(e.days) ?? "");
    const time = /(\d{1,2}):(\d{2})\s*([ap])\.?\s*m/i.exec(str(e.time) ?? "");
    if (!month || !day || !time) continue;

    const y = Number(month[1]);
    const mo = Number(month[2]);
    const d = Number(day[1]);
    const hr = Number(time[1]);
    const mi = Number(time[2]);
    // A 12-hour clock reading outside 1..12 is unreadable, not "close enough".
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || hr < 1 || hr > 12 || mi > 59) continue;
    let h = hr % 12;
    if (time[3].toLowerCase() === "p") h += 12;

    const at = easternToEpochMs(y, mo, d, h, mi);
    // Rejects a day the month does not have (it would roll into the next).
    if (easternDayKey(at) !== `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`) continue;

    // Titles vary in case and carry stray spaces ("FOMC meeting", " FOMC Minutes").
    const title = (str(e.title) ?? "").trim();
    const t = title.toLowerCase();
    const note = plainText(str(e.description) ?? "") || undefined;

    let kind: MacroEventKind;
    if (t.includes("press conference")) kind = "fomc-press";
    else if (t.includes("minutes")) kind = "fomc-minutes";
    // A strategy meeting announces no decision, so it is not a major event.
    else if (t.includes("meeting") && !/strategy/i.test(`${t} ${note ?? ""}`)) kind = "fomc-decision";
    else kind = "other";

    out.push(event(kind, at, note, kind === "other" ? title || undefined : undefined));
  }
  return out.sort((a, b) => a.at - b.at);
}

/** "3-3/4" → 3.75, "4" → 4, "1/4" → 0.25. null when it is not that shape. */
export function parseMixedNumber(s: string): number | null {
  const m = /^(?:(\d+)(?:-(\d+)\/(\d+))?|(\d+)\/(\d+))$/.exec(s.trim());
  if (!m) return null;
  if (m[4]) return Number(m[5]) > 0 ? Number(m[4]) / Number(m[5]) : null;
  const whole = Number(m[1]);
  if (!m[2]) return whole;
  return Number(m[3]) > 0 ? whole + Number(m[2]) / Number(m[3]) : null;
}

/** The target range out of an FOMC statement's own sentence, or null. Covers
 *  "maintain … at 3-3/4 to 4 percent", "lower/raise … by 1/4 percentage point
 *  to 3-1/2 to 3-3/4 percent", and the same without the "by" clause ("raise …
 *  to 5-1/4 to 5-1/2 percent", the 2022-2023 wording). Lives here, not in
 *  feed.ts, so the self-check can run it without the server-only import. */
export function parseTargetRange(statementHtml: string): { lo: number; hi: number } | null {
  const text = statementHtml.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  const m =
    /target range for the federal funds rate (?:at|(?:by [\d\-/]+ percentage points? )?to) ([\d\-/]+) to ([\d\-/]+) percent/i.exec(
      text
    );
  if (!m) return null;
  const lo = parseMixedNumber(m[1]);
  const hi = parseMixedNumber(m[2]);
  // The range has been a quarter point wide since 2008. Anything else means
  // the sentence was misread, and no rate is better than a wrong one.
  if (lo === null || hi === null || lo < 0 || hi > 25 || Math.abs(hi - lo - 0.25) > 1e-9) return null;
  return { lo, hi };
}

// Scheduled FOMC meetings (and their minutes) are never closer together than
// about five weeks, so two same-kind events inside this window are one event.
const SAME_EVENT_MS = 10 * 24 * HOUR_MS;

/** Live feed first, static list for whatever the feed does not carry, one
 *  entry per Eastern day and kind, soonest first.
 *
 *  A static row is dropped when the live feed speaks for it: either a live
 *  event of the same kind sits within ten days (the Fed moved the date), or
 *  the row falls inside the span the live feed already covers for that kind
 *  (the Fed dropped or reclassified it). Matching on the exact day alone would
 *  leave the stale static row standing next to the live one as a phantom
 *  major event, and the risk check fails a ticket on those. */
export function mergeFomc(parsed: MacroEvent[], staticList: MacroEvent[]): MacroEvent[] {
  const byKey = new Map<string, MacroEvent>();
  const span = new Map<MacroEventKind, { from: number; to: number }>();
  for (const e of parsed) {
    const key = `${e.kind}:${easternDayKey(e.at)}`;
    if (!byKey.has(key)) byKey.set(key, e);
    const s = span.get(e.kind);
    span.set(e.kind, s ? { from: Math.min(s.from, e.at), to: Math.max(s.to, e.at) } : { from: e.at, to: e.at });
  }
  for (const e of staticList) {
    const s = span.get(e.kind);
    if (s && e.at >= s.from - SAME_EVENT_MS && e.at <= s.to + SAME_EVENT_MS) continue;
    const key = `${e.kind}:${easternDayKey(e.at)}`;
    if (!byKey.has(key)) byKey.set(key, e);
  }
  return [...byKey.values()].sort((a, b) => a.at - b.at);
}

/** Upcoming events in the shape the risk check reads. Past events are dropped. */
export function toMarketEvents(events: MacroEvent[], now: number): MarketEvent[] {
  return events
    .filter((e) => e.at > now)
    .sort((a, b) => a.at - b.at)
    .map((e) => ({
      label: e.title,
      // Fractional on purpose: the 24-hour window is compared exactly, and
      // the check formats the figure for display itself.
      inHours: (e.at - now) / HOUR_MS,
      impact: e.impact,
    }));
}
