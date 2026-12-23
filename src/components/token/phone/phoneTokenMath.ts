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
  const k = lastValue / lastRaw;
  return raw.map((p) => ({
    t: typeof p.t === "number" ? p.t : new Date(p.t).getTime(),
    o: p.o * k,
    h: p.h * k,
    l: p.l * k,
    c: p.c * k,
    v: typeof p.v === "number" && Number.isFinite(p.v) && p.v > 0 ? p.v : 0,
  }));
}

/** Sample candles have their own clock (the fixture library spaces them over
 *  a day or more). Spread the same shape evenly over the window the reader
 *  picked, ending now, so the time axis matches the range button. */
export function respread(points: readonly ChartPoint[], spanMs: number, now: number): ChartPoint[] {
  if (points.length < 2) return points.map((p) => ({ ...p, t: now }));
  const step = spanMs / (points.length - 1);
  return points.map((p, i) => ({ ...p, t: now - spanMs + i * step }));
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
  capUsd: number | null,
  entryCapUsd?: number | null
): { valueUsd: number; entryCapUsd: number | null; movePct: number | null } {
  const valueUsd = Math.round(7900 * Math.pow(0.76, i) * (0.9 + 0.2 * unitOf(`${seed}:v${i}`)) * 100) / 100;
  const entry =
    entryCapUsd != null && entryCapUsd > 0
      ? entryCapUsd
      : capUsd != null && capUsd > 0
        ? capUsd * (0.5 + 1.5 * unitOf(`${seed}:e${i}`))
        : null;
  const move = entry != null && capUsd != null && capUsd > 0 ? ((capUsd - entry) / entry) * 100 : null;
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
