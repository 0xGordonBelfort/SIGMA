// Runnable self-check for the macro module's pure parts:
//   npx tsx src/features/max-ai/macro/macro.check.ts
// It must never touch the network or import feed.ts (server-only).
import assert from "node:assert/strict";
import type { MacroEvent } from "../core/analysisTypes";
import {
  STATIC_FOMC,
  easternDayKey,
  easternToEpochMs,
  mergeFomc,
  parseFedCalendar,
  parseMixedNumber,
  parseTargetRange,
  toMarketEvents,
} from "./fomc";

const HOUR = 3_600_000;
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

check("Eastern time in EST: 2026-12-09 14:00 ET = 19:00 UTC", () => {
  assert.equal(easternToEpochMs(2026, 12, 9, 14, 0), Date.UTC(2026, 11, 9, 19, 0));
});

check("Eastern time in EDT: 2027-06-09 14:00 ET = 18:00 UTC", () => {
  assert.equal(easternToEpochMs(2027, 6, 9, 14, 0), Date.UTC(2027, 5, 9, 18, 0));
});

check("Eastern time on the DST change days themselves", () => {
  // 2027-03-14 clocks go forward at 02:00; 2027-11-07 they go back.
  assert.equal(easternToEpochMs(2027, 3, 14, 1, 30), Date.UTC(2027, 2, 14, 6, 30));
  assert.equal(easternToEpochMs(2027, 3, 14, 14, 0), Date.UTC(2027, 2, 14, 18, 0));
  assert.equal(easternToEpochMs(2027, 11, 7, 14, 0), Date.UTC(2027, 10, 7, 19, 0));
  assert.equal(easternDayKey(Date.UTC(2026, 11, 10, 3, 0)), "2026-12-09");
});

// Two real FOMC entries from calendar.json (verify-macro.md), one real
// minutes entry shape, and two that must be ignored.
const SAMPLE = {
  announcement: "",
  events: [
    {
      link: "https://www.federalreserve.gov/live-broadcast.htm",
      title: "FOMC Press Conference",
      time: "2:30 p.m.",
      month: "2026-12",
      days: "9",
      type: "FOMC",
    },
    {
      description: "&lt;p&gt;Two-day meeting, December 8 - 9&lt;/p&gt; &lt;p&gt;Press Conference&lt;/p&gt;",
      title: "FOMC Meeting",
      time: "2:00 p.m.",
      month: "2026-12",
      days: "9",
      type: "FOMC",
    },
    {
      description: "&lt;p&gt;Meeting of December 8 - 9, 2026&lt;/p&gt;",
      title: " FOMC Minutes",
      time: "2:00 p.m.",
      month: "2026-12",
      days: "30",
      type: "FOMC",
    },
    { title: "Speech - Governor", time: "10:00 a.m.", month: "2026-12", days: "2", type: "Speeches" },
    { title: "FOMC Meeting", month: "2026-12", days: "9", type: "FOMC" },
  ],
};

check("parseFedCalendar reads FOMC entries shaped like the real feed", () => {
  const events = parseFedCalendar(SAMPLE);
  assert.deepEqual(
    events.map((e) => [e.kind, e.impact, new Date(e.at).toISOString()]),
    [
      ["fomc-decision", "major", "2026-12-09T19:00:00.000Z"],
      ["fomc-press", "minor", "2026-12-09T19:30:00.000Z"],
      ["fomc-minutes", "minor", "2026-12-30T19:00:00.000Z"],
    ]
  );
  assert.equal(events[0].note, "Two-day meeting, December 8 - 9. Press Conference.");
  assert.equal(events[0].id, "fomc-decision:2026-12-09");
  assert.equal(events[0].source, "federalreserve.gov");
});

check("parseFedCalendar returns nothing for junk", () => {
  assert.deepEqual(parseFedCalendar(null), []);
  assert.deepEqual(parseFedCalendar("x"), []);
  assert.deepEqual(parseFedCalendar({ events: "no" }), []);
  assert.deepEqual(parseFedCalendar({ events: [{ type: "FOMC", month: "2026-02", days: "31", time: "2:00 p.m." }] }), []);
});

check("toMarketEvents: a decision 14h away is major with inHours 14; past dropped", () => {
  const now = Date.UTC(2026, 11, 9, 5, 0);
  const past: MacroEvent = { ...STATIC_FOMC[0], id: "past", at: now - HOUR };
  const out = toMarketEvents([past, ...parseFedCalendar(SAMPLE)], now);
  assert.deepEqual(out[0], { label: "FOMC decision", inHours: 14, impact: "major" });
  assert.equal(out.length, 3);
  assert.ok(out.every((e) => e.inHours > 0));
  // 14h30m rounds to a whole number of hours.
  // Hours stay fractional so the 24-hour window is compared exactly.
  assert.ok(Number.isFinite(out[1].inHours));
});

check("mergeFomc prefers the live feed and de-duplicates by day and kind", () => {
  const parsed = parseFedCalendar(SAMPLE);
  const merged = mergeFomc(parsed, STATIC_FOMC);
  const keys = merged.map((e) => `${e.kind}:${easternDayKey(e.at)}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(merged.length, STATIC_FOMC.length);
  // The December decision kept is the live one (its note is the feed's).
  assert.equal(merged[0].note, "Two-day meeting, December 8 - 9. Press Conference.");
  assert.deepEqual(mergeFomc([], STATIC_FOMC), STATIC_FOMC);
  for (let i = 1; i < merged.length; i += 1) assert.ok(merged[i].at >= merged[i - 1].at);
});

check("parseFedCalendar drops an hour outside the 12-hour clock", () => {
  const at = (time: string) =>
    parseFedCalendar({ events: [{ title: "FOMC Meeting", time, month: "2027-04", days: "28", type: "FOMC" }] }).map(
      (e) => new Date(e.at).toISOString()
    );
  assert.deepEqual(at("25:00 p.m."), []);
  assert.deepEqual(at("13:00 p.m."), []);
  assert.deepEqual(at("0:30 p.m."), []);
  assert.deepEqual(at("12:30 p.m."), ["2027-04-28T16:30:00.000Z"]);
  assert.deepEqual(at("12:15 a.m."), ["2027-04-28T04:15:00.000Z"]);
});

check("mergeFomc: a live date that moved replaces the static row, no phantom", () => {
  const live = (month: string, days: string) =>
    parseFedCalendar({ events: [{ title: "FOMC Meeting", time: "2:00 p.m.", month, days, type: "FOMC" }] });
  const decisionsIn = (events: MacroEvent[], from: string, to: string) =>
    events.filter((e) => e.kind === "fomc-decision" && e.id >= `fomc-decision:${from}` && e.id <= `fomc-decision:${to}`).map((e) => e.id);

  // Moved by a day inside the month.
  assert.deepEqual(decisionsIn(mergeFomc(live("2027-01", "27-28"), STATIC_FOMC), "2027-01-01", "2027-02-28"), [
    "fomc-decision:2027-01-28",
  ]);
  // Moved across a month boundary (static is April 28).
  assert.deepEqual(decisionsIn(mergeFomc(live("2027-05", "4-5"), STATIC_FOMC), "2027-04-01", "2027-05-31"), [
    "fomc-decision:2027-05-05",
  ]);
  // A static row inside the span the live feed covers is the feed's to state.
  const spanned = mergeFomc([...live("2027-01", "27"), ...live("2027-04", "28")], STATIC_FOMC);
  assert.deepEqual(decisionsIn(spanned, "2027-01-01", "2027-04-30"), ["fomc-decision:2027-01-27", "fomc-decision:2027-04-28"]);
  // Static rows past the live span survive, and so do other kinds.
  assert.ok(spanned.some((e) => e.id === "fomc-decision:2027-06-09"));
  assert.ok(spanned.some((e) => e.id === "fomc-minutes:2026-12-30"));
});

check("parseTargetRange reads every wording the Fed uses, and nothing else", () => {
  const s = (tail: string) => `<p>the Committee decided to ${tail} percent.</p>`;
  const t = "the target range for the federal funds rate";
  assert.deepEqual(parseTargetRange(s(`maintain ${t} at 3-3/4 to 4`)), { lo: 3.75, hi: 4 });
  assert.deepEqual(parseTargetRange(s(`lower ${t} by 1/4 percentage point to 4 to 4-1/4`)), { lo: 4, hi: 4.25 });
  assert.deepEqual(parseTargetRange(s(`lower ${t} by 1/2 percentage point to 4-3/4 to 5`)), { lo: 4.75, hi: 5 });
  // No "by" clause: the 2022-2023 hikes and the March 2020 cut.
  assert.deepEqual(parseTargetRange(s(`raise ${t} to 5-1/4 to 5-1/2`)), { lo: 5.25, hi: 5.5 });
  assert.deepEqual(parseTargetRange(s(`raise ${t} to 3 to 3-1/4`)), { lo: 3, hi: 3.25 });
  assert.deepEqual(parseTargetRange(s(`lower ${t} to 0 to 1/4`)), { lo: 0, hi: 0.25 });
  // Not a quarter point wide, or no range at all: null, never a guess.
  assert.equal(parseTargetRange(s(`raise ${t} to 3 to 4`)), null);
  assert.equal(parseTargetRange(s(`raise ${t} to 5-1/4`)), null);
  assert.equal(parseTargetRange("<p>No rate sentence here.</p>"), null);
  assert.equal(parseMixedNumber("3-3/4"), 3.75);
  assert.equal(parseMixedNumber("1/0"), null);
});

check("STATIC_FOMC: one 2026 decision, seven 2027 decisions, no October 2027", () => {
  const decisions = STATIC_FOMC.filter((e) => e.kind === "fomc-decision").map((e) => easternDayKey(e.at));
  assert.deepEqual(decisions, [
    "2026-12-09",
    "2027-01-27",
    "2027-03-17",
    "2027-04-28",
    "2027-06-09",
    "2027-07-28",
    "2027-09-15",
    "2027-11-17",
  ]);
  assert.ok(STATIC_FOMC.every((e) => !/Economic Projections/.test(e.note ?? "") || e.at < Date.UTC(2027, 0, 1)));
});

console.log(`\n${passed} checks passed`);
