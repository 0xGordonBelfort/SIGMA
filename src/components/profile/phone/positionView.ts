// One position of somebody's, worked out for its drawer (PositionDrawer): which of their trades are
// part of it, and what it has made. Nothing here is counted on what somebody put down for a perp:
// that figure is nobody else's to see (founder, 2026-12-26).

import type { HolderFill, HolderPosition } from "@/components/token/phone/holderPosition";
import { holderPosition } from "@/components/token/phone/holderPosition";
import type { Book, Held, Position, Trade } from "./book";

/** The clock of two records of one trade may differ by this. */
const SAME_MS = 60_000;

const same = (a: Held, b: Held) => (a.marketMint !== null ? a.marketMint === b.marketMint : a.ticker === b.ticker && a.assetClass === b.assetClass);

/** Its own trades, oldest first: from where it began to where it ended. One token held, sold and
 *  held again is two positions, and each has its own. */
export function tradesOf(position: Position, open: boolean, book: Book, trades: readonly Trade[]): Trade[] {
  const ends = book.closed.filter((p) => p.key !== position.key && same(p.on, position.on) && !!p.perp === !!position.perp).map((p) => p.at);
  const after = Math.max(0, ...ends.filter((at) => open || at < position.at));
  return trades
    .filter((t) => same(t.on, position.on) && !!t.perp === !!position.perp && t.at > after + (after > 0 ? SAME_MS : 0) && (open || t.at <= position.at + SAME_MS))
    .sort((a, b) => a.at - b.at);
}

/** The position a trade is part of: what is held of it now, else the round trip it stands in. */
export function positionOf(trade: Trade, book: Book): { position: Position; open: boolean } | null {
  const of = (p: Position) => same(p.on, trade.on) && !!p.perp === !!trade.perp;
  const held = book.open.find((p) => of(p) && trade.at >= p.at - SAME_MS);
  if (held) return { position: held, open: true };
  const ended = book.closed.filter((p) => of(p) && p.at >= trade.at - SAME_MS).sort((a, b) => a.at - b.at)[0];
  return ended ? { position: ended, open: false } : null;
}

/** What it cost: what it is worth, or came to, less what it has made. */
export const costOf = (p: Position): number | null => (p.valueUsd !== null && p.gainUsd !== null ? p.valueUsd - p.gainUsd : null);

/** A coin or a share still held, against its market cap and price now. */
export function heldPosition(p: Position, capUsd: number | null, priceUsd: number | null): HolderPosition {
  return holderPosition(p.valueUsd, p.gainPct !== null && p.gainPct > -100 ? 1 / (1 + p.gainPct / 100) : null, capUsd, priceUsd);
}

/** A round trip that has ended. Its entry is what the buys came to, where their market caps are known. */
export function closedPosition(p: Position, buys: readonly Trade[], capUsd: number | null, priceUsd: number | null): HolderPosition {
  const spent = costOf(p);
  const at = buys.filter((t): t is Trade & { usd: number; capUsd: number } => t.usd !== null && t.usd > 0 && t.capUsd !== null && t.capUsd > 0);
  const usd = at.reduce((sum, t) => sum + t.usd, 0);
  const cap = at.length > 0 ? usd / at.reduce((sum, t) => sum + t.usd / t.capUsd, 0) : null;
  return {
    valueUsd: p.valueUsd,
    investedUsd: spent,
    gainUsd: p.gainUsd,
    gainPct: p.gainPct ?? (spent !== null && spent > 0 && p.gainUsd !== null ? (p.gainUsd / spent) * 100 : null),
    entryCapUsd: cap,
    entryUsd: cap !== null && capUsd !== null && capUsd > 0 && priceUsd !== null ? (priceUsd * cap) / capUsd : null,
  };
}

/** A perp, as it can be shown to others: its size, what the market has done to it in dollars, and
 *  the price's own move from the entry. Never a percent of what was put down. */
export function perpPosition(p: Position, open: boolean, priceUsd: number | null): HolderPosition {
  const way = p.perp?.side === "short" ? -1 : 1;
  const size = p.valueUsd !== null && p.gainUsd !== null ? p.valueUsd - way * p.gainUsd : null;
  const move = size !== null && size > 0 && p.gainUsd !== null ? p.gainUsd / size : null;
  return {
    valueUsd: p.valueUsd,
    investedUsd: size,
    gainUsd: p.gainUsd,
    gainPct: move !== null ? move * 100 : null,
    entryCapUsd: null,
    entryUsd: open && priceUsd !== null && move !== null && 1 + way * move > 0 ? priceUsd / (1 + way * move) : null,
  };
}

/** The trades as the chart and the shared card take them. */
export function fillsOf(trades: readonly Trade[], capUsd: number | null, priceUsd: number | null): HolderFill[] {
  return trades.map((t) => {
    const ratio = t.capUsd !== null && capUsd !== null && capUsd > 0 ? t.capUsd / capUsd : null;
    const price = priceUsd !== null && ratio !== null ? priceUsd * ratio : priceUsd;
    return { id: t.key, side: t.side, tokens: t.usd !== null && price !== null && price > 0 ? t.usd / price : 0, ratio, at: t.at };
  });
}
