// Where each asset class's orders would go. `adapter` is the execution seam:
// null means NOT WIRED, and the engine then records a dry run and sends
// nothing. No adapter exists in this pass — every class is dry-run only.
import type { AssetClass, Rule } from "./types";

export interface VenueAdapter {
  /** Places one limit order on the venue's TESTNET and resolves with its id. */
  placeLimit(rule: Rule): Promise<{ orderId: string }>;
  /** Kill switch, venue side: cancel everything this user has resting. */
  cancelAll(): Promise<void>;
}

export interface Venue {
  label: string;
  venue: string;
  network: string;
  /** What "a limit order" means on this venue. */
  orderShape: string;
  adapter: VenueAdapter | null;
  blockedOn: string;
}

export const VENUES: Record<AssetClass, Venue> = {
  perps: {
    label: "Perps",
    venue: "Hyperliquid",
    network: "testnet",
    orderShape: "Resting limit order, agent-signed, carrying Sigma's builder code.",
    adapter: null,
    blockedOn: "Builder wallet and a funded test wallet (the trading pass).",
  },
  memes: {
    label: "Memes",
    venue: "Sigma launchpad + DEX",
    network: "Solana devnet",
    orderShape: "No on-chain order book: a watched price that sends a swap when crossed.",
    adapter: null,
    blockedOn: "A keeper to watch prices and a delegated signer; not designed yet.",
  },
  stocks: {
    label: "Stocks",
    venue: "Robinhood Chain",
    network: "testnet",
    orderShape: "Watched price that sends a swap on the stock-token pool when crossed.",
    adapter: null,
    blockedOn: "Same keeper as memes, on the EVM side.",
  },
  nfts: {
    label: "NFTs",
    venue: "Sigma marketplace",
    network: "Solana devnet",
    orderShape: "A buy is a collection bid at the limit; a sell is a listing at the limit.",
    adapter: null,
    blockedOn: "Collection bids do not exist in the marketplace program yet.",
  },
};
