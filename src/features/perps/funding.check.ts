// Self-check for the funding view's arithmetic (funding.ts). Pure, reads
// nothing. Run:
//   npx tsx src/features/perps/funding.check.ts
import {
  FUNDING_WINDOW_HOURS,
  fundingApr,
  fundingFrameFor,
  fundingHour,
  fundingPct,
  fundingPeriods,
  missingFundingWindows,
} from "./funding";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const near = (a: number, b: number) => Math.abs(a - b) < 1e-12;

/** Hours `from`..`to` (hour numbers), each at `rate(h)`. */
const hours = (from: number, to: number, rate: (h: number) => number = () => 0.0000125) => {
  const m = new Map<number, number>();
  for (let h = from; h <= to; h++) m.set(h, rate(h));
  return m;
};

// The tandem with the chart's own timeframe.
eq(
  "the funding timeframe that goes with each of the chart's",
  ["1m", "5m", "15m", "1h", "LIVE", "4h", "1d", "1w", "1M"].map(fundingFrameFor),
  ["1h", "1h", "1h", "1h", "1h", "8h", "1d", "1d", "1d"]
);
eq("a payment a few ms past the hour is that hour's", fundingHour(499_029 * 3_600_000 + 65), 499_029);

// 1h: the hours as they were paid.
{
  const m = hours(1000, 1239, (h) => h / 1e6);
  const p = fundingPeriods(m, 1239, "1h");
  eq("1h: 230 periods, the latest last", [p.length, p[0].time, p[229].time, p[229].rate], [230, 1010 * 3600, 1239 * 3600, 1239 / 1e6]);
}

// 8h: a finished period is the sum of its hours; the latest reads at its pace.
{
  const end = 8 * 100 + 5; // six hours into a period
  const m = hours(8 * 90, end, () => 0.0000125);
  const p = fundingPeriods(m, end, "8h");
  eq("8h: periods cut every eight hours", [p.length, p[0].time, p[p.length - 1].time], [11, 8 * 90 * 3600, 8 * 100 * 3600]);
  eq("8h: a finished period is eight hours' funding", near(p[0].rate, 0.0001), true);
  eq("8h: the period under way reads at the pace of its hours", [near(p[10].rate, 0.0001), p[10].hours], [true, 6]);
}

// 1d: an older period short of its hours is the edge of what was read.
{
  const end = 24 * 50 + 11;
  const m = hours(24 * 47 + 5, end); // day 47 has only 19 of its hours
  const p = fundingPeriods(m, end, "1d");
  eq("1d: the short day at the edge is left out", [p.length, p[0].time], [3, 24 * 48 * 3600]);
  eq("1d: a day at the base rate", near(p[0].rate, 0.0003), true);
}

// A break in the hours stops the line there.
{
  const m = hours(1000, 1100);
  for (const h of [1050, 1051]) m.delete(h);
  eq("a break stops the periods", fundingPeriods(m, 1100, "1h").length, 49);
  eq("the break is what is still to read", missingFundingWindows(m, 1100, "1h", 60), [[1050, 1051]]);
}

// What is still to be read.
{
  const m = hours(5000, 5230);
  eq("1h with its hours held: nothing to read", missingFundingWindows(m, 5230, "1h"), []);
  const w = missingFundingWindows(m, 5230, "8h");
  const oldest = (Math.floor(5230 / 8) - 229) * 8;
  eq("8h: from the oldest period's first hour up to the hours held", [w[0][0], w[w.length - 1][1]], [oldest, 4999]);
  eq("each request is at most a window", w.every(([a, b]) => b - a + 1 <= FUNDING_WINDOW_HOURS && b >= a), true);
  eq("the windows meet end to end", w.every(([a], i) => i === 0 || a === w[i - 1][1] + 1), true);
  // 229 whole days and the 15 hours of the day under way, less the 231 held: 5,280 hours.
  eq("1d from a fresh start: eleven more requests", missingFundingWindows(hours(240_000, 240_230), 240_230, "1d").length, 11);
  // Older hours already held (a second market's worth is never mixed in:
  // the caller keeps one map per market) end the stretch to read.
  const held = hours(5000, 5230);
  for (let h = 4000; h <= 4899; h++) held.set(h, 0.00001);
  eq("only the break is read, not what lies beyond it", missingFundingWindows(held, 5230, "8h"), [[4900, 4999]]);
}

eq("APR of an hour at the base rate", fundingApr(0.0000125, "1h").toFixed(4), "0.1095");
eq("APR of the same pace over a day", fundingApr(0.0003, "1d").toFixed(4), "0.1095");
eq("a rate as written", [fundingPct(0.0000125), fundingPct(-0.00012345), fundingPct(0.1095, 2)], ["+0.0013%", "−0.0123%", "+10.95%"]);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
