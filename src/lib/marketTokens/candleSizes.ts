// The candle sizes a phone chart can be drawn in, which of them each window
// holds, and how candles of a size are made.
//
// Founder, 2026-12-26, with FOMO's button and its "Candle intervals" drawer for
// reference: "that button opens a drawer of filters and then when saved it
// correlates to how the chart looks".
//
// ── A SIZE AND A WINDOW ──
// The window (LIVE, 1H, 4H, ALL) is how far back the chart goes; the size is
// how much time one candle, and one step of the line, stands for. Not every
// pair can be drawn: an hour is three thousand six hundred one-second candles
// on a plot three hundred pixels wide, and no one-day candle at all. So each
// window holds the sizes that give it a readable chart (COUNT), and picking a
// size the window on screen cannot hold moves the chart to the nearest one
// that can (windowOf). Each window remembers its own pick.
//
// ALL is the token's whole life, so what it holds goes by the token's age: a
// four-hour-old token's is 240 one-minute candles. A size that cannot reach
// back that far draws the latest stretch it can, and the page names the move
// for that stretch (moveName).
//
// Pure: no React, no fetch, no clock of its own. candleSizes.check.ts runs it.

/** The drawer's groups, in the reference's order. */
export const CANDLE_GROUPS = [
  { name: "Seconds", sizes: ["1s", "15s", "30s"] },
  { name: "Minutes", sizes: ["1m", "5m", "15m", "30m"] },
  { name: "Hours", sizes: ["1h", "4h", "12h"] },
  { name: "Days", sizes: ["1d", "1w"] },
] as const;
export type CandleSize = (typeof CANDLE_GROUPS)[number]["sizes"][number];

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export const CANDLE_MS: Record<CandleSize, number> = {
  "1s": SECOND,
  "15s": 15 * SECOND,
  "30s": 30 * SECOND,
  "1m": MINUTE,
  "5m": 5 * MINUTE,
  "15m": 15 * MINUTE,
  "30m": 30 * MINUTE,
  "1h": HOUR,
  "4h": 4 * HOUR,
  "12h": 12 * HOUR,
  "1d": DAY,
  "1w": WEEK,
};

export const isCandleSize = (v: unknown): v is CandleSize => typeof v === "string" && Object.prototype.hasOwnProperty.call(CANDLE_MS, v);

/** As the reference writes them: "30s", "5m", "4h", and "1D", "1W". */
export const candleLabel = (size: CandleSize): string => (size === "1d" || size === "1w" ? size.toUpperCase() : size);

/** Seconds are cut from trades or from a feed that has them. The perps venue
 *  has no candle under a minute. */
export const isSeconds = (size: CandleSize): boolean => CANDLE_MS[size] < MINUTE;

export type ChartWindow = "live" | "1h" | "4h" | "all";
export const CHART_WINDOWS: readonly ChartWindow[] = ["live", "1h", "4h", "all"];

/** The most candles a window is drawn with, but for ALL's days and weeks. */
const MOST = 240;

/** How many candles of each size a window is. A size that is not here does not
 *  fit it. LIVE has no set length: it is the shortest look at each size. */
const COUNT: Record<ChartWindow, Partial<Record<CandleSize, number>>> = {
  live: { "1s": MOST, "15s": 60, "30s": 40, "1m": 30 },
  "1h": { "15s": MOST, "30s": 120, "1m": 60, "5m": 12 },
  "4h": { "1m": MOST, "5m": 48, "15m": 16, "30m": 8 },
  // Up to a year of days and three of weeks. The rest by the token's age.
  all: { "1h": MOST, "4h": MOST, "12h": MOST, "1d": 365, "1w": 156 },
};
/** What ALL also holds, for a token whose whole life is no more than MOST of
 *  them. */
const YOUNG: readonly CandleSize[] = ["1m", "5m", "15m", "30m"];
/** Fewer candles than this is not a chart. */
const FEWEST = 4;

/** How many candles of `size` the window is drawn with, or null when it cannot
 *  hold that size. `ageMs`: how old the token is, null when that is not known. */
export function candleCount(window: ChartWindow, size: CandleSize, ageMs: number | null): number | null {
  if (window === "all" && ageMs !== null) {
    if (ageMs < FEWEST * CANDLE_MS[size]) return null;
    if (YOUNG.includes(size)) return ageMs <= MOST * CANDLE_MS[size] ? MOST : null;
  }
  return COUNT[window][size] ?? null;
}

/** The size a window is drawn in until the reader picks one. ALL's is the
 *  smallest that still holds the token's whole life. `trades`: the candles are
 *  cut from the token's own trades (a Sigma launch), so LIVE can be finer than
 *  a feed's one-minute candle. */
export function ownSize(window: ChartWindow, ageMs: number | null, trades: boolean): CandleSize {
  if (window === "live") return trades ? "15s" : "1m";
  if (window === "1h") return "1m";
  if (window === "4h") return "5m";
  if (ageMs === null) return "1d";
  const whole = ([...YOUNG, "1h", "4h", "12h"] as const).find((size) => ageMs <= MOST * CANDLE_MS[size]);
  return whole ?? "1d";
}

/** The size a window is drawn in: the reader's pick for it where this token's
 *  window can hold that, its own otherwise. */
export const drawnSize = (window: ChartWindow, picked: CandleSize | null | undefined, ageMs: number | null, trades: boolean): CandleSize =>
  picked && candleCount(window, picked, ageMs) !== null ? picked : ownSize(window, ageMs, trades);

/** The window a pick is drawn in: the one on screen when it can hold the size,
 *  else the nearest that can. Null when none can (a one-week candle of a token
 *  that is two days old). */
export function windowOf(size: CandleSize, from: ChartWindow, ageMs: number | null): ChartWindow | null {
  const at = CHART_WINDOWS.indexOf(from);
  const holds = CHART_WINDOWS.filter((w) => candleCount(w, size, ageMs) !== null);
  holds.sort((a, b) => Math.abs(CHART_WINDOWS.indexOf(a) - at) - Math.abs(CHART_WINDOWS.indexOf(b) - at));
  return holds[0] ?? null;
}

/** A stretch of time as the move beside the price is named for it: "6m",
 *  "10h", "40d", "1y". */
export function spanWords(ms: number): string {
  const days = Math.round(ms / DAY);
  if (days >= 365) return `${Math.floor(days / 365)}y`;
  if (ms >= 1.5 * DAY) return `${days}d`;
  if (ms >= 1.5 * HOUR) return `${Math.round(ms / HOUR)}h`;
  return `${Math.max(1, Math.round(ms / MINUTE))}m`;
}

/** WHAT THE MOVE BESIDE THE PRICE IS NAMED FOR. The window, by its own name,
 *  while the candles on screen cover it. When they do not, the time they do
 *  cover: ALL in one-hour candles is a coin's last ten days, and an hour cut
 *  from a busy pool's last trades can be its last six minutes. */
export function moveName(window: ChartWindow, size: CandleSize, drawn: number, ageMs: number | null): string {
  const most = candleCount(window, size, ageMs);
  const ms = CANDLE_MS[size];
  if (window === "all") {
    // Fewer candles than the window takes: the token has no more. A chart of
    // days or weeks is all there is until the token is known to be older.
    const older = ageMs !== null ? ageMs > (most ?? 0) * ms : ms < DAY;
    return most !== null && drawn >= most && older ? spanWords(drawn * ms) : "all";
  }
  if (window !== "live" && isSeconds(size) && most !== null && drawn < most * 0.9) return spanWords(drawn * ms);
  return window;
}

/** How wide the window on screen is, in milliseconds: what LIVE reaches back
 *  from this moment, and what the time under the chart is worded by. */
export function chartSpan(window: ChartWindow, size: CandleSize, drawn: number, ageMs: number | null): number {
  const count = window === "all" ? drawn : (candleCount(window, size, ageMs) ?? drawn);
  return Math.max(1, count) * CANDLE_MS[size];
}

/** Where the candle that holds a moment starts: on the clock, in UTC, as every
 *  exchange cuts them. A week starts on its Monday. */
export function candleStart(t: number, size: CandleSize): number {
  const ms = CANDLE_MS[size];
  // 1 January 1970 was a Thursday.
  const from = size === "1w" ? 4 * DAY : 0;
  return Math.floor((t - from) / ms) * ms + from;
}

/** One candle. `t` is the moment it starts, in milliseconds. */
export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** Candles joined into larger ones: a feed's fifteen-minute candles into
 *  half-hours, its days into weeks. Oldest first, both ways. */
export function joinCandles(candles: readonly Candle[], size: CandleSize): Candle[] {
  const out: Candle[] = [];
  for (const one of candles) {
    const t = candleStart(one.t, size);
    const last = out[out.length - 1];
    if (last && last.t === t) {
      out[out.length - 1] = { t, o: last.o, h: Math.max(last.h, one.h), l: Math.min(last.l, one.l), c: one.c, v: last.v + one.v };
    } else {
      out.push({ ...one, t });
    }
  }
  return out;
}

/** One trade: when, at what price, and how much of it. */
export interface Tick {
  t: number;
  p: number;
  v: number;
}

/** CANDLES CUT FROM TRADES, from the one that holds `from` to the one that
 *  holds `now`. A price holds until the next trade moves it, so a candle opens
 *  where the one before it closed (as the market feed's own do) and one that
 *  nobody traded in is level. `before`: the price as `from` came, from the last
 *  trade before it; null when there was none, and the candles then start with
 *  the first trade. `ticks` oldest first. */
export function cutCandles(ticks: readonly Tick[], size: CandleSize, from: number, now: number, before: number | null): Candle[] {
  const ms = CANDLE_MS[size];
  const start = candleStart(from, size);
  const priced = ticks.filter((one) => one.p > 0 && one.t >= start && one.t <= now);
  if (before === null && priced.length === 0) return [];
  const out: Candle[] = [];
  let i = 0;
  let last = before;
  for (let t = before === null ? candleStart(priced[0].t, size) : start; t <= now; t += ms) {
    const o: number = last ?? priced[i].p;
    const one: Candle = { t, o, h: o, l: o, c: o, v: 0 };
    while (i < priced.length && priced[i].t < t + ms) {
      const { p, v } = priced[i];
      one.h = Math.max(one.h, p);
      one.l = Math.min(one.l, p);
      one.c = p;
      one.v += v;
      i += 1;
    }
    last = one.c;
    out.push(one);
  }
  return out;
}
