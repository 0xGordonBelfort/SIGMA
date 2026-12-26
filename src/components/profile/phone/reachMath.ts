// Reach: how many people a profile and its theses get to. The figures, and the
// sample ones the Demo switch shows. Pure; reachMath.check.ts runs it.

import { unitOf } from "@/components/token/phone/phoneTokenMath";

export const REACH_RANGES = ["24h", "7d", "30d", "all"] as const;
export type ReachRange = (typeof REACH_RANGES)[number];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** How each window is cut: its bars, and how long one is. "All" is cut by how
 *  old the account is (`allSteps`). */
export const REACH_STEPS: Record<Exclude<ReachRange, "all">, { count: number; stepMs: number }> = {
  "24h": { count: 24, stepMs: HOUR },
  "7d": { count: 7, stepMs: DAY },
  "30d": { count: 30, stepMs: DAY },
};

/** The most bars a window is cut into, so a cube never gets too small to see. */
const MOST_BARS = 36;

export function allSteps(joinedAt: number, now: number): { count: number; stepMs: number } {
  const age = Math.max(DAY, now - joinedAt);
  const days = [1, 7, 30, 90].find((d) => age <= MOST_BARS * d * DAY) ?? 365;
  return { count: Math.max(1, Math.ceil(age / (days * DAY))), stepMs: days * DAY };
}

export const stepsOf = (range: ReachRange, joinedAt: number, now: number): { count: number; stepMs: number } => (range === "all" ? allSteps(joinedAt, now) : REACH_STEPS[range]);

/** A figure, and the one before it in the same length of time. Null where it is
 *  not counted: the screen has a dash, and never a zero that looks like one. */
export interface Counted {
  now: number | null;
  before: number | null;
}

export interface ReachFigures {
  followers: Counted;
  /** New followers by step, oldest first; the last step ends now. */
  bars: readonly number[];
  stepMs: number;
  visits: Counted;
  posted: Counted;
  /** Since the start, whichever window is on. */
  likes: number | null;
  views: Counted;
}

/** So many of something, so many steps back from now (lib/profile/reach.ts). A
 *  like is counted since the start, whenever it was. */
export interface Stepped {
  of: "follow" | "thesis" | "like";
  back: number;
  n: number;
}

/** The screen's figures from what is written down. Nobody writes down a visit or
 *  a view, so neither has a figure. */
export function reachFrom(rows: readonly Stepped[], range: ReachRange, { count, stepMs }: { count: number; stepMs: number }): ReachFigures {
  // The oldest of all is its first step's, and one from a clock a little ahead
  // of this one is now's.
  const at = (r: Stepped) => Math.max(0, range === "all" ? Math.min(r.back, count - 1) : r.back);
  const sum = (of: Stepped["of"], from: number, to: number) => rows.reduce((n, r) => (r.of === of && at(r) >= from && at(r) < to ? n + r.n : n), 0);
  const counted = (of: Stepped["of"]): Counted => ({ now: sum(of, 0, count), before: range === "all" ? null : sum(of, count, 2 * count) });
  const unknown: Counted = { now: null, before: null };
  return {
    followers: counted("follow"),
    bars: Array.from({ length: count }, (_, i) => sum("follow", count - 1 - i, count - i)),
    stepMs,
    visits: unknown,
    posted: counted("thesis"),
    likes: sum("like", 0, count),
    views: unknown,
  };
}

/** The change in percent; null with nothing to measure from. */
export function change({ now, before }: Counted): number | null {
  if (now === null || before === null || before <= 0) return null;
  return ((now - before) / before) * 100;
}

/** The scale beside the bars: five whole numbers from nought, the top one at or
 *  over the tallest bar. */
export function scaleOf(bars: readonly number[]): number[] {
  const most = Math.max(4, ...bars);
  let step = Math.ceil(most / 4);
  if (step > 5) {
    const size = Math.pow(10, Math.floor(Math.log10(step)));
    step = Math.ceil(step / size) * size;
  }
  return [4, 3, 2, 1, 0].map((n) => n * step);
}

/** The bars as a grid of cubes. Few bars are several cubes across, so a week's
 *  cubes are the size of a month's; from three across, a dark column stands
 *  between one bar and the next. */
export interface CubeGrid {
  cols: number;
  rows: number;
  /** One cube and the gap after it, and the cube alone. */
  pitch: number;
  cube: number;
  height: number;
  /** Where each bar starts, in cubes, and how many it is across. */
  first: (bar: number) => number;
  across: number;
}

export function cubeGrid(bars: number, width: number, height: number): CubeGrid {
  const step = Math.max(1, Math.round(30 / bars));
  const across = step > 2 ? step - 1 : step;
  const cols = bars * step - (step - across);
  // The last column has no gap after it.
  const pitch = width / (cols - GAP);
  const rows = Math.floor(height / pitch + GAP + 1e-6);
  return { cols, rows, pitch, cube: pitch * (1 - GAP), height: (rows - GAP) * pitch, first: (bar) => bar * step, across };
}
const GAP = 0.2;

/** How many cubes of a column are lit: somebody is always at least one. */
export function litCubes(n: number, top: number, rows: number): number {
  if (n <= 0 || top <= 0) return 0;
  return Math.min(rows, Math.max(1, Math.round((n / top) * rows)));
}

/** The dates under the bars: the first, one in the middle, the last. */
export function barDates(count: number, stepMs: number, now: number): number[] {
  const at = (i: number) => now - (count - 1 - i) * stepMs;
  return count < 3 ? [at(0), now] : [at(0), at(Math.floor((count - 1) / 2)), now];
}

/** One account's sample figures: the same ones each time, bigger over a longer
 *  window, and never more followers gained than the account has. */
export function sampleReach(handle: string, range: ReachRange, followers: number, joinedAt: number, now: number): ReachFigures {
  const h = handle.toLowerCase();
  const { count, stepMs } = stepsOf(range, joinedAt, now);
  const span = (count * stepMs) / DAY;
  const u = (k: string) => unitOf(`${h}:reach:${range}:${k}`);
  const gained = range === "all" ? followers : Math.min(followers, Math.round(followers * Math.min(0.6, 0.011 * span * (0.7 + 0.7 * u("f")))) + (span >= 7 ? 2 : 1));
  const weight = Array.from({ length: count }, (_, i) => Math.pow(u(`b${i}`), 2.2) + 0.08);
  const all = weight.reduce((a, b) => a + b, 0);
  // Whole people, and exactly that many of them.
  const bars = weight.map((w) => Math.floor((gained * w) / all));
  let left = gained - bars.reduce((a, b) => a + b, 0);
  for (const i of weight.map((_, k) => k).sort((a, b) => weight[b] - weight[a])) {
    if (left <= 0) break;
    bars[i] += 1;
    left -= 1;
  }
  const before = (n: number, k: string) => {
    if (range === "all") return null;
    const was = Math.max(1, Math.round(n / (0.72 + 0.75 * u(k))));
    return was === n && n > 1 ? n - 1 : was;
  };
  const visits = Math.round((12 + followers * 0.05) * Math.pow(span, 0.86) * (0.8 + 0.4 * u("v")));
  const views = Math.round(visits * (2.1 + 1.6 * u("w")));
  const posted = Math.max(1, Math.round(0.45 * Math.min(span, 120) * (0.6 + 0.8 * u("p"))));
  return {
    followers: { now: gained, before: before(gained, "fb") },
    bars,
    stepMs,
    visits: { now: visits, before: before(visits, "vb") },
    posted: { now: posted, before: before(posted, "pb") },
    likes: Math.round(38 + followers * 0.4 * (0.8 + 0.4 * unitOf(`${h}:reach:likes`))),
    views: { now: views, before: before(views, "wb") },
  };
}
