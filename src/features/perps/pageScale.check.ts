// Self-check for the perps page's scale factor (perpsScaleFor). Pure.
//   npx tsx src/features/perps/pageScale.check.ts
import { PERPS_DESIGN_W, PERPS_MIN_W, perpsScaleFor } from "./pageScale";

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

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
