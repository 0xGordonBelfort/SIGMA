// The arithmetic and the wording of the phone token page's four tabs
// (HoldersTab, ThesisTab, ActivityTab, AboutTab) and of a thesis market's
// odds. Pure: no React, no fetch, no clock of its own. tabMath.check.ts runs
// every rule.

import { THESIS_FEE_PCT, thesisShares } from "@/lib/thesis/fee";
import { fmtUsd } from "@/lib/thesis/math";
import type { LiveThesisMarket, MarketHold, MarketSide, MarketTrade, OddsPoint } from "@/lib/thesis/market";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import type { ClosedHolder } from "@/lib/holders/types";
import { cashtags } from "./cashtag";
import { usdCompact, usdFull } from "./phoneTokenMath";

const real = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

/** "24s", "2m", "6h", "3d", then the day ("Dec 3"): how long ago, beside a
 *  name. A clock a little behind the server's never reads as the future. */
export function age(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return `${Math.max(1, s)}s`;
  if (s < 3_600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3_600)}h`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "6 hours ago", "12 days ago": when a token was created. */
export function agoWords(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (s < 60) return "just now";
  if (s < 3_600) return say(Math.floor(s / 60), "minute");
  if (s < 86_400) return say(Math.floor(s / 3_600), "hour");
  if (s < 60 * 86_400) return say(Math.floor(s / 86_400), "day");
  if (s < 730 * 86_400) return say(Math.floor(s / (30.44 * 86_400)), "month");
  return say(Math.floor(s / (365.25 * 86_400)), "year");
}

/** "7hrs ago", "3 days ago", "4mo ago": on a badge (the founder's own "Example
 *  7hrs ago"). */
export function agoShort(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3_600) return `${Math.floor(s / 60)}min ago`;
  const some = (n: number, unit: string) => `${n}${unit}${n === 1 ? "" : "s"} ago`;
  if (s < 86_400) return some(Math.floor(s / 3_600), "hr");
  if (s < 30 * 86_400) return some(Math.floor(s / 86_400), " day");
  if (s < 365 * 86_400) return `${Math.max(1, Math.floor(s / (30.44 * 86_400)))}mo ago`;
  return some(Math.floor(s / (365 * 86_400)), "yr");
}

/** "48", "1.2K": the count beside a heart, a reply, a repost. */
export function countShort(n: number): string {
  if (n < 1_000) return String(Math.max(0, Math.round(n)));
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** "+$5,614.28", "−$1,204.10". */
export const signedFull = (n: number): string => `${n < 0 ? "\u2212" : "+"}${usdFull(Math.abs(n))}`;

/** What a closed trade came to, at `priceAtRead`: the token's price as the
 *  list was read, which its ratios are to. One on record in dollars came to
 *  what it did, whatever the token costs now. */
export function closedFigures(
  row: Pick<ClosedHolder, "tokens" | "entryRatio" | "exitRatio" | "usd">,
  priceAtRead: number | null
): { gainUsd: number | null; pct: number } {
  const per = row.usd ? 1 : priceAtRead;
  const usd = real(per) && per > 0 ? row.tokens * per * (row.exitRatio - row.entryRatio) : null;
  return { gainUsd: usd, pct: (row.exitRatio / row.entryRatio - 1) * 100 };
}

/** The market cap each trade landed at: today's, in the ratio its price has to
 *  the newest trade's. A launch's trades are recorded in SOL, so the ratio is
 *  of what was paid a token and holds whatever a SOL is worth. */
export function capAtTrade(paidPerToken: number, newestPaidPerToken: number, capNow: number | null): number | null {
  if (!real(capNow) || capNow <= 0 || !(paidPerToken > 0) || !(newestPaidPerToken > 0)) return null;
  return capNow * (paidPerToken / newestPaidPerToken);
}

/** Two counts as the two parts of one bar, in percent of its length. Nothing
 *  on either side: no bar. A side with anything at all keeps a sliver. */
export function twoSides(a: number, b: number): [number, number] | null {
  if (!(a >= 0) || !(b >= 0) || a + b <= 0) return null;
  const share = (a / (a + b)) * 100;
  const kept = a > 0 && b > 0 ? Math.min(98, Math.max(2, share)) : share;
  return [kept, 100 - kept];
}

// ── A THESIS MARKET'S ODDS ──────────────────────────────────────────────────
// Founder, 2026-12-24: "Instead of bearish or bullish. It should be yes or
// no ... we would display odds on whatever one is in the lead. Like a
// percentage wheel that turns red for no, blue for yes and shows which one is
// in the lead ... Could display the math breakdown in small greyed out text".
// (The wheel went on 2026-12-30: "the yes or no with the % doesn't need the
// wheel".)
//
// EVERY THESIS MARKET RESOLVES AT A DOLLAR (the founder again, the same day:
// "All markets resolve at a dollar. We have this called out already"; the
// order book's rule, lib/thesis/book). A share of a side costs its price in
// cents and pays $1 if that side is right, so the price is the odds: 64¢ is
// 64%, and the two sides' prices make a dollar between them. That is the whole
// of the maths, and it is what the market writes in grey.

export interface MarketOdds {
  /** The side in the lead, or null when the two are level. */
  leader: "Yes" | "No" | null;
  /** Its chance in whole percent: 50 to 99. */
  pct: number;
}

const sidePrice = (m: Pick<LiveThesisMarket, "sides">, label: "Yes" | "No"): number | null => {
  const p = m.sides.find((s) => s.label === label)?.price;
  return real(p) && p > 0 && p < 1 ? p : null;
};

/** Who leads, and by how much. Read off both sides, so it still answers when
 *  one of them did not come. Null when neither did. */
export function marketOdds(m: Pick<LiveThesisMarket, "sides">): MarketOdds | null {
  const yes = sidePrice(m, "Yes") ?? (sidePrice(m, "No") !== null ? 1 - (sidePrice(m, "No") as number) : null);
  if (yes === null) return null;
  if (Math.abs(yes - 0.5) < 0.0005) return { leader: null, pct: 50 };
  const lead = yes > 0.5 ? yes : 1 - yes;
  return { leader: yes > 0.5 ? "Yes" : "No", pct: Math.min(99, Math.max(50, Math.round(lead * 100))) };
}

/** A side's chance in whole percent. The two of a market add up to 100. */
export function sidePct(m: Pick<LiveThesisMarket, "sides">, label: "Yes" | "No"): number | null {
  const odds = marketOdds(m);
  if (!odds) return null;
  return odds.leader === null || odds.leader === label ? odds.pct : 100 - odds.pct;
}

/** What a share of Yes costs, 0 to 1: read off No's when Yes's did not come. */
export function yesPrice(m: Pick<LiveThesisMarket, "sides">): number | null {
  const no = sidePrice(m, "No");
  return sidePrice(m, "Yes") ?? (no !== null ? 1 - no : null);
}

// ── A market's chart (MarketChart.tsx) ──
// One history draws both lines: what Yes stood at after each trade. No is the
// rest of the dollar.

export type { MarketBook, MarketHold, MarketSide, MarketTrade, OddsPoint } from "@/lib/thesis/market";

/** The windows are the token chart's own (phoneTokenMath RANGES), by its
 *  words and its lengths. ALL is since the market opened. */
export const MARKET_RANGES = [
  { key: "live", label: "LIVE", ms: 15 * 60_000 },
  { key: "1h", label: "1H", ms: 60 * 60_000 },
  { key: "4h", label: "4H", ms: 4 * 60 * 60_000 },
  { key: "all", label: "ALL", ms: null },
] as const;
export type MarketRange = (typeof MARKET_RANGES)[number]["key"];

/** The two moments a window runs between. */
export function marketWindow(history: readonly OddsPoint[], range: MarketRange, now: number): { t0: number; t1: number } {
  const ms = MARKET_RANGES.find((r) => r.key === range)?.ms ?? null;
  const t1 = Math.max(now, history[history.length - 1]?.t ?? now);
  return { t0: ms === null ? (history[0]?.t ?? t1) : t1 - ms, t1 };
}

/** What a share of a side costs when Yes costs `yes`. */
export const sideAt = (side: MarketSide, yes: number): number => (side === "Yes" ? yes : 1 - yes);

/** What Yes stood at at a moment: what the last trade before it left. */
export function yesAt(history: readonly OddsPoint[], t: number): number {
  let yes = history[0]?.yes ?? 0.5;
  for (const o of history) {
    if (o.t > t) break;
    yes = o.yes;
  }
  return yes;
}

/** How far Yes has come over a window, in points: from 50% to 64% is 14.
 *  No has gone as far the other way. */
export function oddsMove(history: readonly OddsPoint[], range: MarketRange, now: number, yesNow: number): number {
  return Math.round(yesNow * 100) - Math.round(yesAt(history, marketWindow(history, range, now).t0) * 100);
}

/** What Yes stood at, read at `steps` even steps across a window. A price
 *  holds until the next trade moves it, so each step says what the last trade
 *  before it left. A market younger than the window begins where it opened.
 *
 *  `round`: what each step says is the average of so many steps either side of
 *  it, which turns a trade's corner into a bend. The first and the last are
 *  never averaged: the line starts and ends on the prices themselves. */
export function oddsAcross(history: readonly OddsPoint[], t0: number, t1: number, steps: number, round = 0): OddsPoint[] {
  if (history.length === 0) return [{ t: t0, yes: 0.5 }, { t: t1, yes: 0.5 }];
  const from = Math.min(Math.max(t0, history[0].t), t1);
  const out: OddsPoint[] = [];
  let i = 0;
  const readAt = (t: number) => {
    while (i + 1 < history.length && history[i + 1].t <= t) i += 1;
    out.push({ t, yes: history[i].yes });
  };
  readAt(from);
  for (let k = 0; k <= steps; k += 1) {
    const t = t0 + ((t1 - t0) * k) / steps;
    if (t > from) readAt(t);
  }
  if (out.length === 1) out.push({ t: t1, yes: out[0].yes });
  const reach = (round * (t1 - t0)) / steps;
  if (!(reach > 0)) return out;
  // Price times time from the first trade up to each, so the average between
  // any two moments is one subtraction.
  const upTo = [0];
  for (let k = 1; k < history.length; k += 1) upTo.push(upTo[k - 1] + history[k - 1].yes * (history[k].t - history[k - 1].t));
  const total = (t: number): number => {
    let lo = 0;
    let hi = history.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (history[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    return upTo[lo] + history[lo].yes * (t - history[lo].t);
  };
  return out.map((o, k) => {
    // Near an end it averages less, evenly, so it closes on the true price.
    const near = Math.min(reach, o.t - from, t1 - o.t);
    if (k === 0 || k === out.length - 1 || !(near > 0)) return o;
    return { t: o.t, yes: (total(o.t + near) - total(o.t - near)) / (2 * near) };
  });
}

/** One bar of a side's candles: where it stood as the bar's stretch of time
 *  began, the furthest it went either way, and where it was left. */
export interface OddsCandle {
  /** The middle of the stretch. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

/** A window as `count` candles of Yes, or of No. A stretch nobody traded in
 *  is a level one; one from before the market opened is not drawn. */
export function oddsCandles(history: readonly OddsPoint[], side: MarketSide, t0: number, t1: number, count: number): OddsCandle[] {
  const step = (t1 - t0) / count;
  if (!(step > 0) || history.length === 0) return [];
  const out: OddsCandle[] = [];
  let i = 0;
  let last: number | null = null;
  while (i < history.length && history[i].t <= t0) {
    last = sideAt(side, history[i].yes);
    i += 1;
  }
  for (let k = 0; k < count; k += 1) {
    const end = k === count - 1 ? t1 : t0 + step * (k + 1);
    const seen: number[] = last === null ? [] : [last];
    while (i < history.length && history[i].t <= end) {
      seen.push(sideAt(side, history[i].yes));
      i += 1;
    }
    if (seen.length === 0) continue;
    last = seen[seen.length - 1];
    out.push({ t: t0 + step * (k + 0.5), o: seen[0], h: Math.max(...seen), l: Math.min(...seen), c: last });
  }
  return out;
}

/** A line through every one of these points that never passes outside two
 *  neighbours (a monotone cubic): smooth, and it shows no price that was not
 *  reached. */
export function smoothLine(pts: readonly { x: number; y: number }[]): string {
  if (pts.length === 0) return "";
  const f = (n: number) => n.toFixed(2);
  if (pts.length === 1) return `M${f(pts[0].x)} ${f(pts[0].y)}`;
  const last = pts.length - 1;
  const gap = pts.slice(0, last).map((a, i) => pts[i + 1].x - a.x);
  const slope = gap.map((g, i) => (g > 0 ? (pts[i + 1].y - pts[i].y) / g : 0));
  const lean = pts.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === last) return slope[last - 1];
    if (slope[i - 1] * slope[i] <= 0) return 0;
    const a = 2 * gap[i] + gap[i - 1];
    const b = gap[i] + 2 * gap[i - 1];
    return (a + b) / (a / slope[i - 1] + b / slope[i]);
  });
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  for (let i = 0; i < last; i += 1) {
    const third = gap[i] / 3;
    d += `C${f(pts[i].x + third)} ${f(pts[i].y + lean[i] * third)} ${f(pts[i + 1].x - third)} ${f(pts[i + 1].y - lean[i + 1] * third)} ${f(pts[i + 1].x)} ${f(pts[i + 1].y)}`;
  }
  return d;
}

export interface OddsMark {
  /** Down from the plot's top, in pixels. */
  y: number;
  text: string;
  /** Where a side stands now, as against a round step of the scale. */
  now: boolean;
  /** Whose figure it is, of the two that stand now. Level, it is neither's. */
  side: MarketSide | null;
}

/** The chart's scale. Yes and No are the same distance either side of 50%, so
 *  it reaches as far each way as the furthest either has been in the window
 *  (five points at the least: a market nobody has moved is not a cliff). It
 *  names where the two stand now, and round steps wherever there is room:
 *  `apart` is what the two keep between them, `clear` what a round step keeps
 *  from either. */
export function oddsScale(
  yes: readonly number[],
  yesNow: number,
  height: number,
  { apart: gap = 16, clear = 17 }: { apart?: number; clear?: number } = {}
): { lo: number; hi: number; marks: OddsMark[] } {
  const reach = Math.min(0.5, Math.max(0.05, Math.abs(yesNow - 0.5), ...yes.map((v) => Math.abs(v - 0.5))));
  const y = (v: number) => ((0.5 + reach - v) / (2 * reach)) * height;
  const pct = Math.round(yesNow * 100);
  const marks: OddsMark[] = [];
  if (pct === 50) marks.push({ y: y(0.5), text: "50%", now: true, side: null });
  else {
    // A point apart on a wide scale, the two would be written over each other.
    const apart = Math.max(0, gap - Math.abs(y(yesNow) - y(1 - yesNow))) / 2;
    const up = yesNow > 0.5 ? -1 : 1;
    marks.push({ y: y(yesNow) + up * apart, text: `${pct}%`, now: true, side: "Yes" });
    marks.push({ y: y(1 - yesNow) - up * apart, text: `${100 - pct}%`, now: true, side: "No" });
  }
  const step = [1, 2, 5, 10, 20].find((s) => (s / 100 / (2 * reach)) * height >= 30) ?? 25;
  for (let k = -Math.floor(50 / step); k <= Math.floor(50 / step); k += 1) {
    const at = 50 + k * step;
    if (Math.abs(at / 100 - 0.5) > reach + 1e-9) continue;
    const down = y(at / 100);
    if (marks.some((m) => Math.abs(m.y - down) < clear)) continue;
    marks.push({ y: down, text: `${at}%`, now: false, side: null });
  }
  return { lo: 0.5 - reach, hi: 0.5 + reach, marks };
}

// ── Who is in a market ──

/** What a holding is worth where its side stands now, and its gain on what
 *  it cost; once sold, what it brought. */
export function holdFigures(h: Pick<MarketHold, "side" | "shares" | "entry" | "sold">, yesNow: number): { valueUsd: number; pct: number } {
  const at = h.sold ? h.sold.price : sideAt(h.side, yesNow);
  return { valueUsd: h.shares * at, pct: (at / h.entry - 1) * 100 };
}

/** One side's trades from `since` on: its buys, its dollars, and how many
 *  people bought. */
export function sideTally(trades: readonly MarketTrade[], side: MarketSide, since: number): { buys: number; usd: number; buyers: number } {
  const own = trades.filter((t) => t.side === side && t.at >= since);
  const buys = own.filter((t) => t.act === "buy");
  return { buys: buys.length, usd: own.reduce((sum, t) => sum + t.usd, 0), buyers: new Set(buys.map((t) => t.handle)).size };
}

/** What `usd` on a side pays if that side is right: a dollar for every share
 *  it buys once the market's fee is paid. */
export const payout = (usd: number, price: number): number | null => thesisShares(usd, price) || null;

/** "64¢": what a share of a side costs. A price between two cents, as the
 *  middle of a bid and an ask can be, keeps its half. */
export function cents(price: number): string {
  const c = Math.min(99, Math.max(1, Math.round(price * 200) / 2));
  return `${Number.isInteger(c) ? c : c.toFixed(1)}¢`;
}

/** "37.2 shares at 64¢ + 5% fee, $1 each": the maths of a buy, in grey. */
export function shareWords(usd: number, price: number): string {
  const shares = payout(usd, price);
  if (shares === null) return "";
  return `${shares.toLocaleString("en-US", { maximumFractionDigits: 2 })} shares at ${cents(price)} + ${THESIS_FEE_PCT}% fee, $1 each`;
}

/** "6d 4h", "3h 12m", "40m": how long a market still takes trades. */
export function timeLeft(closesAt: number, now: number): string {
  const m = Math.floor((closesAt - now) / 60_000);
  if (m <= 0) return "Closed";
  const d = Math.floor(m / 1_440);
  const h = Math.floor((m % 1_440) / 60);
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m % 60 > 0 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.max(1, m)}m`;
}

// ── The thesis list ─────────────────────────────────────────────────────────

/** A figure in the row under a thesis's bubble. A meme's are market caps
 *  ("$291.6K"), everything else's are prices; a price over a thousand drops
 *  its cents, as the row has three of them. */
export function metricText(n: number | null, unit: "usd" | "cap"): string {
  if (!real(n)) return "—";
  if (unit === "cap") return usdCompact(n, 1);
  return n >= 1_000 ? `$${Math.round(n).toLocaleString("en-US")}` : fmtUsd(n);
}

export type ThesisOrder = "newest" | "top" | "following";
export type TradeFilter = "all" | "buy" | "sell";

/** When a thesis last came round: when it was posted, or put on somebody's
 *  timeline again. */
export const cameRound = (t: Pick<TokenThesis, "at" | "repostedBy">): number => Math.max(t.at, t.repostedBy?.at ?? 0);

/** The list in the order asked for. `Top` counts what people did with it. */
export function orderTheses<T extends Pick<TokenThesis, "at" | "repostedBy" | "hearts" | "comments" | "reposts" | "followed">>(
  rows: readonly T[],
  order: ThesisOrder
): T[] {
  const newest = (a: T, b: T) => cameRound(b) - cameRound(a);
  if (order === "following") return rows.filter((r) => r.followed).sort(newest);
  if (order === "top") {
    const stir = (r: T) => r.hearts + 2 * (r.comments ?? 0) + 2 * (r.reposts ?? 0);
    return [...rows].sort((a, b) => stir(b) - stir(a) || newest(a, b));
  }
  return [...rows].sort(newest);
}

export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "tag"; ticker: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "post"; handle: string; href: string };

/** A thesis's words, with its links drawn apart: a post on X by its author
 *  ("@name's post"), any other link by its site. Only http(s) is a link. A
 *  "$TICKER" is its chart's (cashtag.ts). */
export function textParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  const add = (s: string) => {
    let done = 0;
    for (const { at, ticker } of cashtags(s)) {
      if (at > done) out.push({ kind: "text", text: s.slice(done, at) });
      out.push({ kind: "tag", ticker });
      done = at + 1 + ticker.length;
    }
    if (done < s.length) out.push({ kind: "text", text: s.slice(done) });
  };
  let from = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    const raw = m[0].replace(/[.,!?;:]+$/, "");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    add(text.slice(from, m.index));
    from = (m.index ?? 0) + raw.length;
    const host = url.hostname.replace(/^(www|mobile)\./, "");
    const post = host === "x.com" || host === "twitter.com" ? /^\/([A-Za-z0-9_]{1,15})\/status\/\d+/.exec(url.pathname) : null;
    if (post) out.push({ kind: "post", handle: post[1], href: url.href });
    else out.push({ kind: "link", text: host, href: url.href });
  }
  add(text.slice(from));
  return out;
}

const SIZES: Readonly<Record<string, number>> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

/** Whether `words` have this dollar figure in them, as near as writing it round
 *  leaves it: a market's question may be its poster's own, and then need not
 *  say what it is decided on. */
export function saysFigure(words: string, usd: number): boolean {
  for (const [, figure, size] of words.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?|\.\d+)\s?([KMBT])?(?![a-z\d])/gi)) {
    const said = Number(figure.replace(/,/g, "")) * (size ? SIZES[size.toUpperCase()] : 1);
    if (Math.abs(said / usd - 1) < 0.03) return true;
  }
  return false;
}
