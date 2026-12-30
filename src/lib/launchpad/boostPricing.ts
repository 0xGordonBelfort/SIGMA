// DEX Boost pricing + key normalization — the ONE definition, shared by the
// purchase modal, the boost store and the server route that takes the money.
//
// WHY THIS FILE EXISTS AS ITS OWN MODULE. `SOL_PER_BOOST` used to live in
// useDexBoosts.ts, which is a `"use client"` module. The route that verifies
// payment has to price the purchase server-side — the client is not allowed
// to say what it owes — and a server route cannot import a client module. The
// alternative was a second copy of the number next to the payment check, i.e.
// the price the user is shown and the price the server enforces drifting
// apart silently. Money is the last place to keep two copies of a constant.
//
// Deliberately dependency-free so it is safe from a route handler, an edge
// runtime, a script or a React client component alike.

/** Headline price of a single Dex Boost, in SOL.
 *
 *  Changing it re-prices the next purchase and none that was already paid for:
 *  the route gives each its price before it is signed, signed by the server, and
 *  holds the payment to that one. A window that still shows the old price is told
 *  the new one, and nothing is charged. */
export const SOL_PER_BOOST = 0.02;

/** The most one payment can be redeemed for. The server refuses more, and does so
 *  after the payment was made: the window that sells them never asks for more. */
export const MAX_BOOSTS_PER_PURCHASE = 10_000;

/** Normalize a ticker into the canonical boost key.
 *
 *  Boosts are keyed by ticker, not mint — the same token carries different
 *  mint schemes across the gold rows, the carousel and the purchase modal, so
 *  a mint key would not line up between them.
 *
 *  ⚠️ THE SERVER RUNS THIS ON EVERY WRITE AND NEVER TRUSTS THE CLIENT'S
 *  CASING. Two rows differing only by case would split one token's score
 *  across two leaderboard entries, which is a paid feature quietly losing
 *  people's purchases. Returns "" for input that normalizes to nothing, which
 *  callers must reject rather than store.
 */
export function normalizeBoostTicker(ticker: string): string {
  return (ticker ?? "").trim().replace(/^\$+/, "").toUpperCase();
}
