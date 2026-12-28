// The rows of a profile's lists: what they carry, how they are ordered and
// looked for, and the sample book the Demo switch shows. Pure: no React, no
// fetch, and the clock is handed in. book.check.ts runs it; the server makes the
// real rows (lib/profile/bookMath).

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { tokensCompact } from "@/components/token/phone/holderPosition";
import { unitOf } from "@/components/token/phone/phoneTokenMath";
import type { SampleToken } from "@/components/token/phone/tabSamples";
import type { ThesisAssetClass } from "@/lib/thesis/types";

/** What a row is about: enough to draw it, and to open its chart. */
export interface Held {
  assetClass: ThesisAssetClass;
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  /** What its chart is found by (token/phone/linkable foundThesis). */
  marketMint: string | null;
}

/** One position, open or closed. A closed one is one round trip: out of a token
 *  and back in again later is two rows, as in the reference. */
export interface Position {
  key: string;
  on: Held;
  perp?: { side: "long" | "short"; leverage?: number };
  /** How much of it is held: "18.9M GOAT". */
  amount: string | null;
  /** What it is worth now, or came to. A perp's is the size of the trade. */
  valueUsd: number | null;
  gainUsd: number | null;
  /** None for an open perp: it would be counted on the margin, which is nobody
   *  else's to see. */
  gainPct: number | null;
  /** When it was opened; closed, when it ended. */
  at: number;
}

export interface Book {
  open: readonly Position[];
  closed: readonly Position[];
}

/** What the tokens and stocks they hold come to. Null while one of them has no
 *  price: a figure short of it would read as the whole. A perp is no part of it:
 *  its row has the size of the trade, which is not money they have, and what
 *  somebody put down for one is not shown to anybody else (founder,
 *  2026-12-26). */
export function heldUsd(book: Book): number | null {
  let sum = 0;
  for (const p of book.open) {
    if (isPerp(p)) continue;
    if (!known(p.valueUsd)) return null;
    sum += p.valueUsd;
  }
  return sum;
}

/** What an open perp was opened at, of what it trades at now: its size less what
 *  the market has done to it. */
export function entryOf(p: Pick<Position, "valueUsd" | "gainUsd" | "perp">, priceUsd: number): number {
  const way = p.perp?.side === "short" ? -1 : 1;
  return p.valueUsd ? priceUsd * (1 - (way * (p.gainUsd ?? 0)) / p.valueUsd) : priceUsd;
}

export type PositionKind = "all" | "tokens" | "perps";
export type PositionOrder = "recent" | "value" | "gain" | "loss";

export const isPerp = (p: Pick<Position, "on">): boolean => p.on.assetClass === "PERP";

const known = (n: number | null): n is number => n !== null && Number.isFinite(n);

/** The rows of a list. One whose figure nobody knows goes under those with it. */
export function listed(rows: readonly Position[], o: { kind: PositionKind; order: PositionOrder; query: string }): Position[] {
  const q = o.query.trim().replace(/^\$/, "").toLowerCase();
  const of = (p: Position): number | null => (o.order === "recent" ? p.at : o.order === "value" ? p.valueUsd : p.gainUsd);
  const way = o.order === "loss" ? 1 : -1;
  return rows
    .filter((p) => o.kind === "all" || isPerp(p) === (o.kind === "perps"))
    .filter((p) => q === "" || p.on.ticker.toLowerCase().includes(q) || p.on.name.toLowerCase().includes(q))
    .sort((a, b) => {
      const x = of(a);
      const y = of(b);
      if (!known(x) || !known(y)) return known(x) ? -1 : known(y) ? 1 : 0;
      return way * (x - y);
    });
}

/** Two lists as one, newest first. `paged` may go on past what is here (`more`):
 *  what is older than its last waits for the rest of it, so that nothing is ever
 *  put in over a row that was already read. */
export function inOrder<T extends { at: number }>(whole: readonly T[], paged: readonly T[], more = false): T[] {
  const from = more ? Math.min(...paged.map((x) => x.at)) : -Infinity;
  return [...whole.filter((x) => x.at >= from), ...paged].sort((a, b) => b.at - a.at);
}

const DAY = 86_400_000;
const cents = (n: number) => Math.round(n * 100) / 100;

const on = (t: SampleToken): Held => ({
  assetClass: t.perpMax !== undefined ? "PERP" : t.stock ? "STOCK" : "MEME",
  name: t.name,
  ticker: t.ticker,
  imageUrl: t.imageUrl,
  chain: t.chain,
  marketMint: t.perpMax !== undefined ? `perp:${t.mint}` : t.mint,
});

/** How far one went, in percent. Every third is down: left to chance, some
 *  accounts would never have lost a trade. */
const went = (i: number, u: (k: string) => number, most: number) => (i % 3 === 2 ? -(3 + 34 * u("g")) : 4 + most * u("g") * u("g"));

/** The sample book of one account, on real tokens at real prices. What is open
 *  comes to exactly `investedUsd`, the part of the sample balance that is not
 *  cash, a perp counting for what it is worth to them: the money put down and
 *  what it has made, of which its row has only the last. */
export function sampleBook(handle: string, investedUsd: number, spot: readonly SampleToken[], pairs: readonly SampleToken[], now: number): Book {
  const h = handle.toLowerCase();
  const turn = <T extends { mint: string }>(list: readonly T[]) => [...list].sort((a, b) => unitOf(`${h}:pick:${a.mint}`) - unitOf(`${h}:pick:${b.mint}`));
  const held = [...turn(spot).slice(0, 4), ...turn(pairs).slice(0, 2)];
  if (held.length === 0) return { open: [], closed: [] };

  const parts = held.map((t, i) => (1 / (i + 1.4)) * (0.75 + 0.5 * unitOf(`${h}:part:${t.mint}`)));
  const whole = parts.reduce((a, b) => a + b, 0);
  let left = cents(investedUsd);
  const open = held.map((t, i): Position => {
    const u = (k: string) => unitOf(`${h}:open:${t.mint}:${k}`);
    const worth = i === held.length - 1 ? cents(left) : cents((investedUsd * parts[i]) / whole);
    left -= worth;
    const perp = t.perpMax !== undefined;
    const pct = went(i, u, perp ? 84 : 190);
    const gainUsd = cents(worth - worth / (1 + pct / 100));
    const side = u("s") < 0.68 ? ("long" as const) : ("short" as const);
    const leverage = Math.min(t.perpMax ?? 1, [10, 5, 20, 3][Math.floor(u("l") * 4)]);
    return {
      key: `demo-open-${t.mint}`,
      on: on(t),
      ...(perp ? { perp: { side, leverage } } : {}),
      amount: perp ? null : `${tokensCompact(worth / t.priceUsd)} ${t.ticker}`,
      valueUsd: perp ? cents((worth - gainUsd) * leverage + (side === "long" ? gainUsd : -gainUsd)) : worth,
      gainPct: perp ? null : pct,
      gainUsd,
      at: now - Math.round((0.08 + 9 * u("t")) * DAY),
    };
  });

  const all = [...spot, ...pairs];
  let at = now - 0.4 * DAY;
  const closed = Array.from({ length: 7 + Math.floor(5 * unitOf(`${h}:closed`)) }, (_, i): Position => {
    const u = (k: string) => unitOf(`${h}:shut:${i}:${k}`);
    const t = all[Math.floor(u("p") * all.length) % all.length];
    const perp = t.perpMax !== undefined;
    const gainPct = went(i, u, perp ? 70 : 150);
    const cost = 25 + 900 * u("c") * u("c");
    at -= Math.round((0.2 + 2.6 * u("t")) * DAY);
    return {
      key: `demo-closed-${i}`,
      on: on(t),
      ...(perp ? { perp: { side: u("s") < 0.68 ? ("long" as const) : ("short" as const) } } : {}),
      amount: null,
      valueUsd: cents(cost * (1 + gainPct / 100)),
      gainUsd: cents((cost * gainPct) / 100),
      gainPct,
      at,
    };
  });
  return { open, closed };
}

/** A buy or a sell, as the Activity tab has it. */
export interface Trade {
  key: string;
  on: Held;
  perp?: Position["perp"];
  side: "buy" | "sell";
  /** Null where nobody knows what it came to in dollars. */
  usd: number | null;
  /** `usd` is the size of a perp's trade, and not money that changed hands. */
  sized?: true;
  /** The market cap it was made at, where it is known. */
  capUsd: number | null;
  /** It was added to what they had of it already. */
  more?: true;
  at: number;
}

/** A token they put through the launchpad. */
export interface Launched {
  key: string;
  on: Held;
  capUsd: number | null;
  at: number;
}

/** How somebody trades, for the top of their profile. */
export interface Trading {
  tradeCount: number;
  /** Over the positions they have closed; null with none whose start is known. */
  avgHoldSeconds: number | null;
}

/** What a profile lists of somebody, as GET /api/users/[username]/book answers
 *  it: the same for whoever asks. */
export interface PublicBook extends Book {
  trades: readonly Trade[];
  launches: readonly Launched[];
  trading: Trading;
  /** A part of it could not be read just now: what is here is right, and is not
   *  all of it. */
  partial?: true;
}

/** The trades behind the sample book: every position was bought, and every
 *  closed one was sold again. A perp's have its size, and are no cash. With the
 *  clock, most of what is open was bought in two goes, the second of them lately. */
export function sampleTrades(handle: string, book: Book, now?: number): Trade[] {
  const cost = (p: Position) => cents((p.valueUsd ?? 0) - (p.perp?.side === "short" ? -1 : 1) * (p.gainUsd ?? 0));
  const row = (p: Position, side: Trade["side"], usd: number, at: number): Trade => ({ key: `${p.key}-${side}`, on: p.on, perp: p.perp, side, usd, ...(p.perp ? { sized: true as const } : {}), capUsd: null, at });
  const bought = (p: Position): Trade[] => {
    const u = (k: string) => unitOf(`${handle.toLowerCase()}:more:${p.key}:${k}`);
    if (now === undefined || u("if") > 0.7) return [row(p, "buy", cost(p), p.at)];
    const more = cents(cost(p) * (0.2 + 0.4 * u("part")));
    const late = now - 3 * 60_000 - Math.round((now - p.at) * 0.6 * u("when") ** 3);
    return [{ ...row(p, "buy", more, late), key: `${p.key}-more`, more: true }, row(p, "buy", cents(cost(p) - more), p.at)];
  };
  return [
    ...book.open.flatMap(bought),
    ...book.closed.flatMap((p) => [
      row(p, "sell", p.valueUsd ?? 0, p.at),
      row(p, "buy", cost(p), p.at - Math.round((0.05 + 1.9 * unitOf(`${handle.toLowerCase()}:kept:${p.key}`)) * DAY)),
    ]),
  ].sort((a, b) => b.at - a.at);
}
