// The average entry of a position, from the fills that built it.
//
// Founder, 2026-12-23, of the "Avg. entry" figure the phone shows: "We have
// access to all the needed info." Every trade is on record (the curve's
// TokenTrade, the pool's DexSwap, Robinhood's EvmTrade, a stock's filled
// intent); this is the arithmetic that turns a run of them into one figure.
// positionEntry.ts reads the records and calls it.
//
// THE METHOD is average cost, the one a brokerage statement uses:
//   • a BUY adds its tokens and what it cost, so the average moves toward the
//     buy's own price by the buy's weight;
//   • a SELL takes tokens out AT the running average, so it changes how much
//     is held and never what the rest was entered at;
//   • a position sold down to nothing is closed: the next buy starts a new
//     average and does not inherit the old one.
// Tokens sold that were never bought on record (sent in from another wallet,
// granted, bought elsewhere) cannot be costed: such a sell takes out what the
// record holds, at most, and the rest is ignored.
//
// Pure: numbers in, numbers out. `quote` is whatever the venue is paid in
// (lamports, wei, dollars); only its RATIO to `tokens` matters, so raw units
// go in as they are stored.

export interface EntryFill {
  side: "buy" | "sell";
  /** What was paid (a buy) or received (a sell), in the venue's quote unit. */
  quote: number;
  /** Tokens bought or sold, in the token's own unit. */
  tokens: number;
  /** When, in milliseconds. Fills are costed oldest first. */
  at: number;
}

export interface EntryPosition {
  /** Tokens the fills leave held. */
  tokens: number;
  /** What those tokens cost, in the quote unit. */
  cost: number;
  /** cost ÷ tokens: the average entry, quote per token. Null with nothing held. */
  avg: number | null;
}

/** Held this little of the most ever held: the position is closed. A sell of
 *  "everything" often leaves a few raw units behind. */
const DUST = 1e-9;

export function averageEntry(fills: readonly EntryFill[]): EntryPosition {
  const ordered = fills
    .filter((f) => Number.isFinite(f.tokens) && f.tokens > 0 && Number.isFinite(f.quote) && f.quote >= 0 && Number.isFinite(f.at))
    .map((f, i) => ({ f, i }))
    // Oldest first; fills of one instant keep the order they came in.
    .sort((a, b) => a.f.at - b.f.at || a.i - b.i)
    .map((x) => x.f);
  let tokens = 0;
  let cost = 0;
  let most = 0;
  for (const f of ordered) {
    if (f.side === "buy") {
      tokens += f.tokens;
      cost += f.quote;
      if (tokens > most) most = tokens;
      continue;
    }
    if (tokens <= 0) continue;
    const sold = Math.min(f.tokens, tokens);
    cost -= cost * (sold / tokens);
    tokens -= sold;
    if (tokens <= most * DUST) {
      tokens = 0;
      cost = 0;
      most = 0;
    }
  }
  return { tokens, cost, avg: tokens > 0 ? cost / tokens : null };
}

/** Many wallets' fills in one asset, each wallet costed as its own position.
 *  A wallet whose fills leave nothing held (it sold out, or only ever sold)
 *  is absent. The holders list reads this (positionEntry
 *  .readHolderEntryRatios): one read of the ledger for every wallet shown. */
export function averageEntryByOwner(fills: readonly (EntryFill & { owner: string })[]): Map<string, EntryPosition> {
  const byOwner = new Map<string, EntryFill[]>();
  for (const f of fills) {
    const list = byOwner.get(f.owner);
    if (list) list.push(f);
    else byOwner.set(f.owner, [f]);
  }
  const out = new Map<string, EntryPosition>();
  for (const [owner, list] of byOwner) {
    const pos = averageEntry(list);
    if (pos.avg !== null && pos.avg > 0) out.set(owner, pos);
  }
  return out;
}
