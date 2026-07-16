// Auctions — base-unit ↔ display-unit conversion. Isomorphic (the bid modal
// signs the RAW amount into the memo; the server decodes/validates the same
// way): SOL = lamports (1e9), DIAMONDS = whole units.

import type { AuctionCurrency } from "./types";

export function toDisplay(raw: bigint, currency: AuctionCurrency): number {
  return currency === "SOL" ? Number(raw) / 1e9 : Number(raw);
}

export function toRawUnits(display: number, currency: AuctionCurrency): bigint {
  return currency === "SOL" ? BigInt(Math.round(display * 1e9)) : BigInt(Math.round(display));
}
