// The rows of a profile's Positions tab: how they are ordered and looked for,
// and the sample book the Demo switch shows. Pure: no React, no fetch, and the
// clock is handed in. book.check.ts runs it.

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
  /** What it is worth now, or came to. */
  valueUsd: number | null;
  gainUsd: number | null;
  gainPct: number | null;
  /** When it was opened; closed, when it ended. */
  at: number;
}

export interface Book {
  open: readonly Position[];
  closed: readonly Position[];
}

/** What a perp's trade comes to at its leverage. The list has what the trade is
 *  worth to them: the money put down, and what it has made. */
export function perpSize(p: Pick<Position, "valueUsd" | "gainUsd" | "perp">): number {
  return ((p.valueUsd ?? 0) - (p.gainUsd ?? 0)) * (p.perp?.leverage ?? 1);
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
 *  cash, so the list and the figure over it are one book. */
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
    const valueUsd = i === held.length - 1 ? cents(left) : cents((investedUsd * parts[i]) / whole);
    left -= valueUsd;
    const perp = t.perpMax !== undefined;
    const gainPct = went(i, u, perp ? 84 : 190);
    const leverage = Math.min(t.perpMax ?? 1, [10, 5, 20, 3][Math.floor(u("l") * 4)]);
    return {
      key: `demo-open-${t.mint}`,
      on: on(t),
      ...(perp ? { perp: { side: u("s") < 0.68 ? ("long" as const) : ("short" as const), leverage } } : {}),
      amount: perp ? null : `${tokensCompact(valueUsd / t.priceUsd)} ${t.ticker}`,
      valueUsd,
      gainPct,
      gainUsd: cents(valueUsd - valueUsd / (1 + gainPct / 100)),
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
  usd: number;
  /** The market cap it was made at, where it is known. */
  capUsd: number | null;
  at: number;
}

/** The trades behind the sample book: every position was bought, and every
 *  closed one was sold again. */
export function sampleTrades(handle: string, book: Book): Trade[] {
  const cost = (p: Position) => cents((p.valueUsd ?? 0) - (p.gainUsd ?? 0));
  const row = (p: Position, side: Trade["side"], usd: number, at: number): Trade => ({ key: `${p.key}-${side}`, on: p.on, perp: p.perp, side, usd, capUsd: null, at });
  return [
    ...book.open.map((p) => row(p, "buy", cost(p), p.at)),
    ...book.closed.flatMap((p) => [
      row(p, "sell", p.valueUsd ?? 0, p.at),
      row(p, "buy", cost(p), p.at - Math.round((0.05 + 1.9 * unitOf(`${handle.toLowerCase()}:kept:${p.key}`)) * DAY)),
    ]),
  ].sort((a, b) => b.at - a.at);
}
