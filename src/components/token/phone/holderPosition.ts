// The holder drawer's arithmetic and wording of numbers (HolderDrawer.tsx, and
// the Position card it shares). Pure: no React, no fetch, no clock of its
// own. holderPosition.check.ts runs every rule.
//
// Founder, 2026-12-23, with four reference screenshots of FOMO's own: "The
// large drawer that swings upwards and shows the holders buys and sells in
// the chart and avg entry as well as their portfolio/ current position. As
// well as the shareable link for said PNL position and we want to mimic these
// exactly". The formats below are read off those screenshots: "$13,281.21",
// "+$3,008.83", "18.9M PLAY", "Dec 23, 5:17PM", "4.6M at $538.7K MC",
// "Dec 23, 2026".
//
// ── THE FOOTING EVERY FIGURE HERE STANDS ON ──
// The trade ledger keeps what a fill paid in SOL and the tokens it moved, and
// nothing says what a SOL was worth as each landed (lib/portfolio/
// positionEntry.ts has the case). So a fill, like a holder's average entry,
// arrives as a RATIO: its own price over the price of the launch's latest
// trade. Everything is read at today's price from there:
//   a fill's dollars       tokens × today's price × its ratio
//   a fill's market cap    today's market cap × its ratio
//   invested               what is held today × the average entry's ratio
//   the gain               what is held today, less that
// These are the dollars the trades come to at today's SOL, not the dollars
// that left the wallet if SOL has moved since. The figures agree with one
// another: with no sell, the fills' dollars add up to "Invested" exactly, as
// the reference's three buys add up to its.

import { unitOf, type ChartPoint, type RangeKey } from "./phoneTokenMath";

/** One recorded fill of one wallet, as GET /api/launchpad/[mint]/holders/
 *  [owner] sends it. */
export interface HolderFill {
  id: string;
  side: "buy" | "sell";
  /** Whole tokens. */
  tokens: number;
  /** The fill's price ÷ the price of the launch's latest trade. Null for a
   *  fill that cannot be priced. */
  ratio: number | null;
  /** When, in milliseconds. */
  at: number;
}

export interface HolderPosition {
  /** What is held, at today's price. */
  valueUsd: number | null;
  /** What it cost: the value, at the average entry. */
  investedUsd: number | null;
  gainUsd: number | null;
  gainPct: number | null;
  /** The market cap the average entry comes to. */
  entryCapUsd: number | null;
  /** The price it comes to: how a stock's entry is written, by the share. */
  entryUsd: number | null;
}

const real = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

/** A holder's position, from what the holders list already knows of them:
 *  the dollars held and the average entry's ratio. With no ratio (a wallet
 *  with no recorded buy still held) only the value is known. */
export function holderPosition(
  valueUsd: number | null,
  entryRatio: number | null,
  capUsd: number | null,
  priceUsd: number | null = null
): HolderPosition {
  const value = real(valueUsd) && valueUsd >= 0 ? valueUsd : null;
  if (!real(entryRatio) || entryRatio <= 0) {
    return { valueUsd: value, investedUsd: null, gainUsd: null, gainPct: null, entryCapUsd: null, entryUsd: null };
  }
  const invested = value !== null ? value * entryRatio : null;
  return {
    valueUsd: value,
    investedUsd: invested,
    gainUsd: value !== null && invested !== null ? value - invested : null,
    gainPct: (1 / entryRatio - 1) * 100,
    entryCapUsd: real(capUsd) && capUsd > 0 ? capUsd * entryRatio : null,
    entryUsd: real(priceUsd) && priceUsd > 0 ? priceUsd * entryRatio : null,
  };
}

/** The dollars a fill comes to, at today's price. */
export function fillUsd(fill: HolderFill, priceUsd: number | null): number | null {
  if (!real(fill.ratio) || fill.ratio <= 0 || !real(priceUsd) || priceUsd <= 0) return null;
  return fill.tokens * priceUsd * fill.ratio;
}

/** The market cap a fill landed at, read at today's market cap. */
export function fillCap(fill: HolderFill, capUsd: number | null): number | null {
  if (!real(fill.ratio) || fill.ratio <= 0 || !real(capUsd) || capUsd <= 0) return null;
  return capUsd * fill.ratio;
}

/** "18.9M", "4.6M", "950", "12.5K": a count of tokens, as the reference
 *  writes one. Under one token it keeps what figures it has. */
export function tokensCompact(n: number | null | undefined): string {
  if (!real(n) || n < 0) return "—";
  const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
  if (n >= 1e9) return `${trim((n / 1e9).toFixed(1))}B`;
  if (n >= 1e6) return `${trim((n / 1e6).toFixed(1))}M`;
  if (n >= 1e3) return `${trim((n / 1e3).toFixed(1))}K`;
  if (n >= 1) return trim(n.toFixed(n >= 100 ? 0 : 2));
  return n === 0 ? "0" : trim(n.toFixed(4));
}

/** "Dec 23, 5:17PM": when a fill landed, as the reference's list writes it.
 *  `timeZone` is for the self-check; left out, the reader's own. */
export function fillWhen(at: number, timeZone?: string): string {
  const d = new Date(at);
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone });
  // The clock comes with a space before AM / PM (a narrow one in some
  // browsers); the reference writes none.
  const clock = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone }).replace(/\s+/g, "");
  return `${day}, ${clock}`;
}

/** "Dec 23, 2026": the Position card's date. */
export function cardDate(at: number, timeZone?: string): string {
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
}

/** The chart window the drawer opens on: the shortest of 1H, 4H and ALL that
 *  holds the holder's first fill, with a little of the window to spare so its
 *  mark is not on the chart's very edge. The reference opened on 4H for buys
 *  that began three hours back, over a page that stood on 1H. LIVE is never
 *  picked: it is the page's own running view. No fill: no opinion (null). */
export function windowFor(firstAt: number | null, now: number): RangeKey | null {
  if (!real(firstAt)) return null;
  const age = Math.max(0, now - firstAt);
  if (age <= 60 * 60_000 * 0.92) return "1h";
  if (age <= 4 * 60 * 60_000 * 0.92) return "4h";
  return "all";
}

/** The chart's value at a moment, between the candles either side of it. The
 *  first candle's before the window, the last's after it. Null with none. */
export function valueAt(points: readonly Pick<ChartPoint, "t" | "c">[], t: number): number | null {
  if (points.length === 0) return null;
  if (t <= points[0].t) return points[0].c;
  for (let i = 1; i < points.length; i += 1) {
    const b = points[i];
    if (t <= b.t) {
      const a = points[i - 1];
      return b.t > a.t ? a.c + ((b.c - a.c) * (t - a.t)) / (b.t - a.t) : b.c;
    }
  }
  return points[points.length - 1].c;
}

/** The position as it stood at moment `t`, for the card's "Replay trade": the
 *  fills up to then, costed as the ledger costs them (a sell takes tokens out
 *  at the running average), against the chart's value at `t`. Before the first
 *  buy there is no position and both figures are zero. `capAt` is the chart's
 *  market cap at `t`; `capNow` and `priceNow` are today's. */
export function positionAt(
  fills: readonly HolderFill[],
  t: number,
  capAt: number | null,
  capNow: number | null,
  priceNow: number | null
): { gainUsd: number; gainPct: number } | null {
  if (!real(capAt) || !real(capNow) || capNow <= 0 || !real(priceNow) || priceNow <= 0) return null;
  let tokens = 0;
  let cost = 0;
  for (const f of [...fills].sort((a, b) => a.at - b.at)) {
    if (f.at > t || !real(f.ratio) || f.ratio <= 0 || !(f.tokens > 0)) continue;
    if (f.side === "buy") {
      tokens += f.tokens;
      cost += f.tokens * priceNow * f.ratio;
    } else if (tokens > 0) {
      const sold = Math.min(f.tokens, tokens);
      cost -= cost * (sold / tokens);
      tokens -= sold;
    }
  }
  if (!(tokens > 0) || !(cost > 0)) return { gainUsd: 0, gainPct: 0 };
  const value = tokens * priceNow * (capAt / capNow);
  return { gainUsd: value - cost, gainPct: ((value - cost) / cost) * 100 };
}

// ── SAMPLE FILLS (the viewer's Demo switch only) ────────────────────────────
// A sample holder (phoneTokenMath.sampleHolding) is a person, the dollars they
// hold and the cap they came in at. Their drawer needs the trades behind that
// entry, and the demo library has none for a person: its tape is of other
// wallets, all at one price. So a sample holder's fills are made here, and
// made to AGREE with their row: one to three buys whose average is exactly
// the row's entry, and for about a third of them a sell of part of it since
// (a sell leaves the average where it was). Never shown for a real holder,
// whose fills are the ledger's.

/** Sample holder `i`'s fills, oldest first. `tokens` is what the row holds
 *  today and `ratio` its average entry over today's price. */
export function sampleFills(seed: string, i: number, tokens: number, ratio: number, now: number): HolderFill[] {
  if (!(tokens > 0) || !(ratio > 0)) return [];
  const u = (k: string) => unitOf(`${seed}:f${k}${i}`);
  const count = 1 + Math.floor(u("n") * 3);
  const trimmed = u("x") < 0.34 ? 0.2 + 0.2 * u("y") : 0;
  // What was bought in all: what is held, and what has been sold since.
  const bought = tokens / (1 - trimmed);
  const shares = count === 1 ? [1] : count === 2 ? [0.35 + 0.3 * u("a")] : [0.25 + 0.2 * u("a"), 0.2 + 0.15 * u("b")];
  if (count > 1) shares.push(1 - shares.reduce((sum, s) => sum + s, 0));
  // Each buy's price beside the average. The last is whatever makes the
  // average come out exact; the others stay within 15% so it stays positive.
  const rel = shares.slice(0, -1).map((_, k) => 0.85 + 0.3 * u(`r${k}`));
  rel.push((1 - rel.reduce((sum, r, k) => sum + r * shares[k], 0)) / shares[shares.length - 1]);
  // The first buy landed either inside the last hour or a few hours back, and
  // the rest are spread from there toward now: so the trades run across the
  // window the drawer opens on (windowFor), as the reference's three buys run
  // across its 4H, and are not bunched at its right edge.
  const span = (u("w") < 0.35 ? 24 + 28 * u("s") : 105 + 110 * u("s")) * 60_000;
  const steps = count + (trimmed ? 1 : 0);
  const fills: HolderFill[] = shares.map((share, k) => ({
    id: `demo-fill-${seed}-${i}-${k}`,
    side: "buy" as const,
    tokens: bought * share,
    ratio: ratio * rel[k],
    at: Math.round(now - span * (1 - k / steps)),
  }));
  if (trimmed) {
    fills.push({
      id: `demo-fill-${seed}-${i}-s`,
      side: "sell",
      tokens: bought * trimmed,
      ratio: Math.min(1.2, ratio * (1.12 + 0.3 * u("p"))),
      at: Math.round(now - span * (1 - count / steps)),
    });
  }
  return fills;
}
