// The rows of the phone token page's Holders tab, as the routes serve them.
// Type-only and client-safe: numbers, strings and nulls.
//
// A ratio is a price over the asset's latest one (0.5 is an entry at half
// today's price): lib/portfolio/positionEntry.ts says why the ledger's
// figures are ratios and not dollars.

export interface OpenHolder {
  key: string;
  /** The wallet, where the list is of wallets; null for a member's account. */
  owner: string | null;
  handle: string | null;
  name: string | null;
  avatarUrl: string | null;
  /** Whole tokens held now (a stock's, in shares). */
  tokens: number;
  /** Their average entry, where their buys are on record. */
  entryRatio: number | null;
  /** The same in dollars, for a stock and a coin from outside: what was bought
   *  of them is on record in dollars. */
  entryUsd: number | null;
}

export interface ClosedHolder {
  key: string;
  owner: string | null;
  handle: string | null;
  name: string | null;
  avatarUrl: string | null;
  /** Whole tokens bought and sold again. */
  tokens: number;
  entryRatio: number;
  exitRatio: number;
  /** The two are dollars and no ratios: these trades are on record in dollars. */
  usd?: true;
  /** When the last of it was sold, in milliseconds. */
  closedAt: number;
}

/** GET /api/market-tokens/members */
export interface MembersAnswer {
  open: OpenHolder[];
  closed: ClosedHolder[];
  /** Why there is nothing to show, when it is not that nobody holds it. */
  reason?: string;
}
