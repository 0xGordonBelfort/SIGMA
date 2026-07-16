// Auctions — display formatting (mirrors bagwork/diamonds conventions).

import type { AuctionCurrency } from "./types";

export function auctionCurrencyGlyph(c: AuctionCurrency): string {
  return c === "SOL" ? "◎" : "◆";
}

/** SOL 2dp; Diamonds whole + locale separators. */
export function formatBid(amount: number, c: AuctionCurrency): string {
  return c === "SOL"
    ? amount.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : Math.round(amount).toLocaleString("en-US");
}

export function endingSoon(endsAtIso: string): boolean {
  return new Date(endsAtIso).getTime() - Date.now() < 60 * 60 * 1000;
}

export function ended(endsAtIso: string): boolean {
  return new Date(endsAtIso).getTime() <= Date.now();
}
