// What the marketplace's three tabs are drawn from, and what their slides do: one shape
// for the samples (samplesDesk.ts) and for what is really there (useRealDesk.ts).

import type { TradeGate } from "@/components/token/phone/usePhoneTrade";
import type { CollectionVM } from "@/lib/collections/types";
import type { DiamondBundleVM } from "@/lib/diamonds/types";
import type { VaultCostTier } from "@/lib/diamonds/vault";
import type { Auction, Collection, Diamond, Find, Outcome, Person } from "./types";

export type MarketTab = "diamonds" | "collections" | "vault";

/** The tab an address asks for, by the desktop's names for them too. The phone has no Bag
 *  Work (founder, 2026-12-27): an address that asks for it opens on Diamonds. */
export const tabOf = (asked: string | null): MarketTab =>
  asked === "vault" ? "vault" : asked === "collections" || asked === "market" || asked === "auctions" ? "collections" : "diamonds";

/** A list, and how reading it goes. */
export interface Listed<T> {
  rows: readonly T[];
  /** The first answer has not come yet. */
  waiting: boolean;
  failed: boolean;
  again: () => void;
}

/** What there is to pay with, and what has to be done before it can be. */
export interface Money {
  /** Null until it is known. */
  cashUsd: number | null;
  gate: TradeGate | null;
  /** Opens Deposit. Null on a network it has no way into. */
  deposit: (() => void) | null;
}

/** A purchase that went through. */
export interface Bought {
  /** How many are theirs now. */
  count: number;
  /** Its number, where it is one and that is known. */
  n: number | null;
  /** A sample: nothing was bought. */
  sample: boolean;
}

/** How a scan ended: what it found, or why there was none. */
export type ScanEnd = { found: Outcome } | { title: string; text: string };

export interface MarketDesk {
  forSale: Listed<Diamond>;
  mine: Listed<Diamond>;
  collections: Listed<Collection>;
  auctions: Listed<Auction>;
  finds: Listed<Find>;
  /** What pays for the thing whose page is open. */
  money: (one: Diamond | Collection | Auction) => Money;
  /** It can be put up for sale. */
  sells: (one: Diamond) => boolean;
  /** What is done to a sample is done, in memory: the preview and a practice run. Anywhere
   *  else its slide says that it is one, and nothing moves. */
  pretends: boolean;
  /** Green Diamonds: what a scan costs this reader, and what they have (null: not known). */
  scanCost: number;
  greens: number | null;
  /** Null: nothing was bought, and it has said why. */
  buy: (one: Diamond) => Promise<Bought | null>;
  /** `count` of them at once, or one by one where their network takes them so: `next`
   *  then hears which one is up, and says whether to go on. */
  mint: (one: Collection, count: number, next: (n: number) => boolean) => Promise<Bought | null>;
  /** Each says what became of it. False leaves the drawer open. */
  sell: (one: Diamond, usd: number) => Promise<boolean>;
  takeDown: (one: Diamond) => Promise<boolean>;
  bid: (one: Auction, amount: number) => Promise<boolean>;
  claim: (one: Auction) => Promise<boolean>;
  /** Always ends. */
  scan: () => Promise<ScanEnd>;
}

/** What the server knows already when the page is sent (lib/diamonds/server/phoneMarket.ts). */
export interface MarketStart {
  forSale: readonly { bundle: DiamondBundleVM; seller: Person }[];
  /** The market is on its network, and could not be read. */
  failed: boolean;
  greens: number | null;
  scanCost: number;
  scanTier: VaultCostTier;
  /** The reader's own @. */
  me: string | null;
}

/** A collection the list here has: on its network, and not over with nothing minted. */
export const isListed = (vm: CollectionVM): boolean => !vm.demo && !!vm.chain && vm.onChain === true && (vm.status !== "SOLD_OUT" || vm.minted > 0);
