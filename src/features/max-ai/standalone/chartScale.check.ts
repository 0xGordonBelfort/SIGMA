// Self-check for the price scale's shortcuts (chartScaleShortcut). Pure.
//   npx tsx src/features/max-ai/standalone/chartScale.check.ts
import { DEFAULT_CHART_SCALE, chartScaleShortcut, type ChartScaleState } from "./chartScaleState";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const loaded = DEFAULT_CHART_SCALE;
const busy: ChartScaleState = { auto: false, mode: "log", invert: true, only: true };

eq("as the chart loads", loaded, { auto: true, mode: "regular", invert: false, only: false });
eq("R: back to how the chart loads, whatever was set", chartScaleShortcut("KeyR", busy), loaded);
eq("I: inverted", chartScaleShortcut("KeyI", loaded), { ...loaded, invert: true });
eq("I again: not inverted", chartScaleShortcut("KeyI", { ...loaded, invert: true }), loaded);
eq("P: percent", chartScaleShortcut("KeyP", loaded), { ...loaded, mode: "percent" });
eq("P again: regular", chartScaleShortcut("KeyP", { ...loaded, mode: "percent" }), loaded);
eq("P from logarithmic: percent (one of four)", chartScaleShortcut("KeyP", busy), { ...busy, mode: "percent" });
eq("L: logarithmic", chartScaleShortcut("KeyL", loaded), { ...loaded, mode: "log" });
eq("L again: regular", chartScaleShortcut("KeyL", busy), { ...busy, mode: "regular" });
eq("L from indexed: logarithmic", chartScaleShortcut("KeyL", { ...loaded, mode: "indexed" }), { ...loaded, mode: "log" });
eq("the shortcuts leave Auto and the rest as they are", chartScaleShortcut("KeyI", busy), { ...busy, invert: false });
eq("any other key: nothing", chartScaleShortcut("KeyA", loaded), null);
eq("a key's letter is not its code", chartScaleShortcut("r", loaded), null);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
