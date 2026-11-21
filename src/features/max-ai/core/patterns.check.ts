// Runnable self-check for the pattern detector:
//   npx tsx src/features/max-ai/core/patterns.check.ts
// Builds synthetic price paths for each of the four patterns plus the cases
// that must return nothing, asserts each outcome, prints one line per case and
// exits non-zero on any failure.
//
// It must never use Math.random (every path comes from a seeded PRNG, so a
// failure reproduces) and must never be imported by app code — it is a script.
// If a must-return-nothing case fires, the rules get tightened; the test is
// never relaxed.
import type { Bar, DetectionKind } from "../types";
import { barsAreUsable, detectPatterns, zigzagPivots, type PatternState } from "./patterns";

/** Small LCG (Numerical Recipes constants). Deterministic per seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const T0 = 1_700_000_000;
const STEP = 3600;

/** Wrap closes in candles with a small seeded wick. */
function candles(closes: number[], wick = 0.15, seed = 1): Bar[] {
  const r = rng(seed);
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : closes[0];
    const w = wick * (0.5 + r());
    return {
      time: T0 + i * STEP,
      open: o,
      close: c,
      high: Math.max(o, c) + w,
      low: Math.min(o, c) - w,
      volume: 1,
    };
  });
}

/** Linear interpolation between [barIndex, price] knots, plus seeded noise. */
function path(knots: [number, number][], noise = 0.25, seed = 7): Bar[] {
  const r = rng(seed);
  const cl: number[] = [];
  for (let k = 0; k + 1 < knots.length; k++) {
    const [i0, p0] = knots[k];
    const [i1, p1] = knots[k + 1];
    for (let i = i0; i < i1; i++)
      cl.push(p0 + ((p1 - p0) * (i - i0)) / (i1 - i0) + (r() - 0.5) * 2 * noise);
  }
  cl.push(knots[knots.length - 1][1]);
  return candles(cl, 0.15, seed);
}

/** Rise 80→120, parabolic cup 120→100→120, handle, then a breakout or a flat tail. */
function cupPath(o: { tail: number; handleLow?: number; breakout?: boolean }): Bar[] {
  const handleLow = o.handleLow ?? 114;
  const breakout = o.breakout ?? true;
  const r = rng(3);
  const cl: number[] = [];
  for (let i = 0; i < 60; i++) cl.push(80 + (40 * i) / 60);
  for (let i = 0; i <= 60; i++) cl.push(100 + 20 * ((2 * i) / 60 - 1) ** 2);
  for (let i = 1; i <= 6; i++) cl.push(120 - ((120 - handleLow) * i) / 6);
  for (let i = 1; i <= 6; i++) cl.push(handleLow + ((119 - handleLow) * i) / 6);
  for (let i = 1; i <= o.tail; i++) cl.push(breakout ? 119 + i * 0.8 : 118.5 + (i % 2) * 0.5);
  return candles(
    cl.map((c) => c + (r() - 0.5) * 0.3),
    0.15,
    3
  );
}

/** Same rise and rims as the cup, but a straight V between them. */
function vBottom(): Bar[] {
  const cl: number[] = [];
  for (let i = 0; i < 60; i++) cl.push(80 + (40 * i) / 60);
  for (let i = 0; i <= 60; i++) cl.push(100 + 20 * Math.abs((2 * i) / 60 - 1));
  for (let i = 1; i <= 6; i++) cl.push(120 - i);
  for (let i = 1; i <= 8; i++) cl.push(114 + i);
  return candles(cl, 0.15, 5);
}

/** Geometric random walk with roughly normal steps (sum of six uniforms). */
function randomWalk(seed: number, n = 300, vol = 0.004): Bar[] {
  const r = rng(seed);
  const g = () => {
    let u = 0;
    for (let k = 0; k < 6; k++) u += r();
    return (u - 3) / Math.sqrt(0.5);
  };
  let p = 100;
  const out: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o * Math.exp(vol * g());
    const h = Math.max(o, c) * (1 + Math.abs(vol * g()) * 0.5);
    const l = Math.min(o, c) * (1 - Math.abs(vol * g()) * 0.5);
    out.push({ time: T0 + i * STEP, open: o, high: h, low: l, close: c, volume: 1 });
    p = c;
  }
  return out;
}

/** Thin tape: price steps only every 8th bar (by up to ±0.4%) and every other
 *  candle is flat (open = high = low = close). ATR collapses on this shape, so
 *  it exercises the guards that do not depend on ATR. */
function sparseWalk(seed: number, n = 300): Bar[] {
  const r = rng(seed);
  let p = 100;
  const out: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const o = p;
    if (i % 8 === 0) p = p * (1 + (r() - 0.5) * 0.008);
    out.push({
      time: T0 + i * STEP,
      open: o,
      high: Math.max(o, p),
      low: Math.min(o, p),
      close: p,
      volume: 0,
    });
  }
  return out;
}

type Expect = { kind: DetectionKind; state: PatternState } | null;

const CASES: { name: string; bars: Bar[]; expect: Expect }[] = [
  // ── must detect exactly one pattern, in the stated state ──
  {
    name: "doubleTopConfirmed",
    bars: path([[0, 80], [60, 120], [75, 108], [90, 119.5], [102, 105]]),
    expect: { kind: "double-top", state: "confirmed" },
  },
  {
    name: "doubleTopForming",
    bars: path([[0, 80], [60, 120], [75, 108], [90, 119.5], [97, 112]]),
    expect: { kind: "double-top", state: "forming" },
  },
  {
    name: "doubleBottomConfirmed",
    bars: path([[0, 140], [60, 100], [75, 112], [90, 100.5], [102, 115]]),
    expect: { kind: "double-bottom", state: "confirmed" },
  },
  {
    name: "doubleBottomForming",
    bars: path([[0, 140], [60, 100], [75, 112], [90, 100.5], [97, 108]]),
    expect: { kind: "double-bottom", state: "forming" },
  },
  {
    name: "hsConfirmed",
    bars: path([[0, 70], [50, 110], [60, 100], [72, 122], [84, 101], [94, 110.5], [106, 97]]),
    expect: { kind: "head-and-shoulders", state: "confirmed" },
  },
  {
    name: "hsForming",
    bars: path([[0, 70], [50, 110], [60, 100], [72, 122], [84, 101], [94, 110.5], [100, 104]]),
    expect: { kind: "head-and-shoulders", state: "forming" },
  },
  { name: "cupConfirmed", bars: cupPath({ tail: 4 }), expect: { kind: "cup-and-handle", state: "confirmed" } },
  {
    name: "cupForming",
    bars: cupPath({ tail: 3, breakout: false }),
    expect: { kind: "cup-and-handle", state: "forming" },
  },
  // ── must return [] ──
  { name: "uptrend", bars: path([[0, 80], [200, 160]]), expect: null },
  { name: "downtrend", bars: path([[0, 160], [200, 80]]), expect: null },
  { name: "flat", bars: path([[0, 100], [200, 100]]), expect: null },
  {
    name: "spike",
    bars: path([[0, 100], [100, 100], [103, 125], [106, 100], [200, 100]]),
    expect: null,
  },
  { name: "tooShort (39 bars)", bars: path([[0, 100], [19, 110], [38, 100]]), expect: null },
  {
    name: "topsUnequal",
    bars: path([[0, 80], [60, 120], [75, 108], [90, 114], [102, 105]]),
    expect: null,
  },
  {
    name: "topsNoPriorRise",
    bars: path([[0, 121], [40, 112], [60, 120], [75, 108], [90, 119.5], [102, 105]]),
    expect: null,
  },
  {
    name: "doubleTopBusted",
    bars: path([[0, 80], [60, 120], [75, 108], [90, 119.5], [97, 112], [110, 126]]),
    expect: null,
  },
  {
    name: "hsHeadTooLow",
    bars: path([[0, 70], [50, 110], [60, 100], [72, 111], [84, 101], [94, 110.5], [106, 97]]),
    expect: null,
  },
  {
    name: "hsLopsided",
    bars: path([[0, 70], [50, 110], [60, 100], [72, 122], [84, 101], [94, 117], [106, 97]]),
    expect: null,
  },
  { name: "vBottom", bars: vBottom(), expect: null },
  { name: "cupDeepHandle", bars: cupPath({ tail: 4, handleLow: 106 }), expect: null },
];

let failures = 0;
const line = (ok: boolean, name: string, detail: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(24)} ${detail}`);
};

for (const c of CASES) {
  const found = detectPatterns(c.bars);
  const times = new Set(c.bars.map((b) => b.time));
  const got = found.length
    ? found.map((d) => `${d.kind}/${d.state}/${d.confidence.toFixed(2)}`).join(", ")
    : "[]";
  const problems: string[] = [];
  if (c.expect === null) {
    if (found.length) problems.push("expected []");
  } else {
    if (found.length !== 1) problems.push(`expected exactly 1 detection, got ${found.length}`);
    const d = found[0];
    if (d && (d.kind !== c.expect.kind || d.state !== c.expect.state))
      problems.push(`expected ${c.expect.kind}/${c.expect.state}`);
  }
  // Shape invariants on whatever was emitted: the overlay can only anchor to
  // real bar times, and it keys zones by role.
  for (const d of found) {
    const anchors = [
      d.fromTime,
      d.toTime,
      d.detectedAt,
      ...d.outline.flat().map((p) => p.time),
      ...d.zones.flatMap((z) => [z.fromTime, z.toTime]),
    ];
    if (anchors.some((t) => !times.has(t))) problems.push("an anchor is not a bar time");
    if (!(d.confidence >= 0 && d.confidence <= 1)) problems.push("confidence outside 0..1");
    if (d.zones.map((z) => z.role).join() !== "entry,exit") problems.push("zones are not entry+exit");
    if (d.zones.some((z) => !(z.low <= z.high))) problems.push("zone low > high");
    if (d.outline.some((l) => l.length < 2)) problems.push("outline line under 2 points");
    if (!d.why.some((w) => w.includes(d.state === "confirmed" ? "confirmed" : "still forming")))
      problems.push("why text does not state the state");
    if (!d.why.some((w) => w.includes("measured move") && w.includes("%")))
      problems.push("why text lacks the measured move in %");
    if (!d.why.some((w) => w.includes("measured move") && w.includes("estimated")))
      problems.push("the measured move is not worded as estimated");
  }
  line(
    problems.length === 0,
    c.name,
    `${String(c.bars.length).padStart(3)} bars, ${String(zigzagPivots(c.bars).length).padStart(2)} pivots -> ${got}${problems.length ? `  [${problems.join("; ")}]` : ""}`
  );
}

// Twenty seeded random walks. Target 0 detections; at most 1 is tolerable.
const SEEDS = Array.from({ length: 20 }, (_, k) => k + 1);
const fired: string[] = [];
for (const seed of SEEDS) {
  const found = detectPatterns(randomWalk(seed));
  if (found.length) fired.push(`seed ${seed}: ${found.map((d) => `${d.kind}/${d.state}`).join(", ")}`);
}
line(
  fired.length <= 1,
  "randomWalk x20",
  `${fired.length}/20 walks produced a detection (target 0, tolerated 1)${fired.length ? ` — ${fired.join(" | ")}` : ""}`
);

// Twenty seeded thin-tape walks, same bar: target 0, at most 1 tolerated.
{
  const hits: string[] = [];
  for (const seed of SEEDS) {
    const found = detectPatterns(sparseWalk(seed));
    if (found.length) hits.push(`seed ${seed}: ${found.map((d) => `${d.kind}/${d.state}`).join(", ")}`);
  }
  line(
    hits.length <= 1,
    "sparseWalk x20",
    `${hits.length}/20 thin-tape walks produced a detection (target 0, tolerated 1)${hits.length ? ` — ${hits.join(" | ")}` : ""}`
  );
}

// Unusable input returns [] without throwing, and barsAreUsable says why.
{
  const good = CASES[0].bars;
  const mutate = (f: (b: Bar[]) => void) => {
    const copy = good.map((x) => ({ ...x }));
    f(copy);
    return copy;
  };
  const bad: [string, Bar[]][] = [
    ["NaN bar", mutate((b) => (b[5] = { ...b[5], open: NaN, high: NaN, low: NaN, close: NaN }))],
    ["null close", mutate((b) => ((b[5] as unknown as { close: null }).close = null))],
    ["missing bar", mutate((b) => ((b as unknown as undefined[])[80] = undefined))],
    ["duplicate times", mutate((b) => b.forEach((x) => (x.time = T0)))],
    ["reversed order", [...good].reverse()],
    ["high below low", mutate((b) => b.forEach((x) => ([x.high, x.low] = [x.low, x.high])))],
  ];
  for (const [name, bars] of bad) {
    let got = "";
    let ok = false;
    try {
      const found = detectPatterns(bars);
      ok = found.length === 0 && !barsAreUsable(bars);
      got = `${found.length} detection(s), barsAreUsable=${barsAreUsable(bars)}`;
    } catch (e) {
      got = `threw: ${(e as Error).message}`;
    }
    line(ok, `badInput: ${name}`, got);
  }
  line(barsAreUsable(good), "goodInput usable", `barsAreUsable=${barsAreUsable(good)}`);
}

// Same input, same output: ids must be stable across re-runs so a selection
// survives a refresh.
{
  const bars = CASES[0].bars;
  const a = JSON.stringify(detectPatterns(bars));
  const b = JSON.stringify(detectPatterns(bars.map((x) => ({ ...x }))));
  line(a === b, "deterministic", a === b ? "two runs are identical" : "two runs differ");
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
