// Self-check for the chart's candle sizes (candleSizes.ts): which size fits
// which window, what each window is drawn in, and how candles are cut.
// Run:
//   npx tsx src/lib/marketTokens/candleSizes.check.ts
// Pure: fetches nothing, stores nothing.
import {
  CANDLE_GROUPS,
  CANDLE_MS,
  CHART_WINDOWS,
  candleCount,
  candleLabel,
  candleStart,
  chartSpan,
  cutCandles,
  drawnSize,
  isCandleSize,
  joinCandles,
  moveName,
  ownSize,
  spanWords,
  windowOf,
  type Candle,
  type CandleSize,
  type Tick,
} from "./candleSizes";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL  ${name}\n      got: ${JSON.stringify(got)}`);
  }
}

const S = 1_000;
const M = 60 * S;
const H = 60 * M;
const D = 24 * H;
const SIZES = CANDLE_GROUPS.flatMap((g) => [...g.sizes]) as CandleSize[];
const WINDOWS = CHART_WINDOWS;

// ── The drawer's words and order: the reference's ──
check(
  "four groups, twelve sizes, as FOMO's drawer lists them",
  CANDLE_GROUPS.map((g) => `${g.name} ${g.sizes.map(candleLabel).join(" ")}`).join(" | ") ===
    "Seconds 1s 15s 30s | Minutes 1m 5m 15m 30m | Hours 1h 4h 12h | Days 1D 1W",
  CANDLE_GROUPS.map((g) => g.sizes.map(candleLabel))
);
check("only these are sizes", SIZES.every(isCandleSize) && !["2m", "", "1M", "toString", null, 60].some(isCandleSize), "sizes");

// ── Every size can be picked, from every window, and is then really drawn ──
for (const from of WINDOWS) {
  for (const size of SIZES) {
    const to = windowOf(size, from, null);
    check(`${size} picked on ${from} has a window that draws it`, to !== null && drawnSize(to, size, null, false) === size, to);
  }
}
check("a size the window holds leaves the window alone", windowOf("30s", "1h", null) === "1h" && windowOf("1m", "4h", null) === "4h", "stays");
check(
  "one it cannot hold goes to the nearest that can",
  windowOf("1s", "all", null) === "live" &&
    windowOf("1s", "1h", null) === "live" &&
    windowOf("5m", "live", null) === "1h" &&
    windowOf("15m", "1h", null) === "4h" &&
    windowOf("1h", "4h", null) === "all" &&
    windowOf("5m", "all", null) === "4h",
  [windowOf("1s", "all", null), windowOf("5m", "live", null), windowOf("15m", "1h", null), windowOf("5m", "all", null)]
);
for (const w of ["1h", "4h"] as const) {
  const ms = w === "1h" ? H : 4 * H;
  for (const size of SIZES) {
    const n = candleCount(w, size, null);
    if (n !== null) check(`${w} in ${size} candles is ${w} long`, n * CANDLE_MS[size] === ms, n);
  }
}
check("no window is drawn with more candles than a phone can show", WINDOWS.every((w) => SIZES.every((s) => (candleCount(w, s, null) ?? 0) <= 365)), "most");

// ── By the token's age ──
check(
  "ALL holds the whole life of a young token, in candles of its own scale",
  ownSize("all", 3 * H, true) === "1m" &&
    ownSize("all", 10 * H, false) === "5m" &&
    ownSize("all", 2 * D, false) === "15m" &&
    ownSize("all", 4 * D, true) === "30m" &&
    ownSize("all", 9 * D, false) === "1h" &&
    ownSize("all", 30 * D, false) === "4h" &&
    ownSize("all", 100 * D, false) === "12h" &&
    ownSize("all", 900 * D, false) === "1d" &&
    ownSize("all", null, false) === "1d",
  [3 * H, 10 * H, 2 * D, 4 * D, 9 * D, 30 * D, 100 * D, 900 * D].map((age) => ownSize("all", age, false))
);
check("five-minute candles stay on ALL for a token ten hours old", windowOf("5m", "all", 10 * H) === "all" && candleCount("all", "5m", 10 * H) === 240, windowOf("5m", "all", 10 * H));
check("a week's candle needs a month of life", windowOf("1w", "all", 3 * D) === null && windowOf("1w", "1h", 40 * D) === "all", [windowOf("1w", "all", 3 * D)]);
check("a pick this token cannot be drawn in gives way to the window's own", drawnSize("all", "1w", 3 * D, false) === "30m" && drawnSize("1h", "1w", null, false) === "1m", drawnSize("all", "1w", 3 * D, false));
check("LIVE is finer where the trades are our own", ownSize("live", null, true) === "15s" && ownSize("live", null, false) === "1m", "live");

// ── What the move is named for ──
check("a window that is covered keeps its name", moveName("1h", "1m", 60, null) === "1h" && moveName("4h", "5m", 48, null) === "4h" && moveName("live", "1s", 90, null) === "live", "names");
check("ALL in one-hour candles of an old token is its last ten days", moveName("all", "1h", 240, 900 * D) === "10d" && moveName("all", "4h", 240, null) === "40d" && moveName("all", "12h", 240, null) === "120d", moveName("all", "1h", 240, 900 * D));
check("and ALL when they do reach its start", moveName("all", "1h", 200, 9 * D) === "all" && moveName("all", "1h", 240, 10 * D) === "all" && moveName("all", "1d", 365, null) === "all" && moveName("all", "1d", 250, 900 * D) === "all", moveName("all", "1h", 240, 10 * D));
check("a year of days, of a token known to be older, is a year", moveName("all", "1d", 365, 900 * D) === "1y" && moveName("all", "1w", 156, 1500 * D) === "2y", moveName("all", "1d", 365, 900 * D));
check("an hour cut from a busy pool's last trades is the minutes they cover", moveName("1h", "30s", 12, null) === "6m" && moveName("1h", "30s", 118, null) === "1h", moveName("1h", "30s", 12, null));
check("a stretch of time in words", [90 * S, 6 * M, 59 * M, 100 * M, 10 * H, 35 * H, 40 * H, 10 * D, 365 * D, 800 * D].map(spanWords).join() === "2m,6m,59m,2h,10h,35h,2d,10d,1y,2y", [90 * S, 6 * M, 59 * M, 100 * M, 10 * H, 35 * H, 40 * H, 10 * D, 365 * D, 800 * D].map(spanWords));

check("how wide the window is: LIVE by its size, ALL by what there is", chartSpan("live", "1s", 90, null) === 4 * M && chartSpan("live", "1m", 30, null) === 30 * M && chartSpan("1h", "5m", 12, null) === H && chartSpan("all", "15m", 40, 10 * H) === 10 * H, [chartSpan("live", "1s", 90, null), chartSpan("all", "15m", 40, 10 * H)]);

// ── On the clock ──
const at = (iso: string) => Date.parse(iso);
check("a four-hour candle starts at 00, 04, 08 …", candleStart(at("2026-12-26T09:31:12Z"), "4h") === at("2026-12-26T08:00:00Z"), new Date(candleStart(at("2026-12-26T09:31:12Z"), "4h")));
check("fifteen seconds", candleStart(at("2026-12-26T09:31:44.900Z"), "15s") === at("2026-12-26T09:31:30Z"), "15s");
check("a week starts on its Monday", candleStart(at("2026-12-26T09:31:12Z"), "1w") === at("2026-12-21T00:00:00Z") && candleStart(at("2026-12-21T00:00:00Z"), "1w") === at("2026-12-21T00:00:00Z") && candleStart(at("2026-12-20T23:59:59Z"), "1w") === at("2026-12-14T00:00:00Z"), new Date(candleStart(at("2026-12-26T09:31:12Z"), "1w")));

// ── Joined ──
{
  const quarter = (n: number, o: number, h: number, l: number, c: number): Candle => ({ t: at("2026-12-26T09:00:00Z") + n * 15 * M, o, h, l, c, v: 1 });
  const halves = joinCandles([quarter(1, 5, 6, 4, 5.5), quarter(2, 5.5, 9, 5, 8), quarter(3, 8, 8.5, 2, 3), quarter(4, 3, 3, 3, 3)], "30m");
  check("quarter hours into halves, on the clock", halves.length === 3 && halves[0].t === at("2026-12-26T09:00:00Z") && halves[1].t === at("2026-12-26T09:30:00Z"), halves);
  check("first open, last close, the furthest either way, all the volume", JSON.stringify(halves[1]) === JSON.stringify({ t: at("2026-12-26T09:30:00Z"), o: 5.5, h: 9, l: 2, c: 3, v: 2 }), halves[1]);
}

// ── Cut from trades ──
{
  const t0 = at("2026-12-26T09:00:00Z");
  const now = t0 + 5 * M + 20 * S;
  const ticks: Tick[] = [
    { t: t0 + 70 * S, p: 10, v: 1 },
    { t: t0 + 80 * S, p: 12, v: 2 },
    { t: t0 + 100 * S, p: 9, v: 3 },
    { t: t0 + 200 * S, p: 11, v: 4 },
  ];
  const cut = cutCandles(ticks, "1m", t0, now, 8);
  check("one candle a minute, up to the one still forming", cut.length === 6 && cut[5].t === t0 + 5 * M && cut.every((c, i) => c.t === t0 + i * M), cut.map((c) => (c.t - t0) / M));
  check("each opens where the last one closed", cut.every((c, i) => i === 0 || c.o === cut[i - 1].c) && cut[0].o === 8, cut.map((c) => [c.o, c.c]));
  check("a minute with trades: its extremes, its last price, its volume", cut[1].o === 8 && cut[1].h === 12 && cut[1].l === 8 && cut[1].c === 9 && cut[1].v === 6, cut[1]);
  check("a minute without is level", cut[2].o === 9 && cut[2].h === 9 && cut[2].l === 9 && cut[2].c === 9 && cut[2].v === 0, cut[2]);
  const born = cutCandles(ticks, "1m", t0, now, null);
  check("with nothing before the first trade, it starts there", born.length === 5 && born[0].t === t0 + M && born[0].o === 10, born[0]);
  check("no trade in it at all: level at the price it had", cutCandles([], "30s", t0, now, 7).length === 11 && cutCandles([], "30s", t0, now, 7).every((c) => c.c === 7 && c.v === 0), cutCandles([], "30s", t0, now, 7).length);
  check("and with no price either, nothing", cutCandles([], "30s", t0, now, null).length === 0, "none");
  const sizes = (["1s", "15s", "30s", "1m", "5m"] as const).map((size) => cutCandles(ticks, size, t0, now, 8));
  check(
    "whatever the size: the same highest, lowest, last price and volume",
    sizes.every((c) => Math.max(...c.map((x) => x.h)) === 12 && Math.min(...c.map((x) => x.l)) === 8 && c[c.length - 1].c === 11 && c.reduce((n, x) => n + x.v, 0) === 10),
    sizes.map((c) => c.length)
  );
  check("one-minute candles joined are the five-minute ones", JSON.stringify(joinCandles(cut, "5m")) === JSON.stringify(sizes[4]), joinCandles(cut, "5m"));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
