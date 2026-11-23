// Self-check for the chart's time-axis labels (chartTime.ts). Pure. Run:
//   npx tsx src/features/max-ai/standalone/chartTime.check.ts
import assert from "node:assert/strict";
import { TICK, axisTickLabel, chartTickMarkFormatter, chartTimeFormatter, crosshairTimeLabel, hourLabel } from "./chartTime";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

// 2026-11-23 09:00:00 UTC
const NINE = Date.UTC(2026, 10, 23, 9, 0, 0) / 1000;
const Z = "UTC";

check("hours read 9 AM, 12 PM, 3 PM, 12 AM", () => {
  assert.equal(hourLabel(NINE, Z), "9 AM");
  assert.equal(hourLabel(NINE + 3 * 3600, Z), "12 PM");
  assert.equal(hourLabel(NINE + 6 * 3600, Z), "3 PM");
  assert.equal(hourLabel(NINE + 15 * 3600, Z), "12 AM");
  assert.equal(hourLabel(NINE + 30 * 60, Z), "9:30 AM");
});

check("tick kinds: day, month, year, time", () => {
  assert.equal(axisTickLabel(NINE - 9 * 3600, TICK.DayOfMonth, Z), "23 Nov");
  assert.equal(axisTickLabel(NINE, TICK.Month, Z), "Nov");
  assert.equal(axisTickLabel(NINE, TICK.Year, Z), "2026");
  assert.equal(axisTickLabel(NINE, TICK.Time, Z), "9 AM");
  assert.equal(axisTickLabel(NINE, TICK.TimeWithSeconds, Z), "9 AM");
});

check("one clock (UTC by default): a daily candle's tick and crosshair agree", () => {
  const MID = Date.UTC(2026, 10, 23) / 1000;
  assert.equal(axisTickLabel(MID, TICK.DayOfMonth), "23 Nov");
  assert.equal(crosshairTimeLabel(MID), "23 Nov 2026, 12:00 AM");
  assert.equal(axisTickLabel(MID + 3 * 3600, TICK.Time), "3 AM");
  assert.equal(axisTickLabel(Date.UTC(2026, 11, 1) / 1000, TICK.Month), "Dec");
  assert.equal(axisTickLabel(Date.UTC(2027, 0, 1) / 1000, TICK.Year), "2027");
});

check("a business day or string keeps the chart's own label", () => {
  assert.equal(axisTickLabel({ year: 2026, month: 11, day: 23 }, TICK.DayOfMonth, Z), null);
  assert.equal(axisTickLabel("2026-11-23", TICK.DayOfMonth, Z), null);
  assert.equal(axisTickLabel(Number.NaN, TICK.Time, Z), null);
  assert.equal(axisTickLabel(NINE, 99, Z), null);
});

check("crosshair on the same clock", () => {
  assert.equal(crosshairTimeLabel(NINE, Z), "23 Nov 2026, 9:00 AM");
  assert.equal(crosshairTimeLabel(NINE + 6 * 3600 + 15 * 60, Z), "23 Nov 2026, 3:15 PM");
});

check("what the chart is handed: the library's locale argument is ignored, and nothing throws", () => {
  const call = chartTickMarkFormatter as unknown as (t: unknown, k: number, locale: string) => string | null;
  assert.equal(typeof call(NINE, TICK.Time, "en-US"), "string");
  assert.equal(call("2026-11-23", TICK.DayOfMonth, "en-US"), null);
  assert.equal(typeof chartTimeFormatter(NINE), "string");
  assert.equal(chartTimeFormatter("2026-11-23"), "2026-11-23");
});

console.log(`\n${passed} chart time checks passed`);
