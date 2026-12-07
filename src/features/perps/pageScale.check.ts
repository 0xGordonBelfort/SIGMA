// Self-check for the perps page's scale factor (perpsScaleFor). Pure.
//   npx tsx src/features/perps/pageScale.check.ts
import { PERPS_DESIGN_W, PERPS_MIN_W, PERPS_PANE_MIN_H, PERPS_SCALE_MIN, perpsScaleFor } from "./pageScale";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

eq("the design width: as designed", perpsScaleFor(PERPS_DESIGN_W), 1);
eq("wider than the design: as designed, never larger", perpsScaleFor(1920), 1);
eq("one pixel under: scaled", perpsScaleFor(1439), 0.999);
eq("a 1280px laptop", perpsScaleFor(1280), 0.889);
eq("the app's own pane, about 1177px", perpsScaleFor(1177), 0.817);
eq("the breakpoint itself is still scaled", perpsScaleFor(PERPS_MIN_W), 0.711);
eq("under the breakpoint nothing is scaled (the tab is not mounted)", perpsScaleFor(1023), 1);
eq("a phone", perpsScaleFor(390), 1);
eq("no width yet", perpsScaleFor(0), 1);
eq("not a number", perpsScaleFor(Number.NaN), 1);

// By height: the columns' measured height against the height they need.
eq("columns as tall as they need: as designed", perpsScaleFor(1440, PERPS_PANE_MIN_H), 1);
eq("taller columns: as designed, never larger", perpsScaleFor(1440, 900), 1);
eq("a 1440 x 790 window (columns 569px): scaled by height", perpsScaleFor(1440, 569), 0.912);
eq("a 1440 x 640 window (columns 419px)", perpsScaleFor(1440, 419), 0.671);
eq("the columns always come out at least 619px tall in their own pixels", [569, 499, 419, 380].every((h) => h / perpsScaleFor(1440, h) >= 619 + 3), true);
eq("the smaller of the two: width wins on a narrow, tall window", perpsScaleFor(1024, 700), 0.711);
eq("the smaller of the two: height wins on a wide, short one", perpsScaleFor(1280, 499), 0.8);
eq("a height not measured yet counts as enough", [perpsScaleFor(1280, null), perpsScaleFor(1280, 0), perpsScaleFor(1280)], [0.889, 0.889, 0.889]);
eq("never under the floor", perpsScaleFor(1440, 120), PERPS_SCALE_MIN);
eq("under the breakpoint the height is not read either", perpsScaleFor(900, 200), 1);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
