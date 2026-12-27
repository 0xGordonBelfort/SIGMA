// Self-check for the phone token page's numbers (phoneTokenMath.ts).
// Run:
//   npx tsx src/components/token/phone/phoneTokenMath.check.ts
// Pure: fetches nothing, stores nothing. The expected strings are the ones on
// the founder's reference screenshots.
import {
  LIVE_LEAD,
  RANGES,
  SAMPLE_HANDLES,
  chartScale,
  countCompact,
  freshest,
  liveTick,
  liveWindow,
  movePct,
  pctAbs,
  ratioNow,
  sampleCandles,
  sampleHolding,
  sampleThesis,
  scaleBy,
  scalePoints,
  studyReadout,
  timeLabel,
  tradeDiscs,
  unitOf,
  usdAxis,
  usdCompact,
  usdCompact3,
  usdFull,
  usdPrice,
  usdTiny,
  withEnd,
  type ChartPoint,
  type TodayValue,
  holderEntry,
} from "./phoneTokenMath";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const pt = (t: number, c: number, o = c): ChartPoint => ({ t, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 0 });

// ── The reference's own figures ─────────────────────────────────────────────
check("price with leading zeros", usdPrice(0.000397) === "$0.000397", usdPrice(0.000397));
check("price in cents", usdPrice(0.0171) === "$0.0171", usdPrice(0.0171));
check("price in dollars", usdPrice(47164.11) === "$47,164.11", usdPrice(47164.11));
check(
  "a tiny price counts its zeros",
  usdTiny(0.0000625) === "$0.0₄625" && usdTiny(0.00006) === "$0.0₄6" && usdTiny(0.00000000000287) === "$0.0₁₁287" && usdTiny(0.00006125, 5) === "$0.0₄6125",
  [usdTiny(0.0000625), usdTiny(0.00006), usdTiny(0.00000000000287), usdTiny(0.00006125, 5)]
);
check("and rounds up over a zero", usdTiny(0.0000999996) === "$0.0₃1" && usdTiny(0.00099999) === "$0.001" && usdTiny(0.0171) === "$0.0171" && usdTiny(0) === "—", [usdTiny(0.0000999996), usdTiny(0.00099999), usdTiny(0.0171), usdTiny(0)]);
check("no price is not $0.00", usdPrice(0) === "—" && usdPrice(null) === "—", [usdPrice(0), usdPrice(null)]);
check("headline cap, three figures", usdCompact3(383_600) === "$384K", usdCompact3(383_600));
check("headline cap in billions keeps its decimals", usdCompact3(2_330_000_000) === "$2.33B", usdCompact3(2_330_000_000));
check("headline cap in tens of millions", usdCompact3(16_500_000) === "$16.5M", usdCompact3(16_500_000));
check("pinned cap, one decimal", `${usdCompact(383_600, 1)} MC` === "$383.6K MC", usdCompact(383_600, 1));
check("an entry cap drops a trailing zero", usdCompact(484_000, 1) === "$484K", usdCompact(484_000, 1));
check("axis labels on a wide range stay short", usdAxis(500_000, 50_000) === "$500K" && usdAxis(450_000, 50_000) === "$450K", [usdAxis(500_000, 50_000), usdAxis(450_000, 50_000)]);
// Exact, too: at three places these read $2.330B, $2.333B, $2.335B, which
// are apart but uneven (the middle one is $2.3325B).
check("axis labels on a tight range tell themselves apart", usdAxis(2_330_000_000, 2_500_000) === "$2.3300B" && usdAxis(2_332_500_000, 2_500_000) === "$2.3325B" && usdAxis(2_335_000_000, 2_500_000) === "$2.3350B", [usdAxis(2_330_000_000, 2_500_000), usdAxis(2_332_500_000, 2_500_000), usdAxis(2_335_000_000, 2_500_000)]);
check("a step of five or one keeps the short form", usdAxis(2_330_000_000, 5_000_000) === "$2.330B" && usdAxis(2_330_000_000, 10_000_000) === "$2.33B", [usdAxis(2_330_000_000, 5_000_000), usdAxis(2_330_000_000, 10_000_000)]);
check("unknown cap is a dash", usdCompact(null) === "—" && usdCompact3(Number.NaN) === "—", [usdCompact(null), usdCompact3(Number.NaN)]);
check("a holder's dollars in full", usdFull(7863.55) === "$7,863.55", usdFull(7863.55));
check("an unknown holding is a dash", usdFull(null) === "—", usdFull(null));
check("a move carries no sign", pctAbs(-28.6) === "28.60%" && pctAbs(51.44) === "51.44%" && pctAbs(29042.56) === "29,042.56%", [pctAbs(-28.6), pctAbs(51.44), pctAbs(29042.56)]);
check("an unknown move is a dash", pctAbs(null) === "—", pctAbs(null));
check("holder count", countCompact(1_600) === "1.6K" && countCompact(188_402) === "188.4K" && countCompact(42) === "42", [countCompact(1_600), countCompact(188_402), countCompact(42)]);

// ── The chart ───────────────────────────────────────────────────────────────
{
  const down = [pt(0, 500_000), pt(1, 450_000), pt(2, 384_000)];
  const m = movePct(down);
  check("the move is first to last", m != null && Math.abs(m - -23.2) < 0.01, m);
  check("one point has no move", movePct([pt(0, 5)]) === null, movePct([pt(0, 5)]));
  check("a series from nothing has no move", movePct([pt(0, 0), pt(1, 5)]) === null, movePct([pt(0, 0), pt(1, 5)]));
  const s = chartScale(down);
  check("the scale holds every candle with air", s.min < 384_000 && s.max > 500_000 && s.min >= 0, s);
  check("the token page's three labels, as its reference", s.ticks.join() === "400000,450000,500000", s.ticks);
  const flat = chartScale([pt(0, 100), pt(1, 100)]);
  check("a flat series still has a band", flat.max > flat.min, flat);
  check("no candles, no labels", chartScale([]).ticks.length === 0, chartScale([]));
  // The indicator lines are drawn over the candles: the scale holds them too.
  const banded = chartScale(down, 230, [620_000, 310_000]);
  check("the scale makes room for the indicator lines", banded.max > 620_000 && banded.min < 310_000 && banded.min >= 0, banded);
  check("an indicator inside the candles' range changes nothing", JSON.stringify(chartScale(down, 230, [450_000, Number.NaN])) === JSON.stringify(s), chartScale(down, 230, [450_000]));
  // The expanded view's reference: a 317px plot from about $350K to $484K
  // carries its labels twenty-five thousand apart.
  const tall = chartScale([pt(0, 360_000), pt(1, 475_000)], 317);
  check("the expanded view's labels stand twenty-five thousand apart, as its reference", tall.ticks.join() === "375000,400000,425000,450000,475000", tall.ticks);
  // Whatever the plot's height, labels never stand closer than the gap.
  let tight = 0;
  for (const px of [60, 110, 230, 317, 449, 700]) {
    for (const [a, b] of [[1, 1.004], [384_000, 500_000], [0.000012, 0.000031], [2.31e9, 2.345e9], [7, 9_000]] as const) {
      const sc = chartScale([pt(0, a), pt(1, b)], px);
      const gapPx = sc.ticks.length > 1 ? ((sc.ticks[1] - sc.ticks[0]) / (sc.max - sc.min)) * px : Infinity;
      if (gapPx < 50 - 1e-6 && px >= 50) tight += 1;
      if (sc.ticks.some((v) => v < sc.min - 1e-9 * sc.max || v > sc.max * (1 + 1e-9))) tight += 100;
    }
  }
  check("labels stand at least the gap apart, and inside the range", tight === 0, tight);
  check("a step of two and a half keeps its last figure", usdAxis(2_317_500_000, 2_500_000) === "$2.3175B" && usdAxis(2_320_000_000, 2_500_000) === "$2.3200B" && usdAxis(475_000, 25_000) === "$475K" && usdAxis(2_500, 2_500) === "$2.5K", [usdAxis(2_317_500_000, 2_500_000), usdAxis(475_000, 25_000), usdAxis(2_500, 2_500)]);
}
{
  check("a reading in the hundreds and thousands is whole", studyReadout(-524) === "-524" && studyReadout(-5465) === "-5,465" && studyReadout(-4941.4) === "-4,941", [studyReadout(-524), studyReadout(-5465)]);
  check("a reading past five figures is compact", studyReadout(857_160) === "857.16K" && studyReadout(-451_870) === "-451.87K" && studyReadout(2_330_000_000) === "2.33B", [studyReadout(857_160), studyReadout(-451_870)]);
  check("a small reading keeps its figures", studyReadout(12.345) === "12.35" && studyReadout(-0.00042) === "-0.000420" && studyReadout(0.25) === "0.250", [studyReadout(12.345), studyReadout(-0.00042), studyReadout(0.25)]);
  check("zero is zero, and nothing is a dash", studyReadout(0) === "0" && studyReadout(-0) === "0" && studyReadout(null) === "—" && studyReadout(Number.NaN) === "—", [studyReadout(0), studyReadout(null)]);
}
{
  const raw = [
    { t: "2026-12-22T23:00:00Z", o: 2, h: 3, l: 1, c: 2 },
    { t: "2026-12-22T23:30:00Z", o: 2, h: 5, l: 2, c: 4 },
  ];
  const scaled = scalePoints(raw, 384_000);
  check("the last close is today's cap", scaled != null && scaled[1].c === 384_000 && scaled[0].c === 192_000, scaled);
  check("times become milliseconds", scaled != null && scaled[0].t === Date.parse(raw[0].t), scaled?.[0].t);
  check("nothing to hang the series from", scalePoints(raw, null) === null && scalePoints(raw, 0) === null, [scalePoints(raw, null), scalePoints(raw, 0)]);
  check("no candles in, none out", (scalePoints([], 5) ?? [1]).length === 0, scalePoints([], 5));
}
{
  // The fixture library's kind of shape: some thirty candles, up 40% with a dip.
  const shape = Array.from({ length: 31 }, (_, i) => {
    const o = 100 + i + (i > 12 && i < 18 ? -9 : 0);
    return { t: i, o, h: o * 1.02, l: o * 0.985, c: o + 1.3, v: 10 + (i % 4) };
  });
  const first = shape[0].o;
  const final = shape[30].c;
  for (const [count, step] of [[12, 300_000], [60, 60_000], [240, 15_000]] as const) {
    const cut = sampleCandles(shape, count, step, 9_000_000_000, "mint");
    check(`${count} sample candles, evenly spaced, the last one now`, cut.length === count && cut[count - 1].t === 9_000_000_000 && cut.every((p, i) => i === 0 || p.t - cut[i - 1].t === step), cut.length);
    check(`${count}: the same move as the shape`, Math.abs(cut[0].o - first) < 1e-9 && Math.abs(cut[count - 1].c - final) < 1e-9, [cut[0].o, cut[count - 1].c]);
    check(`${count}: each opens where the last closed, inside its own reach`, cut.every((p, i) => (i === 0 || p.o === cut[i - 1].c) && p.h >= Math.max(p.o, p.c) && p.l <= Math.min(p.o, p.c) && p.l > 0), cut.slice(0, 2));
    check(`${count}: it stays by the shape's path`, Math.max(...cut.map((p) => p.h)) < 145 && Math.min(...cut.map((p) => p.l)) > 90, [Math.max(...cut.map((p) => p.h)), Math.min(...cut.map((p) => p.l))]);
    check(`${count}: some go up, some go down`, cut.some((p) => p.c > p.o) && cut.some((p) => p.c < p.o), count);
    check(`${count}: the same every time`, JSON.stringify(cut) === JSON.stringify(sampleCandles(shape, count, step, 9_000_000_000, "mint")), count);
  }
  check("no shape, no candles", sampleCandles([], 60, 60_000, 1, "mint").length === 0, "none");
}
check("the four ranges, in the reference's order", RANGES.map((r) => r.label).join() === "LIVE,1H,4H,ALL", RANGES.map((r) => r.label));
check("a clock time inside a day", /\d{1,2}:\d{2}\s?(AM|PM)/.test(timeLabel(Date.UTC(2026, 11, 22, 23, 21), 3_600_000)), timeLabel(Date.UTC(2026, 11, 22, 23, 21), 3_600_000));
check("a date beyond a day", /^[A-Z][a-z]{2} \d{1,2}$/.test(timeLabel(Date.UTC(2026, 11, 22, 12), 30 * 86_400_000)), timeLabel(Date.UTC(2026, 11, 22, 12), 30 * 86_400_000));

// ── The sample book (Demo content only) ─────────────────────────────────────
{
  const a = sampleHolding("mint-a", 0, 2_330_000_000);
  const again = sampleHolding("mint-a", 0, 2_330_000_000);
  check("a sample row is the same row every time", a.valueUsd === again.valueUsd && a.entryCapUsd === again.entryCapUsd, a);
  check("the largest sample holder holds thousands, not millions", a.valueUsd > 6_000 && a.valueUsd < 10_000, a.valueUsd);
  const book = Array.from({ length: 12 }, (_, i) => sampleHolding("mint-a", i, 2_330_000_000).valueUsd);
  check("the book falls away from the top", book.every((v, i) => i === 0 || v < book[i - 1] * 1.05) && book[11] < book[0] / 5, book);
  check("to the cent", book.every((v) => Math.round(v * 100) === v * 100 || Math.abs(Math.round(v * 100) - v * 100) < 1e-6), book.slice(0, 3));
  check("the move agrees with the entry", a.entryCapUsd != null && a.movePct != null && Math.abs(a.movePct - ((2_330_000_000 - a.entryCapUsd) / a.entryCapUsd) * 100) < 1e-9, a);
  const called = sampleHolding("mint-a", 1, 1_840_000_000, 780_000_000);
  check("a thesis writer's own call is their entry", called.entryCapUsd === 780_000_000 && called.movePct != null && Math.abs(called.movePct - 135.897) < 0.01, called);
  check("no cap, no entry and no move", sampleHolding("mint-a", 2, null).entryCapUsd === null && sampleHolding("mint-a", 2, null).movePct === null, sampleHolding("mint-a", 2, null));
  check("another token has another book", sampleHolding("mint-b", 0, 2_330_000_000).valueUsd !== a.valueUsd, sampleHolding("mint-b", 0, 2_330_000_000).valueUsd);
}
check("unitOf stays in range", [unitOf(""), unitOf("a"), unitOf("a very long seed string")].every((u) => u >= 0 && u < 1), [unitOf(""), unitOf("a")]);
check("sample handles are plain handles, each once", SAMPLE_HANDLES.every((h) => /^[a-z0-9_]+$/.test(h)) && new Set(SAMPLE_HANDLES).size === SAMPLE_HANDLES.length, SAMPLE_HANDLES.length);
{
  const first = sampleThesis("mint-a", 0);
  check("the largest sample holder always has a thesis", first != null && first.text.length > 20 && first.hoursAgo >= 1 && first.hearts >= 2, first);
  const withOne = Array.from({ length: 24 }, (_, i) => sampleThesis("mint-a", i)).filter(Boolean).length;
  check("about half of the rest have one", withOne >= 6 && withOne <= 20, withOne);
  check("the same row, the same thesis", JSON.stringify(sampleThesis("mint-a", 3)) === JSON.stringify(sampleThesis("mint-a", 3)), sampleThesis("mint-a", 3));
}

// ── A real holder's entry, from the ledger's ratio ───────────────────────
{
  const close = (a: number | null, b: number) => a !== null && Math.abs(a - b) <= Math.abs(b) * 1e-9 + 1e-9;
  const half = holderEntry(0.5, 1_000_000_000);
  check("entered at half today's price: half the cap, up 100%", close(half.entryCapUsd, 500_000_000) && close(half.movePct, 100), half);
  const twice = holderEntry(2, 1_000_000_000);
  check("entered at twice today's price: twice the cap, down 50%", close(twice.entryCapUsd, 2_000_000_000) && close(twice.movePct, -50), twice);
  const flat = holderEntry(1, 740_000_000);
  check("entered at today's price: today's cap, no move", close(flat.entryCapUsd, 740_000_000) && close(flat.movePct, 0), flat);
  const noCap = holderEntry(0.8, null);
  check("no market cap today: the move is still known, the entry cap is not", noCap.entryCapUsd === null && close(noCap.movePct, 25), noCap);
  check(
    "no ratio, no figures",
    [null, undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY].every((r) => {
      const e = holderEntry(r, 1_000_000);
      return e.entryCapUsd === null && e.movePct === null;
    }),
    holderEntry(null, 1_000_000)
  );
}

// ── The chart's buy and sell discs ──
{
  const times = [0, 60, 120, 180];
  const j = (v: unknown) => JSON.stringify(v);
  const three = tradeDiscs([{ t: 5, side: "buy" }, { t: 62, side: "sell" }, { t: 170, side: "buy" }], times);
  check("each trade lands on the candle nearest its moment", j(three) === j([{ at: 0, side: "buy" }, { at: 1, side: "sell" }, { at: 3, side: "buy" }]), three);
  const lastBuy = tradeDiscs([{ t: 58, side: "buy" }, { t: 61, side: "sell" }, { t: 64, side: "buy" }], times);
  const lastSell = tradeDiscs([{ t: 58, side: "buy" }, { t: 64, side: "buy" }, { t: 66, side: "sell" }], times);
  check("one disc a candle: its latest trade's", j(lastBuy) === j([{ at: 1, side: "buy" }]) && j(lastSell) === j([{ at: 1, side: "sell" }]), [lastBuy, lastSell]);
  const shuffled = tradeDiscs([{ t: 64, side: "buy" }, { t: 58, side: "sell" }], times);
  check("the latest by its moment, whatever order the tape came in", j(shuffled) === j([{ at: 1, side: "buy" }]), shuffled);
  const half = [tradeDiscs([{ t: 30, side: "sell" }], times)[0].at, tradeDiscs([{ t: 31, side: "sell" }], times)[0].at];
  check("halfway between two candles: the earlier", half[0] === 0 && half[1] === 1, half);
  const ends = [tradeDiscs([{ t: -500, side: "buy" }], times)[0].at, tradeDiscs([{ t: 9000, side: "buy" }], times)[0].at];
  check("before the first candle and after the last", ends[0] === 0 && ends[1] === 3, ends);
  const day = tradeDiscs(
    Array.from({ length: 50 }, (_, i) => ({ t: 171 + i * 0.1, side: i % 2 === 0 ? ("buy" as const) : ("sell" as const) })),
    times
  );
  check("a year's chart: a day's tape is one disc on the last candle", j(day) === j([{ at: 3, side: "sell" }]), day);
  const mixed = tradeDiscs([{ t: 175, side: "buy" }, { t: 3, side: "sell" }, { t: 118, side: "buy" }, { t: 59, side: "sell" }], times);
  check("the discs come back in time order", j(mixed.map((d) => d.at)) === j([0, 1, 2, 3]), mixed);
  const none = [tradeDiscs([{ t: 5, side: "buy" }], []).length, tradeDiscs([], times).length];
  check("no candles, or no trades: no discs", none[0] === 0 && none[1] === 0, none);
  const timeless = tradeDiscs([{ t: Number.NaN, side: "buy" }], times);
  check("a trade with no moment is not drawn", timeless.length === 0, timeless);
  const lone = tradeDiscs([{ t: 1, side: "sell" }, { t: 999, side: "buy" }], [50]);
  check("one candle takes every trade", j(lone) === j([{ at: 0, side: "buy" }]), lone);
}

// ── LIVE ──
{
  const raw = [
    { t: 1000, o: 1, h: 2, l: 1, c: 2, v: 5 },
    { t: 2000, o: 2, h: 4, l: 2, c: 4, v: 0 },
  ];
  const pinned = scalePoints(raw, 100);
  const held = scaleBy(raw, 25);
  check("a held factor scales as the first read did", JSON.stringify(pinned) === JSON.stringify(held), held);
  // The next read of the same token: its close has moved, and so does the line's end.
  const later = scaleBy([...raw, { t: 3000, o: 4, h: 4.4, l: 4, c: 4.4, v: 1 }], 25);
  check("a later close moves the line's end, and is not pinned back", Math.abs(later[later.length - 1].c - 110) < 1e-9 && later[1].c === 100, later[later.length - 1]);
  check("the gap is small and is a gap", LIVE_LEAD > 0.03 && LIVE_LEAD < 0.2, LIVE_LEAD);
  const young = liveWindow(1_000_000, 1_500_000, 1_560_000, 900_000);
  check("LIVE's window ends now and reaches back its length", young.t1 === 1_560_000 && young.t0 === 1_560_000 - 900_000, young);
  const ahead = liveWindow(1_000_000, 1_570_000, 1_560_000, 900_000);
  check("a candle stamped ahead of the clock ends the window", ahead.t1 === 1_570_000 && ahead.t0 === 1_570_000 - 900_000, ahead);
  const sparse = liveWindow(100_000, 5_000_000, 5_060_000, 900_000);
  check("a source's longer window is drawn whole", sparse.t0 === 100_000 && sparse.t1 === 5_060_000, sparse);
  // The sample's tick: small, either way, and never far from the page's figure.
  let v = 100;
  let lo = v;
  let hi = v;
  let seed = 7;
  let ups = 0;
  let downs = 0;
  for (let i = 0; i < 5000; i += 1) {
    seed = (seed * 16807) % 2147483647;
    const next = liveTick(v, 100, seed / 2147483647);
    if (next > v) ups += 1;
    else if (next < v) downs += 1;
    v = next;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  check("the sample's line moves both ways", ups > 1500 && downs > 1500, { ups, downs });
  check("the sample's line stays about the page's figure", lo > 96 && hi < 104, { lo, hi });
  check("a tick is a small step", Math.abs(liveTick(100, 100, 0.999) - 100) < 0.25 && Math.abs(liveTick(100, 100, 0) - 100) < 0.25, [liveTick(100, 100, 0.999), liveTick(100, 100, 0)]);
  check("a line away from the figure is pulled back toward it", liveTick(110, 100, 0.5) < 110 && liveTick(90, 100, 0.5) > 90, [liveTick(110, 100, 0.5), liveTick(90, 100, 0.5)]);
  check("no figure, no tick", liveTick(5, 0, 0.5) === 5 && liveTick(5, Number.NaN, 0.5) === 5, liveTick(5, 0, 0.5));
}

// ── A ratio, and the price it was read at ──
{
  const near = (x: number | null, y: number) => x !== null && Math.abs(x - y) <= Math.abs(y) * 1e-9;
  // Read at $740M: they came in at half of that. The price then goes to $814M.
  const then = holderEntry(ratioNow(0.5, 740e6, 740e6), 740e6);
  const now = holderEntry(ratioNow(0.5, 740e6, 814e6), 814e6);
  check("as it is read, a ratio is what it was", near(ratioNow(0.5, 740e6, 740e6), 0.5) && near(then.entryCapUsd, 370e6) && near(then.movePct, 100), then);
  check("the price moves: the entry stays, the gain moves", near(now.entryCapUsd, 370e6) && near(now.movePct, 120), now);
  const under = holderEntry(ratioNow(0.5, 740e6, 296e6), 296e6);
  check("and moves to a loss under the entry", near(under.entryCapUsd, 370e6) && near(under.movePct, -20), under);
  check("a market cap not known: the ratio as it came", ratioNow(0.5, null, 740e6) === 0.5 && ratioNow(0.5, 740e6, null) === 0.5 && ratioNow(0.5, 0, 740e6) === 0.5, ratioNow(0.5, null, 740e6));
  check("no ratio stays no ratio", [null, undefined, 0, -1, Number.NaN].every((r) => ratioNow(r, 740e6, 814e6) === null), ratioNow(null, 740e6, 814e6));

  // A sample holder, the same: made from the cap the page opened with.
  const opened = sampleHolding("mint-a", 3, 740e6);
  const later = sampleHolding("mint-a", 3, 740e6, null, 814e6);
  check("a sample holder's entry stays as the price moves", opened.entryCapUsd !== null && near(later.entryCapUsd, opened.entryCapUsd), [opened, later]);
  check("what they hold moves with it", near(later.valueUsd, opened.valueUsd * 1.1), [opened.valueUsd, later.valueUsd]);
  check("and so does their gain", later.entryCapUsd !== null && near(later.movePct, (814e6 / later.entryCapUsd - 1) * 100), later);
  const same = sampleHolding("mint-a", 3, 740e6, null, 740e6);
  check("with the price where it opened, nothing changes", JSON.stringify(same) === JSON.stringify(opened), same);
}

// ── Today's value, whichever window it was read on ──
{
  const at = (value: number, asOf: number, sample = false): TodayValue => ({ value, asOf, sample });
  check("the first reading is today's value", freshest(null, at(740, 100))?.value === 740, freshest(null, at(740, 100)));
  check("a later reading takes its place", freshest(at(740, 100), at(745, 160))?.value === 745, freshest(at(740, 100), at(745, 160)));
  check("LIVE to ALL: an answer that may be older does not", freshest(at(745, 160), at(730, 40))?.value === 745, freshest(at(745, 160), at(730, 40)));
  check("a sample never stands in for a real reading, however new", freshest(at(745, 160), at(9, 999, true))?.value === 745, freshest(at(745, 160), at(9, 999, true)));
  check("a real reading takes a sample's place, however old", freshest(at(9, 999, true), at(745, 160))?.value === 745, freshest(at(9, 999, true), at(745, 160)));
  check("the sample's opening figure gives way to where LIVE has ticked", freshest(at(738, 500, true), at(740, 0, true))?.value === 738, freshest(at(738, 500, true), at(740, 0, true)));
  check("nothing read, nothing changes", freshest(at(745, 160), null)?.value === 745 && freshest(at(745, 160), at(0, 999))?.value === 745 && freshest(at(745, 160), at(Number.NaN, 999))?.value === 745, freshest(at(745, 160), at(0, 999)));

  const candle = (t: number, o: number, h: number, l: number, c: number): ChartPoint => ({ t, o, h, l, c, v: 1 });
  const series = [candle(1, 10, 12, 9, 11), candle(2, 11, 13, 10, 12)];
  const up = withEnd(series, 15);
  check("the forming candle closes on today's value, and reaches it", up[1].c === 15 && up[1].h === 15 && up[1].l === 10 && up[1].o === 11, up[1]);
  const down = withEnd(series, 8);
  check("under its low as well", down[1].c === 8 && down[1].l === 8 && down[1].h === 13, down[1]);
  check("the candles before it are left alone", up[0] === series[0] && series[1].c === 12, up[0]);
  check("already there, or nothing to end on: the same series", withEnd(series, 12) === series && withEnd(series, 0) === series && withEnd([], 5).length === 0, withEnd(series, 12));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
