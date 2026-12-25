// The small chain graphic a token's picture wears at its bottom right corner.
//
// Founder, 2026-12-24: "The other smaller square graphics are to represent
// what chain the token is being traded on. Network tokens by themself are
// layer ones so they wouldn't get a secondary graphic in the bottom right
// corner like other tokens. Stocks and equities are being piped in from
// Robinhood so they would have a Robinhood small graphic. All perps are being
// piped in from hyper liquid so any token traded as perps has a small square
// rounded corner hyper liquid graphic overlapping the bottom right corner".
//
//   a perp             Hyperliquid, whatever it is a perp of (SOL's too)
//   a stock            Robinhood, whichever chain its token is on
//   a network's coin   none
//   everything else    the chain it trades on
//
// components/ui/ChainCorner draws it. Pure.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import type { ThesisAssetClass } from "@/lib/thesis/types";

/** The networks' own coins, and the forms they are wrapped in elsewhere: their
 *  picture IS a chain's logo. The DEX page's list (DexScreener.tsx
 *  CHAIN_LOGO_MAJORS, founder 2026-10-24: "for top-100 majors like Bitcoin
 *  where the token graphic is already the chain's logo, skip the overlay"),
 *  kept the same by chainSign.check.ts. */
export const NETWORK_COINS: ReadonlySet<string> = new Set([
  "BTC", "WBTC", "CBBTC", "TBTC", "BTCB",
  "ETH", "WETH",
  "SOL", "WSOL",
  "BNB", "WBNB",
  "HYPE", "WHYPE",
  "AVAX", "WAVAX", "POL", "MATIC", "WPOL",
  "XRP", "CBXRP", "ZEC", "CBZEC", "DOGE", "CBDOGE",
  "TRX", "TON", "SUI", "APT", "ADA", "DOT", "NEAR", "ATOM", "LTC",
]);

/** The market feed says "bsc" where the app says "bnb". */
const CHAINS: Readonly<Record<string, DexChain>> = {
  solana: "solana",
  robinhood: "robinhood",
  base: "base",
  bnb: "bnb",
  bsc: "bnb",
  ethereum: "ethereum",
  hyperevm: "hyperevm",
};

export interface SignedAsset {
  chain: string | null | undefined;
  /** "$GOAT" and "GOAT" are one ticker. */
  ticker: string;
  /** The token's bare address: how a registry stock is known in a list that
   *  does not say so. */
  address?: string | null;
  /** What it is, where that is known already. */
  assetClass?: ThesisAssetClass | null;
}

/** The chain whose graphic the picture wears; null for none. */
export function chainSign({ chain, ticker, address, assetClass }: SignedAsset): DexChain | null {
  if (assetClass === "PERP") return "hyperevm";
  if (assetClass === "STOCK" || stockTokenFor(chain, address)) return "robinhood";
  if (assetClass !== "NFT" && NETWORK_COINS.has(ticker.trim().replace(/^\$/, "").toUpperCase())) return null;
  return CHAINS[chain ?? ""] ?? null;
}
