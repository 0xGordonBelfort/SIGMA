// The day in a few lines, for the recap at the top of For You (Recap.tsx). Every figure is the
// board's own: what a token trades at, and what it did in a day. Pure.

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import type { Held } from "@/components/profile/phone/book";
import { pctAbs, usdCompact, usdPrice } from "@/components/token/phone/phoneTokenMath";
import type { SampleToken } from "@/components/token/phone/tabSamples";
import type { UniverseMarket } from "@/features/perps/hl/universe";

/** Words, and between them the tickers that open a chart. */
export type Line = readonly (string | Held)[];

export interface RecapData {
  /** The day it is of, as a device keeps it: "2026-12-27". */
  id: string;
  title: string;
  at: number;
  lines: readonly Line[];
}

/** "$48,323": a price in the thousands goes without its cents. */
export const priced = (usd: number) => usdPrice(usd).replace(/^(\$\d[\d,]*,\d{3})\.\d\d$/, "$1");

/** "down 2.69%", "up 559%": from a hundred on without the parts of one. */
const went = (move: number) => `${move < 0 ? "down" : "up"} ${Math.abs(move) < 100 ? pctAbs(move) : `${Math.round(Math.abs(move)).toLocaleString("en-US")}%`}`;

const heldOf = (t: SampleToken): Held => ({
  assetClass: t.perpMax !== undefined ? "PERP" : t.stock ? "STOCK" : "MEME",
  name: t.name,
  ticker: t.ticker,
  imageUrl: t.imageUrl,
  chain: t.chain,
  marketMint: t.perpMax !== undefined ? `perp:${t.mint}` : t.mint,
});

const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

export function recapOf(spot: readonly SampleToken[], pairs: readonly SampleToken[], board: readonly BoardToken[], perps: readonly UniverseMarket[], now: number): RecapData | null {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const of = new Date(day.getTime() - 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  const rows = [
    ...pairs.map((t) => ({ t, move: perps.find((m) => m.coin === t.mint)?.change24h ?? null, volume: 0 })),
    ...spot.map((t) => {
      const row = board.find((r) => `${r.chain}:${r.tokenAddress}` === t.mint);
      return { t, move: row?.change24hPct ?? null, volume: row?.volume24hUsd ?? 0 };
    }),
  ].filter(
    // "$2027" is a token too, and in a line of words reads as money.
    (r): r is { t: SampleToken; move: number; volume: number } => r.move !== null && Number.isFinite(r.move) && r.move !== 0 && /[a-z]/i.test(r.t.ticker)
  );
  if (rows.length === 0) return null;
  const left = [...rows];
  const take = (row: (typeof rows)[number] | undefined) => {
    if (row) left.splice(left.indexOf(row), 1);
    return row;
  };
  const lines: Line[] = [];
  const first = take(left.find((r) => r.t.perpMax !== undefined));
  if (first) lines.push([heldOf(first.t), ` trades at ${priced(first.t.priceUsd)}, ${went(first.move)} on the day.`]);
  const best = take([...left].sort((a, b) => b.move - a.move)[0]);
  if (best && best.move > 0) lines.push([heldOf(best.t), ` gained the most, ${went(best.move)}${best.t.perpMax === undefined ? ` to a market cap of ${usdCompact(best.t.capUsd)}` : ""}.`]);
  const most = take(left.filter((r) => r.volume > 0).sort((a, b) => b.volume - a.volume)[0]);
  if (most) lines.push([heldOf(most.t), ` was the most traded, with ${usdCompact(most.volume)} in 24 hours.`]);
  const worst = take([...left].sort((a, b) => a.move - b.move)[0]);
  if (worst && worst.move < 0) lines.push([heldOf(worst.t), ` fell the furthest, ${went(worst.move)}.`]);
  const stock = take(left.find((r) => r.t.stock));
  if (stock) lines.push([heldOf(stock.t), ` is at ${priced(stock.t.priceUsd)} a share, ${went(stock.move)}.`]);
  return {
    id: `${of.getFullYear()}-${pad(of.getMonth() + 1)}-${pad(of.getDate())}`,
    title: `Recap: ${of.toLocaleString("en-US", { month: "long" })} ${nth(of.getDate())}, ${of.getFullYear()}`,
    at: day.getTime(),
    lines,
  };
}
