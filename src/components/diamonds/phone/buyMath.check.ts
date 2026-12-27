// Self-check for buyMath.ts. Run:
//   npx tsx --tsconfig tsconfig.json src/components/diamonds/phone/buyMath.check.ts
// Pure: fetches nothing, sends nothing.
import { SWEEP_MOST, costOf, marksFor, piecesFor, quickAmounts, typedPrice } from "./buyMath";

let failed = 0;
let passed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}${ok ? "" : `, not ${JSON.stringify(want)}`}`);
}

check("nothing typed", piecesFor(0, 5.05, 50), 0);
check("less than one costs", piecesFor(5, 5.05, 50), 0);
check("exactly one", piecesFor(5.05, 5.05, 50), 1);
check("its price has more places than can be typed", piecesFor(5.05, 5.0549, 50), 1);
check("and rounds up to a cent that was not typed", piecesFor(5.05, 5.0551, 50), 0);
check("$25 of them", piecesFor(25, 5.05, 50), 4);
check("no further than the slider", piecesFor(15_000, 5.05, SWEEP_MOST), 50);
check("no more than there are", piecesFor(250, 5.05, 3), 3);
check("none left", piecesFor(250, 5.05, 0), 0);
check("free: one", piecesFor(25, 0, 50), 1);

// For sale at prices of their own: the cheapest first.
const LADDER = [22.8, 22.95, 23.2, 23.65, 24.3, 31];
check("one price for all", costOf(4, 5.05), 20.2);
check("the cheapest three", costOf(3, 22.8, LADDER), 68.95);
check("none", costOf(0, 22.8, LADDER), 0);
check("no more than there are", costOf(50, 22.8, LADDER), 147.9);
check("a cent under the cheapest", piecesFor(22.79, 22.8, 50, LADDER), 0);
check("exactly the cheapest", piecesFor(22.8, 22.8, 50, LADDER), 1);
check("two and some over", piecesFor(68.94, 22.8, 50, LADDER), 2);
check("to the cent three", piecesFor(68.95, 22.8, 50, LADDER), 3);
check("one, where one is all it takes", piecesFor(250, 22.8, 1, LADDER), 1);
check("all of them", piecesFor(1_000, 22.8, 50, LADDER), 6);
check("at every place, what they come to buys them", LADDER.every((_, i) => piecesFor(costOf(i + 1, 22.8, LADDER), 22.8, 50, LADDER) === i + 1), true);

// What the slider writes buys what it says, at every place on it.
const off: string[] = [];
for (const each of [0.05, 0.99, 5.0505, 5.0549, 5.0551, 12.12, 24, 49.499, 241.638, 2904.115]) {
  for (let n = 1; n <= SWEEP_MOST; n += 1) {
    const typed = Number(typedPrice(n * each, 1_000_000));
    // A cent short on its own is the rounding: the count is kept, not read back.
    if (Math.abs(typed - n * each) > 0.0050001) off.push(`${n} x ${each} = ${typed}`);
  }
}
check("the slider's dollars are the price, to the cent", off, []);
check("one that costs $241.638 is typed as", typedPrice(241.638, 1_000_000), "241.64");
check("cents are written in full", typedPrice(3090.6, 1_000_000), "3090.60");
check("and left off where there are none", typedPrice(96, 1_000_000), "96");

check("the drawer's amounts", quickAmounts(50), [25, 100, 250]);
check("set to its highest", quickAmounts(250), [25, 100, 250]);
check("set higher", quickAmounts(3_000), [25, 100, 3_000]);

check("marks on a full slider", marksFor(50), [10, 20, 30, 40]);
check("marks with 44 left", marksFor(44), [10, 20, 30, 40]);
check("marks with 12 left", marksFor(12), [5, 10]);
check("marks with 3 left", marksFor(3), [1, 2]);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
