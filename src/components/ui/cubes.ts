// The grid of cubes a row of bars is drawn on (CubeBars). Pure; cubes.check.ts runs it.

/** Few bars are several cubes across, so a week's cubes are the size of a month's;
 *  from three across, a dark column stands between one bar and the next. */
export interface CubeGrid {
  cols: number;
  rows: number;
  /** One cube and the gap after it, and the cube alone. */
  pitch: number;
  cube: number;
  width: number;
  /** Whole cubes, so it may be a little less than was asked for. */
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
  return { cols, rows, pitch, cube: pitch * (1 - GAP), width, height: (rows - GAP) * pitch, first: (bar) => bar * step, across };
}
const GAP = 0.2;

/** How many cubes of a column are lit: anything at all is at least one. */
export function litCubes(n: number, top: number, rows: number): number {
  if (n <= 0 || top <= 0) return 0;
  return Math.min(rows, Math.max(1, Math.round((n / top) * rows)));
}

/** A column of two kinds, the lower and the upper: as tall as both together are, with
 *  a cube at least for each there is any of. */
export function stackCubes(lower: number, upper: number, top: number, rows: number): [number, number] {
  const all = litCubes(Math.max(0, lower) + Math.max(0, upper), top, rows);
  if (lower <= 0 || upper <= 0) return upper > 0 ? [0, all] : [all, 0];
  const tall = Math.max(2, all);
  const over = Math.min(tall - 1, Math.max(1, Math.round((upper / (lower + upper)) * tall)));
  return [tall - over, over];
}
