// The phone token page's arithmetic and wording of numbers. Pure: no React,
// no fetch, no clock of its own. phoneTokenMath.check.ts runs every rule.
//
// The page is built to two reference screenshots of FOMO's token screen
// (founder 2026-12-22: "Follow these screenshots exactly and we will refine
// after we establish a base line"). The number formats below are read off
// those screenshots: "$0.000397", "$384K", "$383.6K MC", "$7,863.55",
// "▼ 28.60%".

/** One candle of the chart, in the unit the chart is drawn in (dollars of
 *  market cap, or dollars of price). `t` is milliseconds. */
export interface ChartPoint {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** Volume traded in the candle, in whatever unit its source counts. Only
   *  ever compared with the other candles of the same series. */
  v: number;
}

/** The chart's four ranges, in the reference's order and wording. `param` is
 *  what GET /api/launchpad/[mint]/chart calls that window. */
export const RANGES = [
  { key: "live", label: "LIVE", param: "15m", ms: 15 * 60_000 },
  { key: "1h", label: "1H", param: "1h", ms: 60 * 60_000 },
  { key: "4h", label: "4H", param: "4h", ms: 4 * 60 * 60_000 },
  // The route has no "all". A year is the widest window it serves, and no
  // token here is older.
  { key: "all", label: "ALL", param: "1y", ms: 365 * 24 * 60 * 60_000 },
] as const;
export type RangeKey = (typeof RANGES)[number]["key"];

const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);

/** "$384K", "$1.82M", "$16.5M", "$2.34B". `digits` is the most decimals
 *  kept; trailing zeros go ("$484K", never "$484.0K"). Under a thousand it
 *  is whole dollars. Not a number: an em dash. */
export function usdCompact(n: number | null | undefined, digits = 1): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const units: [number, string][] = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [size, letter] of units) {
    if (a >= size) return `${sign}$${trim((a / size).toFixed(digits))}${letter}`;
  }
  return `${sign}$${Math.round(a)}`;
}

/** The same, to three figures whatever the size: "$384K", "$2.33B",
 *  "$16.5M". The reference's headline market cap and its chart tag are
 *  written this way ("$384K" beside "$383.6K MC" in the pinned row). */
export function usdCompact3(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const size = a >= 1e12 ? 1e12 : a >= 1e9 ? 1e9 : a >= 1e6 ? 1e6 : a >= 1e3 ? 1e3 : 1;
  const lead = a / size;
  return usdCompact(n, lead >= 100 ? 0 : lead >= 10 ? 1 : 2);
}

/** An indicator's latest reading, written beside its name over its strip
 *  ("-524", "-5,465", "857.16K", "0.00042"): whole with separators where the
 *  figure reads that way, compact past five figures, two places under a
 *  hundred and three figures under one. No dollar sign: the reference's
 *  readings carry none. */
export function studyReadout(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a === 0) return "0";
  const sign = v < 0 ? "-" : "";
  if (a >= 1e5) {
    const [size, letter]: [number, string] =
      a >= 1e12 ? [1e12, "T"] : a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : [1e3, "K"];
    return `${sign}${(a / size).toFixed(2)}${letter}`;
  }
  if (a >= 100) return sign + Math.round(a).toLocaleString("en-US");
  if (a >= 1) return sign + a.toFixed(2);
  const zeros = Math.max(0, -Math.floor(Math.log10(a)) - 1);
  return sign + a.toFixed(Math.min(12, zeros + 3));
}

/** A price-scale label: enough decimals that neighbouring labels differ.
 *  Three figures are plenty when a cap moves by a tenth ("$450K", "$500K")
 *  and useless when a two-billion cap moves by a third of a percent in an
 *  hour, where every label would read "$2.33B". `step` is the gap between
 *  labels; a step of two and a half takes one place more than its size
 *  suggests, or "$2.3175B" and "$2.3200B" would both lose their last figure. */
export function usdAxis(v: number, step: number): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const [size, letter]: [number, string] =
    a >= 1e12 ? [1e12, "T"] : a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "K"] : [1, ""];
  const gap = step > 0 ? step / size : 1;
  let places = Math.min(6, Math.max(0, Math.ceil(-Math.log10(gap) - 1e-9)));
  const scaled = gap * Math.pow(10, places);
  if (places < 6 && Math.abs(scaled - Math.round(scaled)) > 1e-6) places += 1;
  const sign = v < 0 ? "-" : "";
  return sign + "$" + (a / size).toFixed(places) + letter;
}

/** A token's price: "$0.000397", "$0.0171", "$1.24", "$4,724.10". Small
 *  prices keep three figures after their leading zeros; a zero or unknown
 *  price is an em dash, because a launch with no trades has no price and
 *  "$0.00" would say it is worthless. */
export function usdPrice(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1) {
    return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  // 0.000397 has three zeros after the point: keep them plus three figures.
  const zeros = Math.max(0, -Math.floor(Math.log10(n)) - 1);
  const places = Math.min(12, zeros + 3);
  return `$${trim(n.toFixed(places))}`;
}

/** A price under a tenth of a cent with its zeros counted, where there is no room to
 *  write them out: "$0.0\u2084625" is $0.0000625, as the desktop's TinyPrice has it. Up to
 *  `figures` of them after the zeros. */
export function usdTiny(n: number, figures = 3): string {
  const near = Number(n.toPrecision(figures));
  if (!(near > 0) || near >= 0.001) return usdPrice(n);
  const zeros = -Math.floor(Math.log10(near)) - 1;
  const count = String(zeros).replace(/\d/g, (d) => String.fromCharCode(0x2080 + Number(d)));
  return `$0.0${count}${near.toFixed(zeros + figures).slice(2 + zeros).replace(/0+$/, "")}`;
}

/** A dollar amount in full: "$7,863.55". */
export function usdFull(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The move from the first close to the last, in percent. Null when the
 *  series cannot say (fewer than two points, or it starts at nothing). */
export function movePct(points: readonly ChartPoint[]): number | null {
  if (points.length < 2) return null;
  const first = points[0].o > 0 ? points[0].o : points[0].c;
  const last = points[points.length - 1].c;
  if (!(first > 0) || !Number.isFinite(last)) return null;
  return ((last - first) / first) * 100;
}

/** "28.60%", "29,042.56%". The direction is drawn as a triangle beside it,
 *  so the figure never carries a sign. */
export function pctAbs(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return `${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

/** THE CHART'S BUY AND SELL DISCS. Each trade lands on the candle nearest its
 *  moment (halfway between two, the earlier), and a candle carries ONE disc:
 *  its latest trade's. Trades that land on one candle would be drawn one
 *  exactly on another, and only the last would be seen, so only the last is
 *  drawn: a year's chart, where a whole day's tape lands on the last candle,
 *  draws one disc there and not fifty. `times` are the candles' moments,
 *  ascending. The discs come back in time order, so a later one is drawn over
 *  an earlier neighbour. */
export function tradeDiscs(
  trades: readonly { t: number; side: "buy" | "sell" }[],
  times: readonly number[]
): { at: number; side: "buy" | "sell" }[] {
  if (times.length === 0) return [];
  const latest = new Map<number, { t: number; side: "buy" | "sell" }>();
  for (const trade of trades) {
    if (!Number.isFinite(trade.t)) continue;
    // The first candle not before the trade, or the one before it if that is
    // as near or nearer.
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < trade.t) lo = mid + 1;
      else hi = mid;
    }
    const at = lo > 0 && Math.abs(times[lo - 1] - trade.t) <= Math.abs(times[lo] - trade.t) ? lo - 1 : lo;
    const was = latest.get(at);
    if (!was || trade.t >= was.t) latest.set(at, trade);
  }
  return [...latest.entries()].sort((p, q) => p[0] - q[0]).map(([at, trade]) => ({ at, side: trade.side }));
}

/** How far apart the price scale's labels stand, at the least. Both
 *  references agree on it: three labels fifty thousand apart on the token
 *  page's 230px plot, six twenty-five thousand apart on the expanded view's
 *  317px one (59px between them, where a step of twenty would give 47). */
export const SCALE_LABEL_GAP = 50;

/** The vertical range the chart is drawn over, and the round values its
 *  right-hand labels sit on: the smallest round step (1, 2, 2.5 or 5 of a
 *  power of ten) that keeps the labels SCALE_LABEL_GAP apart on a plot
 *  `plotPx` tall, and every such value inside the range.
 *  The range always holds every candle with a little air, and never dips
 *  under zero. `also` is any other value drawn over the candles (the
 *  indicator lines): the range holds those too, as the reference's does (its
 *  Bollinger Bands stand clear of the top and the foot of the plot). */
export function chartScale(
  points: readonly ChartPoint[],
  plotPx = 230,
  also: readonly number[] = []
): { min: number; max: number; ticks: number[] } {
  if (points.length === 0) return { min: 0, max: 1, ticks: [] };
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of points) {
    if (p.l < lo) lo = p.l;
    if (p.h > hi) hi = p.h;
  }
  for (const v of also) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!(hi > lo)) {
    // A flat series: give it a band to sit in the middle of.
    const pad = hi > 0 ? hi * 0.05 : 1;
    lo -= pad;
    hi += pad;
  }
  const air = (hi - lo) * 0.08;
  const min = Math.max(0, lo - air);
  const max = hi + air;
  // The least a step may be for its labels to stand that far apart, rounded
  // up to the next round step.
  const need = ((max - min) * SCALE_LABEL_GAP) / Math.max(SCALE_LABEL_GAP, plotPx);
  const mag = Math.pow(10, Math.floor(Math.log10(need)));
  const norm = need / mag;
  const round = norm <= 1 + 1e-9 ? 1 : norm <= 2 + 1e-9 ? 2 : norm <= 2.5 + 1e-9 ? 2.5 : norm <= 5 + 1e-9 ? 5 : 10;
  const step = round * mag;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) {
    // Float steps drift ("450000.00000000006"): round to the step's own grain.
    ticks.push(Number((Math.round(v / step) * step).toPrecision(12)));
  }
  return { min, max, ticks };
}

/** A label for a moment on the time axis, by how wide the chart's window
 *  is: a clock time inside a day ("11:21 PM"), a date beyond it ("Dec 22"). */
export function timeLabel(t: number, spanMs: number, locale = "en-US"): string {
  const d = new Date(t);
  if (spanMs <= 36 * 60 * 60_000) {
    return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  }
  return d.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/** "1.6K" for a holder count; whole below a thousand. */
export function countCompact(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n >= 1e6) return `${trim((n / 1e6).toFixed(1))}M`;
  if (n >= 1e3) return `${trim((n / 1e3).toFixed(1))}K`;
  return String(Math.round(n));
}

/** The API's raw closes, scaled so the LAST close is `lastValue` (today's
 *  market cap, or today's price). The route's own unit is an internal
 *  fixed-point price; the launch row carries the dollars, so the series is
 *  hung from that (the trade view does the same, useTv2Series). Null when
 *  there is nothing to hang it from. */
export function scalePoints(
  raw: readonly { t: string | number; o: number; h: number; l: number; c: number; v?: number }[],
  lastValue: number | null
): ChartPoint[] | null {
  if (raw.length === 0) return [];
  const lastRaw = raw[raw.length - 1].c;
  if (!(lastRaw > 0) || lastValue == null || !(lastValue > 0)) return null;
  return scaleBy(raw, lastValue / lastRaw);
}

/** A source's candles brought to the page's dollars by a factor worked out
 *  once (usePhoneTokenChart holds it): every later read of the same token is
 *  scaled alike, so a new close moves the line's end and is not pinned back
 *  to the figure the page was opened with. */
export function scaleBy(
  raw: readonly { t: string | number; o: number; h: number; l: number; c: number; v?: number }[],
  k: number
): ChartPoint[] {
  return raw.map((p) => ({
    t: typeof p.t === "number" ? p.t : new Date(p.t).getTime(),
    o: p.o * k,
    h: p.h * k,
    l: p.l * k,
    c: p.c * k,
    v: typeof p.v === "number" && Number.isFinite(p.v) && p.v > 0 ? p.v : 0,
  }));
}

// ── LIVE ────────────────────────────────────────────────────────────────────
// Founder, 2026-12-23: "Can you make sure the LIVE timeframe works properly?
// It should be moving up and down in real time and it never quite reaches all
// the way to the right side of the chart. A small gap shows the user the
// chart is filling in as data comes through."

/** The share of the plot's width LIVE keeps empty to the right of the line's
 *  end: the gap the chart fills into. */
export const LIVE_LEAD = 0.08;

/** LIVE's window at one moment. It ends NOW, however old the newest candle
 *  is (a clock that ran slow against a candle stamped in its future ends at
 *  that candle). It reaches back the window's length, or to the oldest
 *  candle where the source's own window is longer: an outside token's LIVE
 *  is its last thirty one-minute candles, and a quiet pool's thirty can go
 *  back over an hour; every one of them is drawn, as it was before the
 *  window had a clock. A token younger than the window starts part-way
 *  across, and fills in. */
export function liveWindow(firstT: number, lastT: number, now: number, spanMs: number): { t0: number; t1: number } {
  const t1 = Math.max(now, lastT);
  return { t0: Math.min(firstT, t1 - spanMs), t1 };
}

// ── TODAY'S VALUE, WHICHEVER WINDOW IT WAS READ ON ──────────────────────────
// The page's price is the line's end, and each window is its own read. They
// are not equally fresh: an outside token's LIVE answer is at most fifteen
// seconds old, its ALL answer can be half an hour old. Taken from whichever
// window is on screen, the price would jump back in time as a reader went
// from LIVE to ALL. So the freshest reading of any window is kept, and every
// window's line ends on it.

/** The latest value a token is known to have (its market cap, in the page's
 *  dollars). */
export interface TodayValue {
  value: number;
  /** The moment it is known to be good for: when it was read, less how old
   *  the answer may have been. */
  asOf: number;
  /** It came off the demo library's series, not off this token's trades. */
  sample: boolean;
}

/** Which of two readings is today's value: the one good for the later moment.
 *  A sample's never stands in for a real one, however new it is. */
export function freshest(was: TodayValue | null, next: TodayValue | null): TodayValue | null {
  if (!next || !(next.value > 0)) return was;
  if (!was) return next;
  if (was.sample !== next.sample) return next.sample ? was : next;
  return next.asOf >= was.asOf ? next : was;
}

/** A series that ends on `value`: its newest candle, the one still forming,
 *  closes there and stretches to reach it if it has to. */
export function withEnd(points: ChartPoint[], value: number): ChartPoint[] {
  const last = points[points.length - 1];
  if (!last || !(value > 0) || last.c === value) return points;
  return [...points.slice(0, -1), { ...last, c: value, h: Math.max(last.h, value), l: Math.min(last.l, value) }];
}

/** THE SAMPLE'S NEXT TICK, for a sample chart on LIVE (the viewer's demo
 *  switch only: a real token's line moves by its own feed and by nothing
 *  else). A small step either way with a pull back toward `base`, so the line
 *  wanders about the figure the token's page shows and never away from it.
 *  `rand` is a number in [0, 1). */
export function liveTick(prev: number, base: number, rand: number): number {
  if (!(base > 0)) return prev;
  const from = prev > 0 ? prev : base;
  const next = from + (base - from) * 0.06 + base * (rand - 0.5) * 0.004;
  return next > 0 ? next : base;
}

/** SAMPLE CANDLES OF ANY SIZE (the viewer's Demo switch only). The fixture
 *  library has one shape for a token. `count` candles of `stepMs` are cut along
 *  its path, the newest starting at `last`. They open where the shape opens and
 *  close where it closes, so the window's move is the same in every size; what
 *  happens between the shape's own points is made up, and is the same every
 *  time (`seed`). */
export function sampleCandles(shape: readonly ChartPoint[], count: number, stepMs: number, last: number, seed: string): ChartPoint[] {
  if (shape.length === 0 || count < 1) return [];
  const path = [shape[0].o > 0 ? shape[0].o : shape[0].c, ...shape.map((p) => p.c)];
  const legs = path.length - 1;
  // Looks at the path inside one candle: enough that no point of it is missed.
  const looks = Math.max(6, Math.ceil((2 * legs) / count));
  const total = count * looks;
  // The made-up detail is measured by how far the shape's own candles reach,
  // and is finer the more candles it is spread over.
  const reach = shape.reduce((sum, p) => sum + (p.h - p.l) / p.c, 0) / shape.length;
  const grain = Math.min(1, Math.sqrt(legs / count));
  const drift = (x: number) => {
    const i = Math.floor(x);
    const f = x - i;
    const from = unitOf(`${seed}~${i}`) - 0.5;
    return from + (unitOf(`${seed}~${i + 1}`) - 0.5 - from) * f * f * (3 - 2 * f);
  };
  const at = (j: number) => {
    const x = (j / total) * legs;
    const i = Math.min(legs - 1, Math.floor(x));
    // None at either end: the first open and the last close are the shape's.
    const ends = Math.min(1, j / (2 * looks), (total - j) / (2 * looks));
    const own = (drift(x * 2.3) + (unitOf(`${seed}|${j}`) - 0.5) * grain) * reach * ends;
    return (path[i] + (path[i + 1] - path[i]) * (x - i)) * (1 + own);
  };
  const out: ChartPoint[] = [];
  let o = at(0);
  for (let n = 0; n < count; n += 1) {
    const seen = [o];
    for (let k = 1; k <= looks; k += 1) seen.push(at(n * looks + k));
    const c = seen[looks];
    const from = shape[Math.min(shape.length - 1, Math.floor(((n + 0.5) / count) * shape.length))];
    out.push({ t: last - (count - 1 - n) * stepMs, o, h: Math.max(...seen), l: Math.min(...seen), c, v: from.v * (0.5 + unitOf(`${seed}v${n}`)) });
    o = c;
  }
  return out;
}

// ── SAMPLE HOLDERS (the viewer's Demo switch only) ──────────────────────────
// Founder 2026-12-22, looking at the first build on his phone: "The user
// below will be a @ handle like @max or @brettguy and then the number held
// should be realistic." The demo library's holders are bare wallets holding
// shares of a made-up billion-token supply, so priced at a real token's
// market cap they read as hundreds of millions of dollars each. Under the
// switch the page shows a believable book instead: people, a few thousand
// dollars apiece, each with the cap they came in at. Nothing here is ever
// shown for a token's REAL holders, whose rows carry only what was read.

/** A stable number in [0, 1) from a string, so a sample row is the same row
 *  on every render and every visit. */
export function unitOf(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100_000) / 100_000;
}

/** The demo library's own personas (they speak in its chats and tapes), in
 *  the order the sample book lists them after the token's thesis writers. */
export const SAMPLE_HANDLES = [
  "voltage",
  "nightshade",
  "kyber_blue",
  "vibesonly",
  "earlybird",
  "solsniper",
  "lowcapluna",
  "candlewick",
  "deltaneutral",
  "mintcondition",
  "floatwatcher",
  "papertiger",
  "ninefigures",
  "orderflow",
  "slowhands",
  "basedgrandma",
  "gasmoney",
  "thirdcandle",
  "wickhunter",
  "deepvalue",
  "noleverage",
  "quietbid",
  "afterhours",
  "longonly",
] as const;

// ── A RATIO, AND THE PRICE IT WAS READ AT ───────────────────────────────────
// The trade ledger sends an entry, and each fill, as a ratio to the launch's
// latest trade AS IT WAS READ (holderPosition.ts has the case). While the
// page's price stood still, that was a ratio to today's. On LIVE the price
// goes on moving after the read, and a ratio left as it came would carry the
// entry along with it: "Avg. entry" would drift and the gain never change.
// So a ratio is brought to today's price before anything is worked out from
// it. The entry then stays where it was, and the gain moves.

/** `ratio`, read when the market cap was `capAtRead`, as a ratio to `capNow`.
 *  With either cap unknown it is left as it came. */
export function ratioNow(ratio: number | null | undefined, capAtRead: number | null, capNow: number | null): number | null {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return null;
  if (capAtRead == null || !(capAtRead > 0) || capNow == null || !(capNow > 0)) return ratio;
  return ratio * (capAtRead / capNow);
}

/** A real holder's entry, from the holders route's ratio (the wallet's
 *  average entry ÷ the price of the launch's latest trade, replayed from the
 *  trade ledger): the market cap they came in at, read at today's market cap,
 *  and their move since. Founder, 2026-12-23: "Build the avg entry on the
 *  holder rows too". Both null with no ratio: a wallet with no recorded buy
 *  still held (tokens sent in or granted, the creator's own allocation). */
export function holderEntry(ratio: number | null | undefined, capUsd: number | null): { entryCapUsd: number | null; movePct: number | null } {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return { entryCapUsd: null, movePct: null };
  return {
    entryCapUsd: capUsd != null && Number.isFinite(capUsd) && capUsd > 0 ? capUsd * ratio : null,
    movePct: (1 / ratio - 1) * 100,
  };
}

/** Sample holder `i` of a token: the dollars they hold, the market cap they
 *  came in at, and their move since. The book falls away from the largest
 *  holder the way the reference's does ($7,863.55, $5,899.40, $4,150.28).
 *  `entryCapUsd` may be given (a thesis writer's own call); otherwise it is
 *  somewhere between half and double today's cap. */
export function sampleHolding(
  seed: string,
  i: number,
  /** The market cap the page opened with: the holding is made from it. */
  capUsd: number | null,
  entryCapUsd?: number | null,
  /** The market cap now. On LIVE it moves, and what is held and the gain on
   *  it move with it; the entry does not. */
  capNow: number | null = capUsd
): { valueUsd: number; entryCapUsd: number | null; movePct: number | null } {
  const held = Math.round(7900 * Math.pow(0.76, i) * (0.9 + 0.2 * unitOf(`${seed}:v${i}`)) * 100) / 100;
  const valueUsd = capUsd != null && capUsd > 0 && capNow != null && capNow > 0 ? held * (capNow / capUsd) : held;
  const entry =
    entryCapUsd != null && entryCapUsd > 0
      ? entryCapUsd
      : capUsd != null && capUsd > 0
        ? capUsd * (0.5 + 1.5 * unitOf(`${seed}:e${i}`))
        : null;
  const move = entry != null && capNow != null && capNow > 0 ? ((capNow - entry) / entry) * 100 : null;
  return { valueUsd, entryCapUsd: entry, movePct: move };
}

/** Sample thesis lines for the sample book: a holder's own words about why
 *  they hold. About no token in particular, so they sit under any. */
export const SAMPLE_THESES = [
  "Float is tight and the same wallets keep adding on every dip. Holding until that changes.",
  "Came in late, but volume keeps climbing while price goes sideways. That is usually the tell, so I am staying in.",
  "Trimmed a third into strength. The rest rides with a stop under last week's low.",
  "The community is doing the work here. Rooms are full every night and nobody in them is asking about price.",
  "Small position for me, sized for the idea being wrong.",
  "Liquidity is finally deep enough to size up, so I added today.",
  "Watching the top holders. None of them has sold a token in two weeks.",
  "Bought the retest. If it loses that level I am out, no questions asked.",
] as const;

/** The thesis sample holder `i` has posted, if they have posted one: about
 *  half of them have, and the largest holder always has (the reference's
 *  first row carries one). */
export function sampleThesis(seed: string, i: number): { text: string; hoursAgo: number; hearts: number } | null {
  if (i !== 0 && unitOf(`${seed}:t${i}`) >= 0.5) return null;
  const pick = Math.floor(unitOf(`${seed}:q${i}`) * SAMPLE_THESES.length) % SAMPLE_THESES.length;
  return {
    text: SAMPLE_THESES[(pick + i) % SAMPLE_THESES.length],
    hoursAgo: 1 + Math.floor(unitOf(`${seed}:h${i}`) * 20),
    hearts: 2 + Math.floor(unitOf(`${seed}:l${i}`) * 40),
  };
}
