"use client";

// The marketplace as it really is, and with the Demo switch on the samples standing among
// it, each acted on by its own desk.

import type { Listed, MarketDesk, MarketStart, MarketTab } from "./desk";
import { useRealAuctions } from "./realAuctions";
import { useRealCollections } from "./realCollections";
import { useRealDiamonds } from "./realDiamonds";
import { useRealVault } from "./realVault";
import { useCash } from "./useCash";

/** `open`: the id of the thing whose page is open. */
export function useRealDesk(start: MarketStart, tab: MarketTab, open: string | null): MarketDesk {
  const { won, ...diamonds } = useRealDiamonds(start);
  const { greens, setGreens, ...vault } = useRealVault(start, tab === "vault", won);
  const { collections, mint } = useRealCollections(tab === "collections");
  const auctions = useRealAuctions(tab === "collections", start.me, greens, setGreens);
  // Diamonds are sold on Solana. A collection is minted on its own network.
  const cash = useCash(collections.rows.find((one) => one.slug === open)?.chain ?? "solana");
  return { ...diamonds, ...vault, ...auctions, greens, collections, mint, pretends: false, money: () => cash };
}

const joined = <T>(samples: Listed<T>, real: Listed<T>): Listed<T> => ({ ...real, rows: [...samples.rows, ...real.rows] });

export function withSamples(samples: MarketDesk, real: MarketDesk): MarketDesk {
  const of = (one: { real?: unknown }) => (one.real ? real : samples);
  return {
    // The reader's own Green Diamonds, and the Vault itself.
    ...real,
    forSale: joined(samples.forSale, real.forSale),
    mine: joined(samples.mine, real.mine),
    collections: joined(samples.collections, real.collections),
    auctions: joined(samples.auctions, real.auctions),
    finds: { ...real.finds, rows: [...samples.finds.rows, ...real.finds.rows].sort((a, b) => b.at - a.at) },
    money: (one) => of(one).money(one),
    sells: (one) => of(one).sells(one),
    buy: (one) => of(one).buy(one),
    sell: (one, usd) => of(one).sell(one, usd),
    takeDown: (one) => of(one).takeDown(one),
    mint: (one, count, next) => of(one).mint(one, count, next),
    bid: (one, amount) => of(one).bid(one, amount),
    claim: (one) => of(one).claim(one),
  };
}
