// What a wallet made on the positions it has already closed.
//
// Founder, 2026-12-24, of the phone token page's Open / Closed switch, with
// four reference screenshots: "Those are supposed to display certain info
// based on how you toggle those switches. Let's pipe these in correctly". The
// Closed half lists people who bought and sold out: when they closed, what
// they made in dollars, and by how much.
//
// It is the replay averageEntry.ts runs, kept to its rules (average cost, a
// position sold down to nothing is closed and the next buy starts afresh),
// with the other half of the ledger written down: what each sell brought in.
//   • A sell brings in what it was paid for the tokens the record holds. The
//     share of it that sold tokens never bought here (sent in, granted) has no
//     cost on record, so it is no part of a trade and is left out.
//   • A position still open is no part of it either, however much of it has
//     been sold: it is on the Open list. It counts here once it is closed.
//   • Someone who closed more than once has their round trips added up: one
//     row, their whole gain, the date of the last close.
//
// Pure: numbers in, numbers out, in the units averageEntry.ts takes.

import type { EntryFill } from "./averageEntry";

export interface ClosedTrades {
  /** Tokens bought and sold again, over every round trip. */
  tokens: number;
  /** What they cost, and what selling them brought in, in the quote unit. */
  cost: number;
  proceeds: number;
  /** When the last of them closed, in milliseconds. */
  closedAt: number;
}

/** averageEntry.ts's own: held this little of the most held, it is closed. */
const DUST = 1e-9;

/** One wallet's closed positions, or null when it has closed none. */
export function closedTrades(fills: readonly EntryFill[]): ClosedTrades | null {
  const ordered = fills
    .filter((f) => Number.isFinite(f.tokens) && f.tokens > 0 && Number.isFinite(f.quote) && f.quote >= 0 && Number.isFinite(f.at))
    .map((f, i) => ({ f, i }))
    .sort((a, b) => a.f.at - b.f.at || a.i - b.i)
    .map((x) => x.f);
  const out: ClosedTrades = { tokens: 0, cost: 0, proceeds: 0, closedAt: 0 };
  let held = 0;
  let most = 0;
  // The round trip under way.
  let bought = 0;
  let paid = 0;
  let got = 0;
  for (const f of ordered) {
    if (f.side === "buy") {
      held += f.tokens;
      bought += f.tokens;
      paid += f.quote;
      if (held > most) most = held;
      continue;
    }
    if (held <= 0) continue;
    const sold = Math.min(f.tokens, held);
    got += f.quote * (sold / f.tokens);
    held -= sold;
    if (held <= most * DUST) {
      out.tokens += bought;
      out.cost += paid;
      out.proceeds += got;
      out.closedAt = f.at;
      held = 0;
      most = 0;
      bought = 0;
      paid = 0;
      got = 0;
    }
  }
  // A position that cost nothing on record has no gain to state.
  return out.tokens > 0 && out.cost > 0 ? out : null;
}
