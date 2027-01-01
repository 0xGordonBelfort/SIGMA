// A listed stock as the record of a launch that the token page opens with, and that its
// Buy and Sell read. Its page finds what is missing here by itself.

import { toLaunch } from "@/components/feed/creators/boardLaunch";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { PoolHome } from "./types";

export interface StockRow {
  address: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  capUsd?: number | null;
  change24hPct?: number | null;
}

/** What its star is kept under, on its own page. */
export const stockKey = (home: PoolHome, address: string) => `${home}:${address}`;

export const stockLaunch = (home: PoolHome, { address, symbol, name, imageUrl, priceUsd, capUsd = null, change24hPct = null }: StockRow): FakeSigmaLaunch =>
  toLaunch({
    key: stockKey(home, address),
    chain: home,
    chainLabel: home === "solana" ? "Solana" : "Robinhood",
    tokenAddress: address,
    symbol,
    name,
    imageUrl,
    dexUrl: null,
    priceUsd,
    marketCapUsd: capUsd,
    volume24hUsd: null,
    liquidityUsd: null,
    change24hPct,
    pairCreatedAt: null,
    sample: false,
  });
