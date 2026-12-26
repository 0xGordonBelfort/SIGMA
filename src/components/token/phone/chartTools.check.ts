// Self-check for the phone token chart's indicators and drawings
// (chartIndicators.ts, chartDrawings.ts) and the market feed's pure parts
// (lib/marketTokens/priceHistory.ts).
// Run:
//   npx tsx src/components/token/phone/chartTools.check.ts
// Pure: fetches nothing, stores nothing. The indicator answers are worked by
// hand from the textbook definitions, on series short enough to follow.
import {
  GT_NETWORK,
  HISTORY_MAX,
  HISTORY_RANGES,
  HISTORY_RUNUP,
  TRADES_LISTED,
  historyLimit,
  historyWindow,
  isHistoryRange,
  isTokenAddress,
  ohlcvPath,
  parseOhlcv,
  quietBefore,
  secondsFromTrades,
  toSize,
  upToNow,
} from "@/lib/marketTokens/priceHistory";
import {
  DRAWING_TOOLS,
  FIB_LEVELS,
  distToSegment,
  drawingAt,
  drawingSegments,
  fibValue,
  parseDrawings,
  type DrawPoint,
  type Drawing,
} from "./chartDrawings";
import { INDICATORS, bollinger, ema, macd, rsi, sessionVwap, sma, vwap } from "./chartIndicators";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Math.abs(a - b) < eps;

// ── Indicators ──────────────────────────────────────────────────────────────
{
  const s = sma([1, 2, 3, 4, 5], 3);
  check("SMA: null until it has its candles, then the mean", s[0] === null && s[1] === null && near(s[2], 2) && near(s[3], 3) && near(s[4], 4), s);
}
{
  // EMA 3 of 1..6: seed = mean(1,2,3) = 2, k = 0.5 → 3, 4, 5.
  const e = ema([1, 2, 3, 4, 5, 6], 3);
  check("EMA: seeded with the mean of the first n", e[1] === null && near(e[2], 2) && near(e[3], 3) && near(e[4], 4) && near(e[5], 5), e);
  check("EMA: fewer candles than its length draws nothing", ema([1, 2, 3], 200).every((v) => v === null), ema([1, 2, 3], 200).length);
  check("EMA of a flat series is the series", ema([7, 7, 7, 7, 7], 2).slice(1).every((v) => near(v, 7)), ema([7, 7, 7, 7, 7], 2));
}
{
  // Mean of 2,4,4,4,5,5,7,9 is 5; population sd is 2.
  const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
  check("Bollinger: the mean, and two standard deviations either side", near(b.mid[7], 5) && near(b.upper[7], 9) && near(b.lower[7], 1) && b.mid[6] === null, [b.mid[7], b.upper[7], b.lower[7]]);
  const flat = bollinger([3, 3, 3, 3], 4);
  check("Bollinger on a flat series has no width", near(flat.upper[3], 3) && near(flat.lower[3], 3), [flat.upper[3], flat.lower[3]]);
}
{
  // Typical prices 10 and 20, volumes 1 and 3: (10 + 60) / 4 = 17.5.
  const v = vwap([
    { h: 11, l: 9, c: 10, v: 1 },
    { h: 21, l: 19, c: 20, v: 3 },
  ]);
  check("VWAP: weighted by volume, from the first candle", near(v[0], 10) && near(v[1], 17.5), v);
  const none = vwap([
    { h: 1, l: 1, c: 1, v: 0 },
    { h: 2, l: 2, c: 2, v: 0 },
  ]);
  check("VWAP: no volume, no VWAP", none[0] === null && none[1] === null, none);
}
{
  // The session is the UTC day: the average starts over at midnight.
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const bar = (t: number, p: number, v: number) => ({ t, h: p, l: p, c: p, v });
  const day0 = 20_000 * DAY;
  const s = sessionVwap([bar(day0 + 22 * HOUR, 10, 1), bar(day0 + 23 * HOUR, 20, 3), bar(day0 + 24 * HOUR, 40, 1), bar(day0 + 25 * HOUR, 60, 1)]);
  check("session VWAP runs through the day, weighted by volume", near(s[0], 10) && near(s[1], 17.5), s.slice(0, 2));
  check("session VWAP starts over at UTC midnight", near(s[2], 40) && near(s[3], 50), s.slice(2));
  const daily = sessionVwap([bar(day0, 10, 1), bar(day0 + DAY, 20, 1), bar(day0 + 2 * DAY, 30, 1)]);
  check("on candles a day long it draws nothing", daily.every((v) => v === null), daily);
  check("one candle is not enough to know the candle's length", sessionVwap([bar(day0, 10, 1)]).every((v) => v === null), sessionVwap([bar(day0, 10, 1)]));
}
{
  const rising = rsi([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 14);
  check("RSI: only gains reads 100", rising[13] === null && near(rising[14], 100) && near(rising[15], 100), rising.slice(13));
  const falling = rsi([16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1], 14);
  check("RSI: only losses reads 0", near(falling[14], 0) && near(falling[15], 0), falling.slice(14));
  const flat = rsi(new Array(16).fill(5), 14);
  check("RSI: no movement reads 50", near(flat[14], 50), flat[14]);
  // Up 1 then down 1, seven times each: average gain = average loss → 50.
  const even = rsi([10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10], 14);
  check("RSI: equal gains and losses reads 50", near(even[14], 50), even[14]);
  check("RSI: too few candles draws nothing", rsi([1, 2, 3], 14).every((v) => v === null), rsi([1, 2, 3], 14));
}
{
  const flat = macd(new Array(40).fill(5));
  check("MACD of a flat series is zero", near(flat.line[39], 0) && near(flat.signal[39], 0) && near(flat.hist[39], 0), [flat.line[39], flat.signal[39], flat.hist[39]]);
  check("MACD: nothing before the slow average exists, no signal before nine more", flat.line[24] === null && flat.line[25] !== null && flat.signal[32] === null && flat.signal[33] !== null, [flat.line[24], flat.line[25], flat.signal[32], flat.signal[33]]);
  const up = macd(Array.from({ length: 60 }, (_, i) => 100 + i));
  check("MACD of a steady climb is positive (the fast average leads)", (up.line[59] ?? 0) > 0, up.line[59]);
  check("the histogram is the line less its signal", near(up.hist[59], (up.line[59] as number) - (up.signal[59] as number)), up.hist[59]);
}
check("the reference sheet's seven, in its order", INDICATORS.map((i) => i.name).join("|") === "RSI 14|MACD|EMA 20|EMA 50|EMA 200|BB 20|VWAP", INDICATORS.map((i) => i.name));
check("only RSI and MACD take a strip under the plot", INDICATORS.filter((i) => i.pane).map((i) => i.key).join() === "rsi,macd", INDICATORS.filter((i) => i.pane).map((i) => i.key));

// ── Drawings ────────────────────────────────────────────────────────────────
// A chart 300 wide and 100 tall: t runs 0..300 left to right, v runs 100 (top)
// to 0 (bottom).
const at = (p: DrawPoint) => ({ x: p.t, y: 100 - p.v });
const D = (kind: Drawing["kind"], pts: DrawPoint[], id: string = kind): Drawing => ({ id, kind, pts });
check("the reference sheet's six tools, in its order", DRAWING_TOOLS.map((t) => t.label).join("|") === "Custom drawing|Horizontal line|Trend line|Fibonacci retracement|Rectangle|Trend channel", DRAWING_TOOLS.map((t) => t.label));
check("how many taps each tool takes", DRAWING_TOOLS.map((t) => t.taps).join() === ",1,2,2,2,3", DRAWING_TOOLS.map((t) => t.taps));
check("distance to a segment: beside it, and past its end", near(distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3) && near(distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5), [distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })]);
{
  const h = drawingSegments(D("hline", [{ t: 120, v: 40 }]), at, 300);
  check("a horizontal line runs the chart's whole width at its value", h.length === 1 && h[0][0].x === 0 && h[0][1].x === 300 && h[0][0].y === 60 && h[0][1].y === 60, h);
  const r = drawingSegments(D("rect", [{ t: 10, v: 80 }, { t: 60, v: 30 }]), at, 300);
  check("a rectangle is four sides between its two corners", r.length === 4 && r[0][0].x === 10 && r[1][1].x === 60 && r[1][1].y === 70, r.length);
  const c = drawingSegments(D("channel", [{ t: 0, v: 0 }, { t: 100, v: 50 }, { t: 0, v: 20 }]), at, 300);
  check("a channel's second rail is parallel, through its third point", c.length === 2 && near(c[1][0].y, 80) && near(c[1][1].y, 30) && near(c[1][1].y - c[1][0].y, c[0][1].y - c[0][0].y), c);
  const f = drawingSegments(D("fib", [{ t: 50, v: 100 }, { t: 150, v: 0 }]), at, 300);
  check("a retracement draws one line for each level", f.length === FIB_LEVELS.length && f[0][0].y === 100 && f[FIB_LEVELS.length - 1][0].y === 0 && f[0][0].x === 50 && f[0][1].x === 300, f.map((s) => s[0].y));
  check("the levels run back from where the move ended", near(fibValue({ t: 0, v: 100 }, { t: 1, v: 0 }, 0), 0) && near(fibValue({ t: 0, v: 100 }, { t: 1, v: 0 }, 0.618), 61.8) && near(fibValue({ t: 0, v: 100 }, { t: 1, v: 0 }, 1), 100), [fibValue({ t: 0, v: 100 }, { t: 1, v: 0 }, 0.618)]);
  const free = drawingSegments(D("custom", [{ t: 0, v: 0 }, { t: 10, v: 10 }, { t: 20, v: 0 }]), at, 300);
  check("a custom drawing is the path the finger took", free.length === 2, free.length);
}
{
  const all = [D("hline", [{ t: 0, v: 50 }], "a"), D("trend", [{ t: 0, v: 0 }, { t: 100, v: 100 }], "b")];
  check("a tap on a drawing picks it", drawingAt(all, { x: 200, y: 52 }, at, 300) === "a", drawingAt(all, { x: 200, y: 52 }, at, 300));
  check("a tap on the other picks the other", drawingAt(all, { x: 20, y: 82 }, at, 300) === "b", drawingAt(all, { x: 20, y: 82 }, at, 300));
  check("a tap on bare chart picks nothing", drawingAt(all, { x: 250, y: 5 }, at, 300) === null, drawingAt(all, { x: 250, y: 5 }, at, 300));
}
{
  const kept = parseDrawings([
    { id: "ok", kind: "trend", pts: [{ t: 1, v: 2 }, { t: 3, v: 4 }] },
    { id: "short", kind: "trend", pts: [{ t: 1, v: 2 }] },
    { id: "odd", kind: "circle", pts: [{ t: 1, v: 2 }] },
    { id: 5, kind: "hline", pts: [{ t: 1, v: 2 }] },
    { id: "nan", kind: "hline", pts: [{ t: "x", v: 2 }] },
    null,
  ]);
  check("stored drawings: only the well-formed ones come back", kept.length === 1 && kept[0].id === "ok", kept.map((k) => k.id));
  check("stored drawings: anything that is not a list is none", parseDrawings("nope").length === 0 && parseDrawings(null).length === 0, [parseDrawings("nope").length]);
}

// ── The market feed ─────────────────────────────────────────────────────────
check("every chain of the board has a network at the vendor", Object.keys(GT_NETWORK).sort().join() === "base,bsc,ethereum,hyperevm,robinhood,solana" && GT_NETWORK.ethereum === "eth", GT_NETWORK);
check("the four ranges, and nothing else, are ranges", HISTORY_RANGES.join() === "live,1h,4h,all" && isHistoryRange("4h") && !isHistoryRange("5y") && !isHistoryRange(null), HISTORY_RANGES);
{
  const hour = historyWindow("1h", null);
  check("1H is sixty one-minute candles", hour.timeframe === "minute" && hour.aggregate === 1 && hour.limit === 60, hour);
  check("4H is forty-eight five-minute candles", historyWindow("4h", null).aggregate === 5 && historyWindow("4h", null).limit === 48, historyWindow("4h", null));
  const DAY = 86_400_000;
  const all = [2, 9, 20, 100, 400].map((days) => historyWindow("all", days * DAY));
  check("ALL follows the pool's age", all.map((w) => w.size).join() === "15m,1h,4h,12h,1d" && all.map((w) => `${w.aggregate}${w.timeframe}`).join() === "15minute,1hour,4hour,12hour,1day", all);
  check("ALL with an unknown age is treated as old", historyWindow("all", null).timeframe === "day", historyWindow("all", null));
  check("a call asks for the window and its run-up, under the ceiling", historyLimit(hour) === 60 + HISTORY_RUNUP && historyLimit({ ...hour, limit: 990 }) === HISTORY_MAX, [historyLimit(hour), historyLimit({ ...hour, limit: 990 })]);
  // The candle button: a size the feed has is asked for, one it has not is joined.
  const half = historyWindow("4h", null, "30m");
  check("half hours are pairs of the feed's quarters", half.size === "30m" && half.aggregate === 15 && half.join === 2 && half.limit === 8 && historyLimit(half) === (8 + HISTORY_RUNUP) * 2, half);
  const week = historyWindow("all", null, "1w");
  check("weeks are sevens of its days", week.timeframe === "day" && week.join === 7 && historyLimit(week) === HISTORY_MAX, week);
  const secs = historyWindow("1h", null, "30s");
  check("an hour in thirty-second candles", secs.timeframe === "second" && secs.aggregate === 30 && secs.limit === 120, secs);
  check("a size the window cannot hold is the window's own", historyWindow("1h", null, "1d").size === "1m" && historyWindow("all", 2 * DAY, "1w").size === "15m", historyWindow("1h", null, "1d"));
  check("LIVE is read again every fifteen seconds at the most", historyWindow("live", null).ttlS === 15 && historyWindow("live", null, "1s").ttlS === 5, historyWindow("live", null).ttlS);
  const before = ohlcvPath("eth", "0xPool", "0xToken", week, Date.UTC(2026, 5, 27));
  check("the page before is asked for by the moment it ends", before.includes(`before_timestamp=${Date.UTC(2026, 5, 27) / 1000}`) && !ohlcvPath("eth", "0xPool", "0xToken", week).includes("before_timestamp"), before);
  const path = ohlcvPath("eth", "0xPool", "0xToken", hour);
  check("the token is always named in the call", path.startsWith("/networks/eth/pools/0xPool/ohlcv/minute?") && path.includes("token=0xToken") && path.includes("currency=usd") && path.includes("limit=260"), path);
  check("and so are the quiet minutes, or 1H is not an hour", path.includes("include_empty_intervals=true"), path);
}
{
  const parsed = parseOhlcv({ data: { attributes: { ohlcv_list: [[1798004640, 2, 3, 1, 2.5, 10], [1798004580, 1, 2, 1, 2, 5], ["x", 1, 1, 1, 1, 1], [1798004700, 0, 0, 0, 0, 0], [1]] } } });
  check("candles come back oldest first, bad rows dropped", parsed.length === 2 && parsed[0].c === 2 && parsed[1].c === 2.5 && parsed[0].t < parsed[1].t, parsed);
  check("anything else is no candles", parseOhlcv(null).length === 0 && parseOhlcv({ data: {} }).length === 0 && parseOhlcv({ errors: [{ title: "x" }] }).length === 0, [parseOhlcv(null).length]);
}
{
  const at = (min: number) => new Date(Date.UTC(2026, 11, 24, 8, min)).toISOString();
  const candle = (min: number, c: number) => ({ t: at(min), o: c, h: c, l: c, c, v: 5 });
  const hour = historyWindow("1h", null);
  const now = Date.UTC(2026, 11, 24, 8, 44, 30);
  const quiet = upToNow([candle(32, 47), candle(33, 48)], hour, now);
  check("a token quiet since 8:33 is level from there to this minute", quiet.length === 13 && quiet[12].t === at(44) && quiet.slice(1).every((p, i) => p.c === 48 && p.t === at(33 + i)) && quiet[12].v === 0, quiet.map((p) => p.t));
  check("one that is trading now is left as it is", upToNow([candle(43, 47), candle(44, 48)], hour, now).length === 2, "now");
  const dead = upToNow([{ ...candle(0, 3), t: "2025-12-24T08:00:00.000Z" }], hour, now);
  check("one that has not traded for a year is a level line, no longer than any other", dead.length === historyLimit(hour) && dead[dead.length - 1].t === at(44) && dead.every((p) => p.c === 3), dead.length);
  const day = historyWindow("all", null);
  check("ALL in its own candle size", upToNow([{ ...candle(0, 3), t: "2026-12-21T00:00:00.000Z" }], day, now).map((p) => p.t.slice(0, 10)).join() === "2026-12-21,2026-12-22,2026-12-23,2026-12-24", "days");
  check("no candles is still no candles", upToNow([], hour, now).length === 0, "none");
}
{
  // Joined, and carried on to now.
  const now = Date.UTC(2026, 11, 24, 8, 44, 30);
  const w = historyWindow("4h", null, "30m");
  const q = (min: number, c: number) => ({ t: new Date(Date.UTC(2026, 11, 24, 7, min)).toISOString(), o: c, h: c + 1, l: c - 1, c, v: 5 });
  const halves = toSize(upToNow([q(0, 10), q(15, 12), q(30, 9)], w, now), w);
  check("two quarters make a half hour, up to the one forming", halves.map((p) => p.t.slice(11, 16)).join() === "07:00,07:30,08:00,08:30" && halves[0].o === 10 && halves[0].h === 13 && halves[0].l === 9 && halves[0].c === 12 && halves[0].v === 10 && halves[3].c === 9, halves);
}
{
  // Seconds, cut from the pool's own trades.
  const now = Date.UTC(2026, 11, 24, 8, 0, 0);
  const sale = (ago: number, priceUsd: number, usd = 50) => ({ id: `${ago}`, side: "buy" as const, wallet: "w", usd, priceUsd, at: now - ago * 1_000 });
  const w = historyWindow("1h", null, "30s");
  const busy = Array.from({ length: TRADES_LISTED }, (_, i) => sale(i, 100 + (i % 7)));
  const cut = secondsFromTrades(busy, w, now);
  check("a busy pool's list is minutes long, and the chart starts where it does", cut.length === 11 && Date.parse(cut[0].t) === now - 300_000 && cut[cut.length - 1].c === 100 && !quietBefore(busy, w, now), [cut.length, cut[0]?.t]);
  check("a rounded dust trade sets no price", secondsFromTrades([sale(5, 9_999, 0.01), ...busy], w, now).every((p) => p.h <= 106), "dust");
  const calm = [sale(600, 11), sale(1_200, 10)];
  check("a quiet day's list says nothing of what came before it", quietBefore(calm, w, now) && !quietBefore([...calm, sale(9_000, 9)], w, now), "quiet");
  const minute = (ago: number, c: number) => ({ t: new Date(now - ago * 60_000).toISOString(), o: c, h: c, l: c, c, v: 1 });
  const whole = secondsFromTrades(calm, w, now, [minute(40, 8), minute(30, 9), minute(15, 99)]);
  check("that comes from its minute candles", whole.length === w.limit + HISTORY_RUNUP + 1 && whole[0].c === 9 && whole[whole.length - 1].c === 11 && whole.every((p) => p.c !== 99), [whole.length, whole[0]?.c]);
  check("nothing traded all day: level at the last minute's price", secondsFromTrades([], w, now, [minute(40, 8), minute(3, 9)]).every((p) => p.c === 9), "level");
}
check("addresses are checked by shape before the database is asked", isTokenAddress("base", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf") && !isTokenAddress("base", "nope") && isTokenAddress("solana", "So11111111111111111111111111111111111111112") && !isTokenAddress("solana", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf"), "shapes");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
