// Auctions — the realtime contract shared by the API (service-role sender)
// and the client hooks (browser subscribers). House pattern: Supabase
// BROADCAST channels only (never postgres_changes), REST polling as the
// fallback. One channel per auction + one board-wide channel so the grid
// updates without N subscriptions.

export const auctionChannel = (auctionId: string) => `auction:${auctionId}`;
export const AUCTIONS_BOARD_CHANNEL = "auctions:board";

/** Broadcast event name for every bid-shaped update. */
export const AUCTION_BID_EVENT = "bid";

/** Payload for AUCTION_BID_EVENT — display units, ready to render. */
export interface AuctionBidEvent {
  auctionId: string;
  /** New top bid in DISPLAY units (SOL / whole diamonds). */
  currentBid: number;
  bids: number;
  /** ISO — may have moved forward (anti-snipe extension). */
  endsAt: string;
  /** Top bidder handle for ladders/toasts. */
  bidder: string;
  /** Bidder's Sigma user id — the viewer's own client filters its self-echo. */
  bidderUserId: string;
  extended: boolean;
}
