// Self-check for how many rows the market list shows at a time
// (marketRowsShown). Pure.
//   npx tsx src/features/perps/marketRows.check.ts
import {
  MARKET_BLOCK_CHROME_PX,
  MARKET_BLOCK_MAX_CSS,
  MARKET_ROW_MAX_PX,
  MARKET_ROW_MIN_PX,
  MARKET_ROWS,
  marketBlockMaxPx,
  marketRowsShown,
} from "./marketRows";
import { PERPS_SCALE_VAR } from "./pageScale";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const rowH = (h: number) => Math.round((h / marketRowsShown(h)) * 10) / 10;

// The scroller's height at the block's most, at the page's factor `k`: the
// block less its chrome, in the column's own pixels.
const listMax = (k: number) => marketBlockMaxPx(k) - MARKET_BLOCK_CHROME_PX;
// A row's height on screen with the block at its most.
const rowOnScreen = (k: number) => Math.round((listMax(k) / marketRowsShown(listMax(k))) * k * 10) / 10;

eq("the list shows four rows", MARKET_ROWS, 4);
eq("the design's smallest list (136px): four rows of 34px", [marketRowsShown(136), rowH(136)], [4, 34]);
eq("197px (a 1440 x 900 window): four, 49.3px each", [marketRowsShown(197), rowH(197)], [4, 49.3]);
eq("234px (the mockup's 1498 x 937 window): four, 58.5px each", [marketRowsShown(234), rowH(234)], [4, 58.5]);
eq("never more than four, however tall the list", [200, 240, 393, 600, 899].map(marketRowsShown), [4, 4, 4, 4, 4]);
eq("at full size the block stops at its chrome and four rows at their most: 316px", [MARKET_BLOCK_CHROME_PX, MARKET_ROW_MAX_PX, marketBlockMaxPx(1)], [76, 60, 316]);
eq("so a row is never over 60px", [marketRowsShown(listMax(1)), rowH(listMax(1))], [4, 60]);
eq("a page drawn at 0.817 (a 1177px window): the block's most is 369.8 of its own px", Math.round(marketBlockMaxPx(0.817) * 10) / 10, 369.8);
eq("and its rows are still four, 60px on screen", [0.5, 0.671, 0.817, 0.912, 1].map(rowOnScreen), [60, 60, 60, 60, 60]);
eq("no factor yet: full size", [marketBlockMaxPx(0), marketBlockMaxPx(Number.NaN)], [316, 316]);
eq("the CSS length is the same sum, following the factor", MARKET_BLOCK_MAX_CSS, "calc(76px + 240px / var(--perps-k, 1))");
eq("and the factor it follows is the page's", MARKET_BLOCK_MAX_CSS.includes("var(" + PERPS_SCALE_VAR + ", 1)"), true);
eq("a row is never under 34px while at least one fits", [34, 68, 102, 136, 159].every((h) => h / marketRowsShown(h) >= MARKET_ROW_MIN_PX), true);
eq("short of four at 34px: three, two, one", [marketRowsShown(135), marketRowsShown(100), marketRowsShown(40)], [3, 2, 1]);
eq("no height yet: one", [marketRowsShown(0), marketRowsShown(Number.NaN)], [1, 1]);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
