// Self-check for how many rows the market list shows at a time
// (marketRowsShown). Pure.
//   npx tsx src/features/perps/marketRows.check.ts
import { marketRowsShown } from "./marketRows";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const rowH = (h: number) => Math.round((h / marketRowsShown(h)) * 10) / 10;

eq("the design's smallest list (136px): four rows of 34px", [marketRowsShown(136), rowH(136)], [4, 34]);
eq("four 40px rows fit exactly at 160px", [marketRowsShown(160), rowH(160)], [4, 40]);
eq("192px (a 1440 x 900 window): four, 48px each, never five squeezed in", [marketRowsShown(192), rowH(192)], [4, 48]);
eq("200px: five rows of 40px", [marketRowsShown(200), rowH(200)], [5, 40]);
eq("a tall list (393px) shows nine, not four stretched to 98px", [marketRowsShown(393), rowH(393)], [9, 43.7]);
eq("a row is never 50px", [160, 199, 239, 393, 600, 899].every((h) => h / marketRowsShown(h) < 50), true);
eq("a row is never under 34px while at least one fits", [34, 68, 102, 136, 159].every((h) => h / marketRowsShown(h) >= 34), true);
eq("short of four at 34px: three, two, one", [marketRowsShown(135), marketRowsShown(100), marketRowsShown(40)], [3, 2, 1]);
eq("no height yet: one", [marketRowsShown(0), marketRowsShown(Number.NaN)], [1, 1]);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
