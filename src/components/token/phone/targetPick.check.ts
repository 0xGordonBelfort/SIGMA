// Self-check for the target chart's arithmetic (targetPick.ts).
// Run:
//   npx tsx src/components/token/phone/targetPick.check.ts
// Pure: fetches nothing, stores nothing.
import {
  readTarget,
  targetWanted,
  typedTarget,
  EDGE_PX,
  MAX_MULTIPLE,
  chartLevelName,
  SETTLE,
  STEP_PX,
  domainTicks,
  edgeOf,
  moveTo,
  openDomain,
  pushDomain,
  roundStep,
  snap,
  snapStep,
  stepText,
  targetCapText,
  perpUsdText,
  targetUsdText,
  valueAt,
  yAt,
  type Domain,
} from "./targetPick";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= Math.abs(b) * tol + 1e-12;

// ── Round steps ─────────────────────────────────────────────────────────────
check(
  "a step is 1, 2, 2.5 or 5 of a power of ten, never smaller than asked",
  roundStep(1) === 1 && roundStep(1.2) === 2 && roundStep(2.2) === 2.5 && roundStep(3) === 5 && roundStep(7) === 10 && roundStep(42_900_000) === 50_000_000 && near(roundStep(0.00042), 0.0005),
  [roundStep(1.2), roundStep(2.2), roundStep(3), roundStep(7), roundStep(42_900_000), roundStep(0.00042)]
);
check("nothing and nonsense step by one", roundStep(0) === 1 && roundStep(-4) === 1 && roundStep(Number.NaN) === 1, roundStep(0));

// ── The range the chart opens on ────────────────────────────────────────────
// A two-billion-dollar token whose candles ran from 0.75 to 1.3 of today.
const NOW = 2_300_000_000;
const bull = openDomain({ low: NOW * 0.75, high: NOW * 1.3, now: NOW, target: null, up: true });
const bear = openDomain({ low: NOW * 0.75, high: NOW * 1.3, now: NOW, target: null, up: false });
// The candles are 0.55 of today's value tall: that much room again on the side the thesis points.
check("a bullish range holds the candles and as much room again over today's value", bull.min < NOW * 0.75 && bull.min > 0 && near(bull.max, NOW * 1.55), bull);
check("a bearish range holds the candles and as much room again under today's value", near(bear.min, NOW * 0.45) && bear.max > NOW * 1.3 && bear.max < NOW * 1.5, bear);
check("today's value is inside both", bull.min < NOW && NOW < bull.max && bear.min < NOW && NOW < bear.max, null);
const meme = openDomain({ low: 40_000, high: 5_200_000, now: 1_000_000, target: null, up: false });
check("a token far under its high: a bearish range reaches zero", meme.min === 0 && meme.max > 5_200_000, meme);
const hour = openDomain({ low: NOW * 0.995, high: NOW * 1.004, now: NOW, target: null, up: true });
check("a short window stays that window's chart: the candles fill near half of it", (NOW * 0.009) / (hour.max - hour.min) > 0.4 && hour.max < NOW * 1.02, [(hour.max - hour.min) / NOW]);
const bare = openDomain({ low: null, high: null, now: 272.84, target: null, up: true });
const bareDown = openDomain({ low: null, high: null, now: 272.84, target: null, up: false });
check("no candles: a quarter either side of today's value, with the same room", near(bare.min, 272.84 * 0.7) && near(bare.max, 272.84 * 1.5) && near(bareDown.min, 272.84 * 0.5) && near(bareDown.max, 272.84 * 1.3), [bare, bareDown]);
const flat = openDomain({ low: 100, high: 100.1, now: 100.05, target: null, up: true });
check("a flat line is given a band to sit in", flat.min < 99.2 && flat.max > 101.9 && flat.max < 104, flat);
const far = openDomain({ low: NOW * 0.75, high: NOW * 1.3, now: NOW, target: NOW * 10, up: true });
check("a target already set far above stands inside, clear of the top", far.max > NOW * 10 && near((far.max - NOW * 10) / (far.max - far.min), SETTLE, 1e-6), far);
const under = openDomain({ low: NOW * 0.75, high: NOW * 1.3, now: NOW, target: NOW * 0.3, up: true });
check("a target already set under the candles stands inside, clear of the foot", under.min < NOW * 0.3 && under.min >= 0, under);

// ── Heights and values ──────────────────────────────────────────────────────
const TOP = 14;
const BOTTOM = 434;
check("the plot's top is the range's top and its foot the range's foot", near(valueAt(TOP, TOP, BOTTOM, bull), bull.max) && near(valueAt(BOTTOM, TOP, BOTTOM, bull), bull.min), [valueAt(TOP, TOP, BOTTOM, bull), valueAt(BOTTOM, TOP, BOTTOM, bull)]);
check("a height outside the plot reads as its edge", near(valueAt(-50, TOP, BOTTOM, bull), bull.max) && near(valueAt(900, TOP, BOTTOM, bull), bull.min), null);
check("a value is drawn where it is read", [0.8, 1, 1.2, 1.5].every((m) => near(valueAt(yAt(NOW * m, TOP, BOTTOM, bull), TOP, BOTTOM, bull), NOW * m, 1e-9)), yAt(NOW, TOP, BOTTOM, bull));

// ── The figures the line rests on ───────────────────────────────────────────
const step = snapStep(bull, BOTTOM - TOP);
check("the step is a round figure the plot can tell apart", step === 50_000_000 && ((bull.max - bull.min) / step) * STEP_PX <= (BOTTOM - TOP) * 1.0001, step);
check("the line rests on whole steps", snap(3_187_442_119.33, step) === 3_200_000_000 && snap(3_224_999_999, step) === 3_200_000_000 && snap(3_225_000_001, step) === 3_250_000_000, [snap(3_187_442_119.33, step), snap(3_225_000_001, step)]);
check("a target is never nothing and never over the ceiling", snap(0, step) === step && snap(-5, step) === step && snap(9e12, step, 4e9) === 4e9 && snap(9e12, step, 4.02e9) === 4e9, [snap(0, step), snap(9e12, step, 4.02e9)]);
// His case: "if someone misspells the market cap and puts 3$ instead of 3
// billion". On the chart there is no three dollars to land on.
const reachable = [TOP, 100, 224, 300, BOTTOM].map((y) => snap(valueAt(y, TOP, BOTTOM, bull), step));
check("every height of a two-billion token's chart reads in billions", reachable.every((v) => v >= 1_000_000_000 && v <= NOW * 2 && v % step === 0), reachable);
const tiny: Domain = openDomain({ low: 0.0000091, high: 0.0000142, now: 0.00001234, target: null, up: true });
const tinyStep = snapStep(tiny, BOTTOM - TOP);
check("a tiny price keeps round figures of its own size", tinyStep > 0 && tinyStep < 0.000001 && near(snap(0.0000187312, tinyStep) / tinyStep, Math.round(0.0000187312 / tinyStep), 1e-9), [tinyStep, snap(0.0000187312, tinyStep)]);

// ── The stretching edges ────────────────────────────────────────────────────
check("the middle of the plot stretches nothing", edgeOf((TOP + BOTTOM) / 2, TOP, BOTTOM) === null && edgeOf(TOP + EDGE_PX + 1, TOP, BOTTOM) === null && edgeOf(BOTTOM - EDGE_PX - 1, TOP, BOTTOM) === null, null);
const atTop = edgeOf(TOP, TOP, BOTTOM);
const halfTop = edgeOf(TOP + EDGE_PX / 2, TOP, BOTTOM);
const pastFoot = edgeOf(BOTTOM + 80, TOP, BOTTOM);
check("the edges deepen toward the plot's own edge and stay full beyond it", atTop?.edge === "top" && atTop.depth === 1 && halfTop?.edge === "top" && near(halfTop.depth, 0.5) && pastFoot?.edge === "bottom" && pastFoot.depth === 1, [atTop, halfTop, pastFoot]);
check("a plot too short to have a middle has no edges", edgeOf(10, 0, EDGE_PX * 2) === null, null);
const CEIL = NOW * MAX_MULTIPLE;
const pushed = pushDomain(bull, "top", 1, 0.5, CEIL);
check("a thumb held at the top raises the top and leaves the foot", pushed.max > bull.max && pushed.min === bull.min, pushed);
let long = bull;
for (let i = 0; i < 600; i += 1) long = pushDomain(long, "top", 1, 1 / 60, CEIL);
check("ten seconds at the top stop at the ceiling", long.max === CEIL, long.max / NOW);
let down = bull;
for (let i = 0; i < 600; i += 1) down = pushDomain(down, "bottom", 1, 1 / 60, CEIL);
check("the foot falls to zero and no further", down.min === 0 && down.max === bull.max, down);
check("no depth or no time moves nothing", pushDomain(bull, "top", 0, 1, CEIL) === bull && pushDomain(bull, "top", 1, 0, CEIL) === bull && pushDomain(down, "bottom", 1, 1, CEIL) === down, null);
// The thumb lets go: the range is the opening one again, as wide as the
// target needs and no wider.
const open = { low: NOW * 0.75, high: NOW * 1.3, now: NOW, up: true };
const restFar = openDomain({ ...open, target: long.max * 0.5 });
check("let go far above: the range holds the target with room over it", restFar.max > long.max * 0.5 && near((restFar.max - long.max * 0.5) / (restFar.max - restFar.min), SETTLE, 1e-6) && restFar.min === bull.min, restFar.max / NOW);
const restNear = openDomain({ ...open, target: NOW * 1.4 });
check("let go back near the candles: the opening range, as fine as before", restNear.min === bull.min && restNear.max === bull.max && snapStep(restNear, BOTTOM - TOP) === step, restNear);
const restLow = openDomain({ ...open, target: NOW * 0.2 });
check("let go under the candles: room under the target, never under zero", restLow.min < NOW * 0.2 && restLow.min >= 0 && restLow.max === bull.max, restLow);

// ── The scale's labels ──────────────────────────────────────────────────────
const scale = domainTicks(bull, BOTTOM - TOP);
check(
  "labels are round values inside the range, far enough apart to read",
  scale.ticks.length >= 3 && scale.ticks.every((v) => v >= bull.min && v <= bull.max && near(v / scale.step, Math.round(v / scale.step), 1e-9)) && (scale.step / (bull.max - bull.min)) * (BOTTOM - TOP) >= 50,
  scale
);

// ── Words ───────────────────────────────────────────────────────────────────
check("the move to a target", near(moveTo(NOW, NOW * 1.413) ?? 0, 41.3, 1e-9) && near(moveTo(100, 62.5) ?? 0, -37.5) && moveTo(0, 5) === null, [moveTo(NOW, NOW * 1.413), moveTo(100, 62.5)]);
check(
  "a figure carries the decimals its step needs",
  stepText(66_500, 500) === "$66,500" && stepText(272.5, 2.5) === "$272.5" && stepText(0.000415, 0.000005) === "$0.000415" && stepText(1.25, 0.25) === "$1.25" && stepText(Number.NaN, 1) === "—",
  [stepText(66_500, 500), stepText(272.5, 2.5), stepText(0.000415, 0.000005), stepText(1.25, 0.25)]
);

check(
  "a dollar target drops the cents of a whole figure and keeps the rest",
  targetUsdText(75_000) === "$75,000" && targetUsdText(78_828.4) === "$78,828.40" && targetUsdText(272.5) === "$272.50" && targetUsdText(0.00041) === "$0.00041" && targetUsdText(1) === "$1",
  [targetUsdText(75_000), targetUsdText(78_828.4), targetUsdText(272.5), targetUsdText(0.00041)]
);
check(
  "a market-cap target is written in four figures at the most, no trailing zeros",
  targetCapText(3_900_000_000) === "$3.9B" && targetCapText(3_275_000_000) === "$3.275B" && targetCapText(3_711_300_000) === "$3.711B" && targetCapText(791_597_000) === "$791.6M" && targetCapText(26_221_700_000) === "$26.22B" && targetCapText(807_000_000) === "$807M" && targetCapText(50_000_000) === "$50M" && targetCapText(0) === "—",
  [targetCapText(3_900_000_000), targetCapText(3_275_000_000), targetCapText(791_597_000), targetCapText(26_221_700_000), targetCapText(807_000_000)]
);
// Every figure the line can rest on is written exactly: read back, it is the same figure.
const back = (text: string) => { const m = /^\$([0-9.,]+)([KMBT]?)$/.exec(text); if (!m) return Number.NaN; return Number(m[1].replace(/,/g, "")) * ({ "": 1, K: 1e3, M: 1e6, B: 1e9, T: 1e12 } as Record<string, number>)[m[2]]; };
const rested = [TOP, 60, 120, 224, 300, 380, BOTTOM].map((y) => snap(valueAt(y, TOP, BOTTOM, bull), step));
check("a market cap the line rests on is written in full", rested.every((v) => near(back(targetCapText(v)), v, 1e-9)), rested.map(targetCapText));
const usdRange = openDomain({ low: 38_000, high: 87_000, now: 47_052.41, target: null, up: true });
const usdStep = snapStep(usdRange, BOTTOM - TOP);
const usdRested = [TOP, 60, 120, 224, 300, 380, BOTTOM].map((y) => snap(valueAt(y, TOP, BOTTOM, usdRange), usdStep));
check("a dollar price the line rests on is written in full", usdRested.every((v) => near(back(targetUsdText(v)), v, 1e-9)), usdRested.map(targetUsdText));

check(
  "on the chart a re-entry is a target buy and a target or an exit is a target sell",
  chartLevelName("re-entry") === "Target buy" && chartLevelName("target") === "Target sell" && chartLevelName("exit") === "Target sell",
  [chartLevelName("re-entry"), chartLevelName("target"), chartLevelName("exit")]
);

// ── A target as a drawer holds it ───────────────────────────────────────────
// A meme at $0.0928 with a $92.8M market cap.
const MEME = { priceNow: 0.0928, capNow: 92_800_000 };
const held = (over: Partial<Parameters<typeof readTarget>[0]>) => readTarget({ set: null, unit: "mc", ...MEME, ...over });
const empty = held({});
check("with none set there is nothing to read, and one is asked for", empty.priceUsd === null && empty.text === "" && targetWanted(empty) === "Set a target", empty);
const inMc = held({ set: 0.15 });
check("one set reads as a market cap", inMc.inCap && inMc.text === "$150M" && near(inMc.capUsd ?? 0, 150_000_000) && targetWanted(inMc) === null, inMc);
const inUsd = held({ set: 0.15, unit: "usd" });
check("...or in dollars, with its market cap still known", !inUsd.inCap && inUsd.canCap && inUsd.text === "$0.15" && near(inUsd.capUsd ?? 0, 150_000_000), inUsd);
const share = held({ set: 250, priceNow: 190, capNow: null });
check("an asset read in dollars alone has no market cap to switch to", !share.canCap && !share.inCap && share.text === "$250" && share.capUsd === null, share);
const unpriced = held({ set: 250, priceNow: null });
check("...and neither has one with no price today", !unpriced.canCap && unpriced.text === "$250", unpriced);

// ── A target as it is typed ─────────────────────────────────────────────────
// What the box says a key at a time: the letter beside the digits, and the
// target once it is read back.
const typed = (words: string, over: Partial<Parameters<typeof typedTarget>[1]> = {}) => {
  const o = { inCap: true, ...MEME, ...over };
  const { priceUsd, letter } = typedTarget(words, o);
  return `${letter}|${readTarget({ set: priceUsd, unit: o.inCap ? "mc" : "usd", priceNow: o.priceNow, capNow: o.capNow }).text}`;
};
const says = (name: string, got: string, want: string) => check(`${name}: ${got}`, got === want, want);
says("a perps price drops its cents from ten thousand up", [49_562.5, 10_000.4, 9_999.5, 1_573.4, 61.95, 0.012345678].map(perpUsdText).join(" "), "$49,563 $10,000 $9,999.50 $1,573.40 $61.95 $0.01235");
says("a market cap is counted in today's letter", typed("850"), "M|$850M");
says("...a point in it too", typed("92.5"), "M|$92.5M");
says("...and past a thousand of it", typed("1200"), "M|$1.2B");
says("...and under one of it", typed("0.9"), "M|$900K");
says("a token in the billions: 3 is three billion", typed("3", { priceNow: 3.1, capNow: 3_100_000_000 }), "B|$3B");
says("one in the thousands", typed("45", { priceNow: 0.00003, capNow: 30_000 }), "K|$45K");
says("a letter typed with the digits counts in its place", typed("1.5b"), "|$1.5B");
says("written out it is the dollars themselves", typed("850000000"), "|$850M");
says("...pasted with its commas and its sign as well", typed("$1,250,000"), "|$1.25M");
says("in dollars it is a price, with no letter", typed("0.15", { inCap: false }), "|$0.15");
says("...a stock's too", typed("1250.5", { inCap: false, priceNow: 1000, capNow: null }), "|$1,250.50");
says("nothing yet is no target", [typed(""), typed("0"), typed("."), typed("0.", { inCap: false })].join(" "), "| M| | |");
says("what is not a figure is none either", [typed("1.2.3"), typed("5k5"), typed("abc")].join(" "), "| | |");
says("nor is more than the ledger can hold", typed("999999999999", { inCap: false }), "|");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
