// Self-check for the Confidence overlay's geometry (ConfidenceOverlay.tsx
// overlayGeometry): the score's overlays in, shapes on the plot out. Pure: a
// fake plot map stands in for the chart, so nothing is opened, read or sent.
// Run:
//   npx tsx src/features/max-ai/standalone/confidenceOverlay.check.ts
import type { ConfidenceOverlay } from "../confidence/types";
import {
  FIB_LEVEL_LINE,
  FIB_ZONE_FILL,
  FIB_ZONE_LINE,
  LSOB_FILL,
  LSOB_STROKE,
  MARKER_MIN_PX,
  anchorX,
  overlayGeometry,
  type DrawnLabel,
  type PlotMap,
} from "./ConfidenceOverlay";
import { timeSpanFromBars } from "../adapters/timeSpan";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

// A 400 × 300 plot whose candles run from t=1000 to t=2000 (x 0 → 400) and
// whose price axis puts price p at y = 300 − p.
const W = 400;
const H = 300;
const FIRST = 1000;
const LAST = 2000;
const xOf = (t: number) => (t - FIRST) * 0.4;
const plot = (over: Partial<PlotMap> = {}): PlotMap => ({
  x: (t, orFirst = false) => (t >= FIRST && t <= LAST ? xOf(t) : orFirst && t < FIRST ? 0 : null),
  y: (p) => H - p,
  width: W,
  height: H,
  ...over,
});

const lsob = (over: Partial<Extract<ConfidenceOverlay, { kind: "lsob" }>> = {}): ConfidenceOverlay => ({
  kind: "lsob",
  id: "z1",
  bias: "bullish",
  fromTime: 1500,
  low: 100,
  high: 150,
  stop: 95,
  state: "waiting",
  label: "LSOB bull",
  ...over,
});

// ── Levels (support and resistance) ────────────────────────────────────────
{
  const g = overlayGeometry([{ kind: "levels", id: "lv", tf: "4H", support: 80, resistance: 220 }], plot());
  const sup = g.lines.find((l) => l.key === "lv:support");
  const res = g.lines.find((l) => l.key === "lv:resistance");
  check(
    "levels: support and resistance run across the whole plot, solid, in the market's colours",
    sup?.x1 === 0 && sup.x2 === W && sup.y === H - 80 && sup.dashed === false && res?.y === H - 220 && sup.color !== res.color,
    { sup, res }
  );
  const texts = g.labels.map((l) => l.text);
  check("levels: each is named for its timeframe ('4H support', '4H resistance')", texts.includes("4H support") && texts.includes("4H resistance"), texts);
  const one = overlayGeometry([{ kind: "levels", id: "lv", tf: "1W", support: null, resistance: 220 }], plot());
  check("levels: a side the score has no level for is not drawn", one.lines.length === 1 && one.lines[0].key === "lv:resistance", one.lines.map((l) => l.key));
  const off = overlayGeometry([{ kind: "levels", id: "lv", tf: "4H", support: -50, resistance: 999 }], plot());
  check("levels: a level off the plot is not drawn", off.lines.length === 0, off.lines.length);
}

// ── Sweep blocks ───────────────────────────────────────────────────────────
{
  const g = overlayGeometry([lsob()], plot());
  const r = g.rects[0];
  check("lsob: one rectangle", g.rects.length === 1, g.rects.length);
  check("lsob: from the signal candle", r?.x === 200, r?.x);
  check("lsob: extends to the plot's right edge", r != null && r.x + r.w === W, r && r.x + r.w);
  check("lsob: between the high and the low", r?.y === 150 && r?.h === 50, r && { y: r.y, h: r.h });
  check("lsob: bullish green, faint fill, firmer outline", r?.color === "#4ade80" && r?.fill === LSOB_FILL && r?.stroke === LSOB_STROKE, r);
  const stop = g.lines.find((l) => l.key === "z1:stop");
  check("lsob: the stop dashed over the same span", stop?.dashed === true && stop?.y === 205 && stop?.x1 === 200 && stop?.x2 === W, stop);
  const label = g.labels.find((l) => l.key === "z1:name");
  check("lsob: its label at the rectangle's top-left, inside it", label != null && label.x === 204 && label.y === 152, label);
  const bear = overlayGeometry([lsob({ bias: "bearish" })], plot());
  check("lsob: bearish rose", bear.rects[0]?.color === "#fb7185", bear.rects[0]?.color);
  const older = overlayGeometry([lsob({ fromTime: 400 })], plot());
  check(
    "lsob: begun before the chart's first candle → drawn from that candle, not dropped",
    older.rects[0]?.x === 0 && older.rects[0].x + older.rects[0].w === W,
    older.rects[0]
  );
}

// ── Null mappings and shapes off the plot are skipped ─────────────────────
{
  const noTime = overlayGeometry([lsob()], plot({ x: () => null }));
  check("null time mapping: the block is skipped, label and all", noTime.rects.length + noTime.lines.length + noTime.labels.length === 0, noTime);
  const noPrice = overlayGeometry([lsob()], plot({ y: (p) => (p === 150 ? null : H - p) }));
  check("null price mapping: the block is skipped", noPrice.rects.length === 0 && noPrice.labels.length === 0, noPrice);
  const noStop = overlayGeometry([lsob()], plot({ y: (p) => (p === 95 ? null : H - p) }));
  check("null stop price: the block stays, the stop line goes", noStop.rects.length === 1 && noStop.lines.length === 0, noStop.lines);
  const right = overlayGeometry([lsob()], plot({ x: () => W + 30 }));
  check("anchor right of the plot: skipped", right.rects.length === 0, right.rects);
  const above = overlayGeometry([lsob({ low: 400, high: 450, stop: 395 })], plot());
  check("block wholly above the plot: skipped", above.rects.length === 0 && above.labels.length === 0, above);
  const unplaced: ConfidenceOverlay = {
    kind: "lines",
    id: "hs",
    bias: "bearish",
    label: "Head and shoulders",
    lines: [
      [
        { time: 100, price: 120 },
        { time: 200, price: 160 },
        { time: 300, price: 120 },
      ],
    ],
  };
  const lines = overlayGeometry([unplaced], plot());
  check("lines whose points the chart cannot place: nothing drawn", lines.paths.length === 0 && lines.labels.length === 0, lines);
  const fibNull = overlayGeometry(
    [{ kind: "fib", id: "f", direction: "up", fromTime: 1200, levels: [{ ratio: 0.5, price: 120, inZone: true }], zoneLabel: "Entry 0.5" }],
    plot({ x: () => null })
  );
  check("fib with an anchor the chart cannot place: nothing drawn", fibNull.lines.length + fibNull.rects.length + fibNull.labels.length === 0, fibNull);
}

// ── Connected lines ────────────────────────────────────────────────────────
{
  const hs: ConfidenceOverlay = {
    kind: "lines",
    id: "hs",
    bias: "bearish",
    label: "Head and shoulders",
    lines: [
      [
        { time: 1100, price: 120 },
        { time: 1200, price: 160 },
        { time: 1300, price: 130 },
        { time: 1400, price: 190 },
        { time: 1500, price: 130 },
      ],
      [
        { time: 1150, price: 110 },
        { time: 1550, price: 112 },
      ],
    ],
  };
  const g = overlayGeometry([hs], plot());
  check("lines: one polyline per line", g.paths.length === 2, g.paths.map((p) => p.points));
  check("lines: through every point", g.paths[0]?.points === "40,180 80,140 120,170 160,110 200,170", g.paths[0]?.points);
  check("lines: bias colour", g.paths.every((p) => p.color === "#fb7185"), g.paths.map((p) => p.color));
  const label = g.labels.find((l) => l.key === "hs:name");
  check("lines: label at the first point, above it", label != null && label.x === 40 && label.y + label.h <= 180, label);
  const partly = overlayGeometry(
    [{ ...hs, lines: [[{ time: 500, price: 120 }, ...(hs as Extract<ConfidenceOverlay, { kind: "lines" }>).lines[0].slice(1)]] }],
    plot()
  );
  check("lines: a point before the chart is left out, the rest drawn", partly.paths[0]?.points === "80,140 120,170 160,110 200,170", partly.paths[0]?.points);
}

// ── Double top / bottom markers ────────────────────────────────────────────
{
  const dt: ConfidenceOverlay = {
    kind: "markers",
    id: "dt",
    bias: "bearish",
    label: "Double top",
    marks: [
      { price: 200, fromTime: 1200, toTime: 1700, label: "Tops" },
      { price: 150, fromTime: 1500, toTime: 1505, label: "Neckline" },
    ],
  };
  const g = overlayGeometry([dt], plot());
  const tops = g.lines.find((l) => l.key === "dt:mark0");
  const neck = g.lines.find((l) => l.key === "dt:mark1");
  check("markers: the tops from the first peak to the second", tops?.x1 === 80 && tops?.x2 === 280 && tops?.y === 100, tops);
  check("markers: the first mark solid, the neckline dashed", tops?.dashed === false && neck?.dashed === true, [tops?.dashed, neck?.dashed]);
  check("markers: a mark 2px long is drawn at the minimum length", neck != null && neck.x2 - neck.x1 === MARKER_MIN_PX, neck && neck.x2 - neck.x1);
  check("markers: the short mark stays centred on its span", neck != null && (neck.x1 + neck.x2) / 2 === 201, neck);
  const topsLabel = g.labels.find((l) => l.key === "dt:mark0");
  const name = g.labels.find((l) => l.key === "dt:name");
  check("markers: each mark's label at its left end, on its line", topsLabel != null && topsLabel.x === 80 && topsLabel.y + topsLabel.h <= 100, topsLabel);
  check("markers: the pattern's name above the first mark's label", name != null && topsLabel != null && name.y + name.h <= topsLabel.y, [name, topsLabel]);
  const off = overlayGeometry([dt], plot({ y: () => null }));
  check("markers: prices the chart cannot place are skipped", off.lines.length === 0 && off.labels.length === 0, off);
}

// ── Fibonacci ──────────────────────────────────────────────────────────────
{
  const fib: ConfidenceOverlay = {
    kind: "fib",
    id: "fib",
    direction: "up",
    fromTime: 1200,
    levels: [
      { ratio: 0.236, price: 236, inZone: false },
      { ratio: 0.382, price: 200, inZone: false },
      { ratio: 0.5, price: 170, inZone: true },
      { ratio: 0.618, price: 140, inZone: true },
      { ratio: 0.786, price: 100, inZone: true },
      { ratio: 0.882, price: 70, inZone: false },
      { ratio: 0.941, price: 55, inZone: false },
    ],
    zoneLabel: "Entry 0.5–0.786",
  };
  const g = overlayGeometry([fib], plot());
  const zone = g.lines.filter((l) => [170, 140, 100].includes(H - l.y));
  const rest = g.lines.filter((l) => ![170, 140, 100].includes(H - l.y));
  check("fib: one line per level", g.lines.length === 7, g.lines.length);
  check("fib: every level from the impulse's start to the right edge", g.lines.every((l) => l.x1 === 80 && l.x2 === W), g.lines.map((l) => [l.x1, l.x2]));
  check(
    "fib: the zone's levels emphasised (amber, solid, 1.25px, 0.9)",
    zone.length === 3 && zone.every((l) => l.color === "#eab308" && !l.dashed && l.width === 1.25 && l.opacity === 0.9),
    zone
  );
  check(
    "fib: the other levels faint (grey, dashed, 1px, 0.45)",
    rest.length === 4 && rest.every((l) => l.color === FIB_LEVEL_LINE.color && l.dashed && l.width === 1 && l.opacity === 0.45),
    rest
  );
  check("fib: the zone's lines drawn over the faint ones", g.lines.slice(-3).every((l) => l.color === FIB_ZONE_LINE.color), g.lines.map((l) => l.color));
  const fill = g.rects.find((r) => r.key === "fib:zone");
  check(
    "fib: a light fill between the zone's lowest and highest levels",
    fill != null && fill.y === 130 && fill.h === 70 && fill.fill === FIB_ZONE_FILL && fill.stroke === 0 && fill.x + fill.w === W,
    fill
  );
  const ratios = g.labels.filter((l) => /^0\.\d+$/.test(l.text));
  check("fib: the zone's ratios labelled at the right end, inside the plot", ["0.5", "0.618", "0.786"].every((t) => ratios.some((l) => l.text === t && l.x + l.w <= W && l.x > W - 60)), ratios);
  const zoneName = g.labels.filter((l) => l.text === "Entry 0.5–0.786");
  check("fib: the zone label once, beside the zone", zoneName.length === 1 && zoneName[0].y + zoneName[0].h <= 130 + 1, zoneName);
  const clash = (a: DrawnLabel, b: DrawnLabel) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const clashes = (labels: DrawnLabel[]) =>
    labels.flatMap((a, i) => labels.slice(i + 1).filter((b) => clash(a, b)).map((b) => [a.text, b.text]));
  check("fib: no two labels over each other", clashes(g.labels).length === 0, clashes(g.labels));
  // 0.882 and 0.941 four pixels apart: the second ratio goes under its own
  // line rather than over the first, and never onto another level's label.
  const tight = overlayGeometry(
    [
      {
        ...fib,
        levels: (fib as Extract<ConfidenceOverlay, { kind: "fib" }>).levels.map((l) =>
          l.ratio === 0.941 ? { ...l, price: 66 } : l
        ),
      },
    ],
    plot()
  );
  const r882 = tight.labels.find((l) => l.text === "0.882");
  const r941 = tight.labels.find((l) => l.text === "0.941");
  check("fib: levels 4px apart never print their ratios over each other", clashes(tight.labels).length === 0, clashes(tight.labels));
  check("fib: the crowded ratio moves to the other side of its own line", r882 != null && r941 != null && r941.y >= 234, [r882, r941]);
}

// ── Labels from several overlays stay apart ────────────────────────────────
{
  const g = overlayGeometry([lsob({ id: "a" }), lsob({ id: "b", label: "LSOB bull · retest" })], plot());
  const a = g.labels.find((l) => l.key === "a:name");
  const b = g.labels.find((l) => l.key === "b:name");
  const apart = a != null && b != null && (a.y + a.h <= b.y || b.y + b.h <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x);
  check("two blocks in one place: their labels nudged apart", apart, [a, b]);
  const logo = { id: "logo", x: 200, y: 150, w: 80, h: 16 };
  const kept = overlayGeometry([lsob()], plot(), [logo]).labels.find((l) => l.key === "z1:name");
  check("a label that would land on the chart's logo goes just above it", kept != null && kept.y + kept.h <= logo.y, kept);
  const wall = { id: "logo", x: 0, y: 0, w: W, h: 170 };
  const walled = overlayGeometry([lsob()], plot(), [wall]);
  const none = walled.labels.find((l) => l.key === "z1:name");
  check("no free spot beside the logo: the label is dropped, the block still drawn", none == null && walled.rects.length === 1, {
    label: none ?? null,
    rects: walled.rects.length,
  });
}

// ── Anchors on a chart of another interval ─────────────────────────────────
{
  // The chart shows 4-hour candles (bar centres at open + 2 h, 40 px apart);
  // the score reads 1-hour candles. The span places any instant on the
  // 4-hour axis, so each 1-hour candle's centre (open + 30 min) lands 10 px
  // after the one before: evenly, whichever 4-hour bar it falls in.
  const H4 = 4 * 3600;
  const opens = [0, H4, 2 * H4, 3 * H4];
  const centreX = (t: number) => {
    const i = opens.indexOf(t);
    return i < 0 ? null : 20 + 40 * i;
  };
  const span = { from: 0, to: 4 * H4, toX: (t: number) => (t < 0 || t > 4 * H4 ? null : (t / H4) * 40) };
  const half1h = 1800;
  const xs = [0, 3600, 7200, 10800, H4].map((t) => anchorX(t, half1h, span, centreX));
  const steps = xs.slice(1).map((x, i) => (x ?? 0) - (xs[i] ?? 0));
  check(
    "anchors on a coarser chart: every hourly candle's centre steps the same distance (no zigzag between bar centres and edges)",
    xs.every((x) => x != null) && steps.every((d) => Math.abs(d - steps[0]) < 1e-9) && Math.abs(steps[0] - 10) < 1e-9,
    { xs, steps }
  );
  const same = anchorX(H4, H4 / 2, span, centreX);
  check("on a chart of the score's own interval the centre is the chart's own bar centre", same === centreX(H4), { same, bar: centreX(H4) });
  check("past the span's end it is held to the end", anchorX(4 * H4, half1h, span, centreX) === span.toX(4 * H4), anchorX(4 * H4, half1h, span, centreX));
  check("older than the chart's first candle: the first candle with orFirst, else nothing", anchorX(-H4, half1h, span, centreX, true) === 0 && anchorX(-H4, half1h, span, centreX) === null, null);
  check("without a span: the chart's own bar time", anchorX(H4, half1h, null, centreX) === centreX(H4), null);
}

// ── Anchors on a chart of the score's own interval, with no-trade gaps ─────
{
  // A quiet market's 5-minute chart: the venue sends no candle for an
  // interval without a trade, so the chart's bars skip intervals (3 after the
  // third bar, 6 after the fifth). The chart draws bars by index, 12 px apart,
  // whatever the time between them. Through the REAL time span, a bar
  // followed by a gap is spread over the whole gap, so its centre by time is
  // not its candle's centre; on the score's own interval the anchors must go
  // to the chart's own candles exactly.
  const M5 = 300;
  const times = [0, M5, 2 * M5, 5 * M5, 6 * M5, 12 * M5, 13 * M5];
  const centreX = (t: number) => {
    const i = times.indexOf(t);
    return i < 0 ? null : 6 + 12 * i;
  };
  const span = timeSpanFromBars(times, centreX);
  const exact = times.map((t) => anchorX(t, M5 / 2, span, centreX, false, true));
  check(
    "same interval: every anchor is its own candle's centre, gaps or not",
    exact.every((x, i) => x === centreX(times[i])),
    exact
  );
  const bySpan = anchorX(2 * M5, M5 / 2, span, centreX);
  check(
    "(why) through the span alone, a bar followed by a gap would sit left of its candle",
    bySpan != null && centreX(2 * M5)! - bySpan > 1,
    { bySpan, candle: centreX(2 * M5) }
  );
  const inGap = anchorX(4 * M5, M5 / 2, span, centreX, false, true);
  check("same interval: a time the chart does not hold falls back to the span", inGap != null && inGap > centreX(2 * M5)! && inGap < centreX(5 * M5)!, inGap);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
