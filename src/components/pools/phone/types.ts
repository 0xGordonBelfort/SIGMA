// What Swap and the pools are drawn from. A pool is one coin launched on Sigma and
// its network's own: SOL on Solana, ETH on Robinhood (founder, 2026-12-26: "We are
// supposed to offer liquidity options for any project that launches with us on
// solana or robinhood"). A figure that is not known is null and drawn as a dash.

import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { PoolSides } from "./poolMath";

export type PoolHome = "robinhood" | "solana";

/** What differs by network: its own coin, and how finely both are counted. */
export const HOMES = {
  robinhood: { native: "ETH", art: "ethereum", decimals: 18, coinDecimals: 18, keep: 0.001 },
  solana: { native: "SOL", art: "solana", decimals: 9, coinDecimals: 6, keep: 0.01 },
} as const;

export interface PoolCoin {
  /** Its address. */
  key: string;
  home: PoolHome;
  /** One of the Demo switch's coins: nothing about it is ever sent. */
  sample: boolean;
  /** It has a pool with us. */
  pooled: boolean;
  ticker: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  capUsd: number | null;
  /** What buying or selling it costs, in hundredths of a percent. */
  feeBps: number;
  /** What the reader holds of it, in its smallest units and in dollars. */
  held: bigint | null;
  heldUsd: number | null;
  launch: FakeSigmaLaunch;
}

export interface Pool {
  coin: PoolCoin;
  /** What its star is kept under. */
  id: string;
  /** Where its shares are kept (chainPools.ts). None for a sample. */
  address: string | null;
  sides: PoolSides;
  /** What one SOL, or one ETH, costs. */
  nativeUsd: number | null;
  usd: number | null;
  volumeUsd: number;
  feesUsd: number;
  aprPct: number | null;
  /** The reader's part of it, in shares and in dollars. */
  mine: bigint | null;
  mineUsd: number | null;
  bornAt: number;
}

/** The coin an address names: by its own, or a sample by its ticker. */
export const isNamed = (coin: PoolCoin, name: string) => coin.key === name || (coin.sample && coin.ticker === name);

/** A coin changes hands with others of its own network, and a sample with samples. */
export const placeOf = (coin: PoolCoin) => `${coin.sample ? "sample" : "real"}:${coin.home}`;
