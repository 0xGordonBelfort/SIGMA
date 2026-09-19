// Auctions — display formatting (mirrors bagwork/diamonds conventions).

import type { AuctionCurrency } from "./types";

export function auctionCurrencyGlyph(c: AuctionCurrency): string {
  return c === "SOL" ? "◎" : "◆";
}

/** SOL 2dp; Diamonds whole + locale separators. */
/** USD-first bid label (founder 2026-08-23): SOL auctions state the bid
 *  in DOLLARS at the LIVE rate ("—" withheld while it's down — never ◎,
 *  never a guessed conversion); DIAMONDS auctions keep the diamond count
 *  (points, not money). Includes its own glyph — do NOT prepend one. */
export function formatBidUsd(
  amount: number,
  c: AuctionCurrency,
  solUsd: number | null
): string {
  if (c === "SOL") {
    if (solUsd == null) return "—";
    const usd = amount * solUsd;
    return (
      "$" +
      usd.toLocaleString("en-US", {
        maximumFractionDigits: usd >= 1000 ? 0 : 2,
      })
    );
  }
  return "◆ " + Math.round(amount).toLocaleString("en-US");
}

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
