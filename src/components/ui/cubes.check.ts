// Self-check for the grid of cubes (cubes.ts).
// Run:
//   npx tsx src/components/ui/cubes.check.ts
// Pure: fetches nothing, stores nothing.
import { cubeGrid, litCubes, stackCubes } from "./cubes";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const grids = [7, 24, 30, 36].map((n) => ({ n, g: cubeGrid(n, 315, 160) }));
check("every bar's cubes are inside the grid", grids.every(({ n, g }) => g.first(n - 1) + g.across === g.cols), grids.map(({ n, g }) => [n, g.cols, g.across]));
check("the cubes fill the width and never the height they were not given", grids.every(({ g }) => Math.abs(g.pitch * g.cols - (g.pitch - g.cube) - 315) < 1e-6 && g.height <= 160 + 1e-6), grids.map(({ g }) => [Math.round(g.cube * 10) / 10, g.rows, Math.round(g.height)]));
check("a week's cubes are about a month's", Math.abs(grids[0].g.cube - grids[2].g.cube) < 2.5, [grids[0].g.cube, grids[2].g.cube]);
check("anything is always at least one cube, nothing is none", litCubes(1, 4000, 16) === 1 && litCubes(0, 40, 16) === 0 && litCubes(40, 40, 16) === 16 && litCubes(99, 40, 16) === 16, [litCubes(1, 4000, 16), litCubes(0, 40, 16), litCubes(40, 40, 16)]);

const days = [0, 0.01, 3, 40, 260, 999, 1000].flatMap((a) => [0, 0.01, 3, 40, 260, 999, 1000].map((b) => [a, b] as const)).filter(([a, b]) => a + b <= 1000);
const stacks = days.map(([a, b]) => ({ a, b, at: stackCubes(a, b, 1000, 9) }));
check("two kinds: each there is any of is seen, and what there is none of is not", stacks.every(({ a, b, at: [low, high] }) => low > 0 === a > 0 && high > 0 === b > 0), stacks.length);
check("two kinds: as tall as both together, or two cubes", stacks.every(({ a, b, at: [low, high] }) => low + high === Math.max(a > 0 && b > 0 ? 2 : 0, litCubes(a + b, 1000, 9))), stacks.filter(({ a, b }) => a > 0 && b > 0).slice(0, 4));
check("two kinds: the larger never has the fewer cubes", stacks.every(({ a, b, at: [low, high] }) => (a > b ? low >= high : b > a ? high >= low : true)), stackCubes(600, 400, 1000, 9));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
