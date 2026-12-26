// Self-check for the figures at the top of the phone's profile (worthMath.ts).
// Run:
//   npx tsx src/components/profile/phone/worthMath.check.ts
// Pure: fetches nothing, stores nothing.
import { WORTH_RANGES, eachRange, endedOn, flatLines, holdWords, inTopHundred, mutualWords, oneLine, placeLine, pointAt, pointWhen, sampleLines, signedUsd, splitUsd, worthNow, type WorthRead } from "./worthMath";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const DAY = 86_400_000;

// ── The balance ─────────────────────────────────────────────────────────────
check("the cents stand apart from the dollars", splitUsd(4085.13).whole === "$4,085" && splitUsd(4085.13).cents === ".13", splitUsd(4085.13));
check("nought is $0.00", splitUsd(0).whole === "$0" && splitUsd(0).cents === ".00", splitUsd(0));
check("a cent rounds up into the dollars", splitUsd(9.999).whole === "$10" && splitUsd(9.999).cents === ".00", splitUsd(9.999));
check("less than nothing keeps its sign, and dust has none", splitUsd(-3.5).whole === "-$3" && splitUsd(-0.001).whole === "$0", [splitUsd(-3.5), splitUsd(-0.001)]);
check("a gain is +, a loss is -, nothing is neither", signedUsd(349.96) === "+$349.96" && signedUsd(-0.01) === "-$0.01" && signedUsd(0.001) === "$0.00", [signedUsd(349.96), signedUsd(-0.01), signedUsd(0.001)]);

// ── The four windows ────────────────────────────────────────────────────────
const points = [80, 90, 100];
const book = { valueUsd: 100, ranges: { "24h": { points }, "7d": { points }, "30d": { points } } };
const lines = sampleLines("max", book, 400 * DAY);
check("24h, 7d, 30d, All, as in the reference", WORTH_RANGES.map((r) => r.label).join() === "24h,7d,30d,All", WORTH_RANGES.map((r) => r.label));
check("every window ends on what the account is worth now", WORTH_RANGES.every((r) => lines[r.key].points[lines[r.key].points.length - 1] === 100), WORTH_RANGES.map((r) => lines[r.key].points[lines[r.key].points.length - 1]));
check("All goes back to the day the account was made", lines.all.spanMs === 400 * DAY && sampleLines("max", book, DAY).all.spanMs === 31 * DAY, [lines.all.spanMs / DAY, sampleLines("max", book, DAY).all.spanMs / DAY]);
check("no account was ever worth less than nothing", ["max", "a", "b", "tobimakes", "kirawave"].every((h) => sampleLines(h, book, 400 * DAY).all.points.every((p) => p >= 0)), "five accounts");
check("the same account draws the same line", JSON.stringify(lines) === JSON.stringify(sampleLines("max", book, 400 * DAY)), "twice");

// ── The reader's own, as it was read, on a page that knows what it is worth now ──
{
  const read: WorthRead = { lines: eachRange(() => ({ points: [80, 90, 100], spanMs: DAY })), wallet: "w" };
  const live = endedOn(read, 104, "w");
  check("a read line ends on the balance beside it, and what was before stays as it was", WORTH_RANGES.every((r) => live[r.key].points.join() === "80,90,104" && !live[r.key].unsure), live["24h"]);
  const short = endedOn({ ...read, short: true, partial: true }, 150, "w");
  check("one that lacks a part of the balance is moved to it whole: that part was not made just now", short["24h"].points.join() === "130,140,150" && short["24h"].unsure === true, short["24h"]);
  const other = endedOn(read, 60, "another");
  check("so is one of another wallet than the page's, and nothing is said of either", other.all.points.join() === "40,50,60" && other.all.unsure === true && endedOn(read, 100, null).all.unsure === true, other.all);
  const part = endedOn({ ...read, lines: { ...read.lines, all: { ...read.lines.all, unsure: true } }, partial: true }, 104, "w");
  check("a line that was unsure stays so, by itself", part.all.unsure === true && !part["24h"].unsure, part);
  const now = [worthNow(104, read), worthNow(null, read), worthNow(null, { ...read, partial: true }), worthNow(null, { ...read, short: true }), worthNow(0, read), worthNow(null, null)];
  check("the page's own figure first, then the read's, and none where a part is missing in both", now.join() === "104,100,100,,0,", now);
  check("with no record it is level, and unsure", WORTH_RANGES.every((r) => flatLines(12)[r.key].points.join() === "12,12" && flatLines(12)[r.key].unsure === true), flatLines(12)["7d"]);
}

// ── The line in its box ─────────────────────────────────────────────────────
const placed = placeLine([10, 30, 20], 300, 20, 120);
check("the highest at the top, the lowest at the foot, the last at the end", placed[1].y === 20 && placed[0].y === 120 && placed[2].x === 300 && placed[0].x === 0, placed);
check("one that never moved runs through the middle", placeLine([5, 5], 100, 0, 100).every((p) => p.y === 50), placeLine([5, 5], 100, 0, 100));
check("less than a cent is no movement, a cent is one", placeLine([47.3784, 47.3801, 47.37836], 100, 0, 100).every((p) => p.y === 50) && placeLine([5, 5.01], 100, 0, 100)[1].y === 0, placeLine([47.3784, 47.3801, 47.37836], 100, 0, 100));
check("one point is no line", placeLine([5], 100, 0, 100).length === 0 && placeLine([], 100, 0, 100).length === 0, 0);
check("a finger is on the nearest point, and never off either end", pointAt(149, 300, 3) === 1 && pointAt(-40, 300, 3) === 0 && pointAt(900, 300, 3) === 2 && pointAt(10, 0, 3) === 0, [pointAt(149, 300, 3), pointAt(-40, 300, 3), pointAt(900, 300, 3)]);
const now = new Date(2026, 11, 26, 15, 30).getTime();
check("a point says its hour in a day, its day in a month, its year in All", pointWhen({ points, spanMs: DAY }, 2, now) === "3:30 PM" && pointWhen({ points, spanMs: 30 * DAY }, 2, now) === "Dec 26" && pointWhen({ points, spanMs: 400 * DAY }, 2, now) === "Dec 26, 2026", [pointWhen({ points, spanMs: DAY }, 2, now), pointWhen({ points, spanMs: 30 * DAY }, 2, now), pointWhen({ points, spanMs: 400 * DAY }, 2, now)]);

// ── The facts under the name ────────────────────────────────────────────────
{
  const said = [47 * 3600, 7 * 3600 + 20 * 60, 14 * 60, 59.7 * 60, 23.6 * 3600, 20].map(holdWords);
  check("how long they hold: one unit, to the nearest", said.join() === "2d,7h,14m,1h,1d,1m", said);
}
check("who the reader knows here", mutualWords(3) === "3 mutuals" && mutualWords(1) === "1 mutual" && mutualWords(1240) === "1.2K mutuals", [mutualWords(3), mutualWords(1), mutualWords(1240)]);
{
  const fits = [oneLine(38, 6.65, 79), oneLine(43, 6.65, 79), oneLine(38, 6.3, 156)];
  check("a row that fits keeps its size, a longer one shrinks to the line", fits[0] === 1 && fits[1] < 1 && fits[1] > 0.95 && fits[2] < 1 && fits[2] > 0.88, fits);
}
{
  const board = Array.from({ length: 140 }, (_, i) => ({ id: `u${i}`, points: 500 - i }));
  const asked = [inTopHundred(board, "u99"), inTopHundred(board, "u100"), inTopHundred(board, "nobody")];
  check("the hundredth is in the top hundred, the next is not", asked.join() === "true,false,false", asked);
  const few = [board.slice(0, 100), board.map((u, i) => ({ ...u, points: i < 100 ? u.points : 0 })), []].map((b) => inTopHundred(b, "u0"));
  check("where fewer than that have diamonds nobody is", !few.includes(true), few);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
