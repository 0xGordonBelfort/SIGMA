// A thesis market's own record, as its page draws it: who holds which side and
// how its odds got where they are. Pure: marketBook.check.ts runs it.
//
// The rows are the ledger's bets, each at the price it was made at. Nothing
// can be sold back to it yet, so what somebody holds is everything they have
// bought, and nobody has a closed trade.

import type { MarketHold, MarketSide, MarketTrade, OddsPoint } from "./market";

/** One bet, in dollars. */
export interface BetRow {
  id: string;
  handle: string;
  avatarUrl: string | null;
  side: MarketSide;
  usd: number;
  /** What a share cost, 0 to 1. */
  price: number;
  shares: number;
  at: number;
}

export const tradesOf = (bets: readonly BetRow[]): MarketTrade[] =>
  bets.map((b) => ({ key: b.id, handle: b.handle, avatarUrl: b.avatarUrl, side: b.side, act: "buy", usd: b.usd, price: b.price, at: b.at }));

/** What each person holds of each side: their shares, and what one cost them on
 *  average (the market's fee is not in it, as a trade's is not in a token's
 *  entry). Most dollars in first. */
export function holdsOf(bets: readonly BetRow[]): MarketHold[] {
  const paid = new Map<string, number>();
  const cost = new Map<string, number>();
  const holds = new Map<string, MarketHold>();
  for (const b of bets) {
    if (!(b.shares > 0) || !(b.usd > 0)) continue;
    const key = `${b.handle}:${b.side}`;
    const worth = (cost.get(key) ?? 0) + b.shares * b.price;
    const shares = (holds.get(key)?.shares ?? 0) + b.shares;
    paid.set(key, (paid.get(key) ?? 0) + b.usd);
    cost.set(key, worth);
    holds.set(key, { key, handle: b.handle, avatarUrl: b.avatarUrl, side: b.side, shares, entry: worth / shares, sold: null });
  }
  return [...holds.values()].sort((a, b) => (paid.get(b.key) ?? 0) - (paid.get(a.key) ?? 0));
}

/** What Yes has stood at: level as the market opened, then where each trade
 *  left it, oldest first. Past `most` moments the older ones are thinned
 *  evenly and the newest `whole` of them are all kept. */
export function historyOf(openedAt: number, points: readonly OddsPoint[], most = 800, whole = 300): OddsPoint[] {
  const own = points.filter((o) => o.yes > 0 && o.yes < 1).sort((a, b) => a.t - b.t);
  const start: OddsPoint = { t: Math.min(openedAt, own[0]?.t ?? openedAt), yes: 0.5 };
  if (own.length <= most) return [start, ...own];
  const older = own.slice(0, own.length - whole);
  const step = Math.ceil(older.length / (most - whole));
  return [start, ...older.filter((_, i) => i % step === 0), ...own.slice(own.length - whole)];
}
