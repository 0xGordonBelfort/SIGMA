// Self-check for the leverage slider's tiered weight (leverageTier). Pure.
//   npx tsx src/features/perps/LeverageSlider.check.ts
import { leverageTier } from "./LeverageSlider";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

for (const v of [1, 2, 5, 9]) eq(`${v}× neutral 12px`, leverageTier(v), { green: false, fontPx: 12 });
eq("10× green, a step up", leverageTier(10), { green: true, fontPx: 13 });
eq("20× green, growing", leverageTier(20), { green: true, fontPx: 13.5 });
eq("25× green, growing", leverageTier(25), { green: true, fontPx: 14 });
eq("40× green, largest", leverageTier(40), { green: true, fontPx: 15 });
eq("above 40× holds the largest", leverageTier(50), { green: true, fontPx: 15 });
eq("NaN neutral", leverageTier(Number.NaN), { green: false, fontPx: 12 });
let mono = true;
for (let v = 10; v < 40; v++) if (leverageTier(v + 1).fontPx < leverageTier(v).fontPx) mono = false;
eq("never shrinks from 10× to 40×", mono, true);
for (let v = 1; v <= 40; v++) if (leverageTier(v).fontPx <= 10) failed++;
eq("always above the 10px label and ticks", true, true);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
