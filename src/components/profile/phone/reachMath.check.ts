// Self-check for the profile's Reach page (reachMath.ts).
// Run:
//   npx tsx src/components/profile/phone/reachMath.check.ts
// Pure: fetches nothing, stores nothing.
import { REACH_RANGES, REACH_STEPS, allSteps, barDates, change, cubeGrid, litCubes, reachFrom, sampleReach, scaleOf, stepsOf } from "./reachMath";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 26, 2, 0).getTime();

// ── The bars ────────────────────────────────────────────────────────────────
check("a day is hours, a week and a month are days", REACH_STEPS["24h"].count === 24 && REACH_STEPS["7d"].count === 7 && REACH_STEPS["30d"].count === 30, REACH_STEPS);
check("All is cut by how old the account is, and never into slivers", [1, 20, 90, 400, 1000, 3000].every((d) => { const s = allSteps(NOW - d * DAY, NOW); return s.count <= 36 && s.count * s.stepMs >= d * DAY; }), [1, 20, 90, 400, 1000, 3000].map((d) => allSteps(NOW - d * DAY, NOW).count));
check("the scale: five whole numbers down to nought, the top one over the tallest bar", [[0], [3], [17], [260], [4321]].every((b) => { const s = scaleOf(b); return s.length === 5 && s[4] === 0 && s[0] >= b[0] && s.every((n) => Number.isInteger(n)); }), [scaleOf([0]), scaleOf([17]), scaleOf([260]), scaleOf([4321])]);

// ── Bars of cubes (the founder, 2026-12-26: "a cubed grid with blue cubes") ─
const grids = [7, 24, 30, 36].map((n) => ({ n, g: cubeGrid(n, 315, 160) }));
check("every bar's cubes are inside the grid", grids.every(({ n, g }) => g.first(n - 1) + g.across === g.cols), grids.map(({ n, g }) => [n, g.cols, g.across]));
check("the cubes fill the width and never the height they were not given", grids.every(({ g }) => Math.abs(g.pitch * g.cols - (g.pitch - g.cube) - 315) < 1e-6 && g.height <= 160 + 1e-6), grids.map(({ g }) => [Math.round(g.cube * 10) / 10, g.rows, Math.round(g.height)]));
check("a week's cubes are about a month's", Math.abs(grids[0].g.cube - grids[2].g.cube) < 2.5, [grids[0].g.cube, grids[2].g.cube]);
check("somebody is always at least one cube, nobody is none", litCubes(1, 4000, 16) === 1 && litCubes(0, 40, 16) === 0 && litCubes(40, 40, 16) === 16 && litCubes(99, 40, 16) === 16, [litCubes(1, 4000, 16), litCubes(0, 40, 16), litCubes(40, 40, 16)]);
const dates = barDates(7, DAY, NOW);
check("three dates: the first bar, the middle, today", dates.length === 3 && dates[2] === NOW && dates[0] === NOW - 6 * DAY && barDates(2, DAY, NOW).length === 2, dates.map((d) => new Date(d).getDate()));

// ── The figures ─────────────────────────────────────────────────────────────
check("nothing to measure from is no change, never 100%", change({ now: 5, before: 0 }) === null && change({ now: null, before: 5 }) === null && change({ now: 6, before: 5 }) === 20, [change({ now: 5, before: 0 }), change({ now: 6, before: 5 })]);
const people = ["max", "tobimakes", "kirawave", "a", "b"];
const joined = NOW - 500 * DAY;
const each = people.flatMap((h) => [0, 7, 2480, 32100].flatMap((n) => REACH_RANGES.map((r) => ({ n, r, f: sampleReach(h, r, n, joined, NOW) }))));
check("the bars come to exactly the new followers, in whole people", each.every(({ f }) => f.bars.reduce((a, b) => a + b, 0) === f.followers.now && f.bars.every((b) => Number.isInteger(b) && b >= 0)), each.length);
check("nobody gains more followers than they have", each.every(({ n, f }) => (f.followers.now ?? 0) <= Math.max(n, 2)), each.filter(({ n, f }) => (f.followers.now ?? 0) > n).map(({ n, r, f }) => [n, r, f.followers.now]).slice(0, 4));
check("All is every follower, with nothing before it", each.filter(({ r }) => r === "all").every(({ n, f }) => f.followers.now === n && f.followers.before === null), "all");

// ── What is written down ────────────────────────────────────────────────────
const week = reachFrom(
  [
    { of: "follow", back: -1, n: 1 },
    { of: "follow", back: 0, n: 2 },
    { of: "follow", back: 6, n: 4 },
    { of: "follow", back: 7, n: 5 },
    { of: "follow", back: 13, n: 5 },
    { of: "thesis", back: 3, n: 2 },
    { of: "like", back: 0, n: 41 },
  ],
  "7d",
  REACH_STEPS["7d"]
);
check("a week: its bars oldest first, the newest at the end, and the week before it", week.bars.join() === "4,0,0,0,0,0,3" && week.followers.now === 7 && week.followers.before === 10, [week.bars, week.followers]);
check("theses of the window, likes since the start", week.posted.now === 2 && week.posted.before === 0 && week.likes === 41, [week.posted, week.likes]);
check("a visit and a view are written down nowhere: no figure, and never a nought", [week.visits, week.views].every((c) => c.now === null && c.before === null), [week.visits, week.views]);
const since = stepsOf("all", NOW - 20 * DAY, NOW);
const whole = reachFrom([{ of: "follow", back: 0, n: 1 }, { of: "follow", back: since.count, n: 3 }], "all", since);
check("All: every follower, the first day's in the first bar, and nothing before it", whole.bars[0] === 3 && whole.bars[since.count - 1] === 1 && whole.followers.now === 4 && whole.followers.before === null, [whole.bars, whole.followers]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
