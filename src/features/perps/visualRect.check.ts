// Self-check for the arithmetic of an element's box on screen
// (visualRect.ts). Pure: the two functions that touch the page are checked
// in a browser, with one made to report boxes the way Safari does.
//   npx tsx src/features/perps/visualRect.check.ts
import { reportsOwnUnits, scaleRect, zoomFactor } from "./visualRect";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const near = (name: string, got: number, want: number) => {
  const ok = Math.abs(got - want) < 0.05;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${got}, want ${want}`}`);
};

// What the probe says: a 10px box inside `zoom: 2`.
eq("20 is the box on screen", reportsOwnUnits(20), false);
eq("10 is the box in its own units", reportsOwnUnits(10), true);
eq("a reading that is no reading changes nothing", [reportsOwnUnits(0), reportsOwnUnits(NaN), reportsOwnUnits(-10)], [false, false, false]);

// The laptop the founder reported: a card 738.5px down a window drawn at
// 0.97. Safari reported its top as 761.3; the arrow was placed from that,
// 22.8px too low, inside the card.
const safari = { left: 12 / 0.97, top: 738.5 / 0.97, width: 264 / 0.97, height: 42.7 / 0.97 };
near("Safari's reading is that far out", safari.top - 738.5, 22.84);
const onScreen = scaleRect(safari, 0.97);
near("the top, as it is on screen", onScreen.top, 738.5);
near("the left", onScreen.left, 12);
near("the width", onScreen.width, 264);
near("the height", onScreen.height, 42.7);
near("the bottom is the top and the height", onScreen.bottom, 738.5 + 42.7);
near("the right is the left and the width", onScreen.right, 12 + 264);

// A computed zoom, however the browser writes it.
eq("a number, a percentage, and what is not a zoom", ["0.97", "97%", " 0.8 ", "1", "normal", "", null, undefined, "0", "-2"].map(zoomFactor), [0.97, 0.97, 0.8, 1, 1, 1, 1, 1, 1, 1]);

// At 1 nothing moves, and a zoom that is not one is taken as 1.
const box = { left: 10, top: 20, width: 30, height: 40 };
eq("a block drawn at 1 is where it says", scaleRect(box, 1), { left: 10, top: 20, width: 30, height: 40, right: 40, bottom: 60 });
eq("no zoom, a zero or a negative one: nothing moves", [scaleRect(box, NaN).top, scaleRect(box, 0).top, scaleRect(box, -2).top], [20, 20, 20]);

// A scrolled document: Safari divides the box's place in the DOCUMENT and
// then takes the scroll off. A box 1,000px down a document scrolled by 400,
// drawn at 0.8, is 600 down the window and reports 1000 / 0.8 - 400 = 850.
near("with the document scrolled, the scroll goes back on first", scaleRect({ left: 0, top: 850, width: 10, height: 10 }, 0.8, 0, 400).top, 600);
near("across as well as down", scaleRect({ left: 850, top: 0, width: 10, height: 10 }, 0.8, 400, 0).left, 600);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
