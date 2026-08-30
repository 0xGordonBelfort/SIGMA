// Collections — base-unit ↔ display-unit conversion.
//
// Deliberately a byte-for-byte sibling of src/lib/auctions/clientUnits.ts:
// SOL = lamports (1e9), DIAMONDS = whole units. Kept as its own module rather
// than importing the auctions one because the two currencies are separate
// unions (CollectionCurrency vs AuctionCurrency) and a shared helper would
// have to widen to `string`, which is exactly how a diamond price starts
// getting divided by 1e9.

import type { CollectionCurrency } from "./types";

export function toDisplay(raw: bigint, currency: CollectionCurrency): number {
  return currency === "SOL" ? Number(raw) / 1e9 : Number(raw);
}

export function toRawUnits(display: number, currency: CollectionCurrency): bigint {
  return currency === "SOL" ? BigInt(Math.round(display * 1e9)) : BigInt(Math.round(display));
}
