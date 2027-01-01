// What the phone's marketplace shows. Prices are dollars.
//
// A real thing carries `real`, which is what its own engine needs of it. A sample has
// none.

import type { UserBadge } from "@/components/org/BadgeIcon";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { CollectionVM } from "@/lib/collections/types";
import type { DiamondTier } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export interface Person {
  username: string;
  avatarUrl: string | null;
  badges?: UserBadge[];
  /** Nobody here has this wallet: `username` is its short address. */
  wallet?: true;
}

/** A diamond for sale, or one of the reader's own. */
export interface Diamond {
  id: string;
  tier: DiamondTier;
  serial: number;
  /** It is up for sale. */
  listed: boolean;
  /** What it is for sale at; null while it is not, and until the rate is known. */
  usd: number | null;
  /** Who sells it; null for the reader's own. */
  seller: Person | null;
  /** The listing as its network has it; null for the reader's own. */
  real?: { bundle: DiamondBundleVM | null };
}

/** The palette a picture is drawn in where there is none. */
export interface Face {
  ground: string;
  wash: [string, string];
  disc: string;
  skin: string;
  hat: string;
  torso: string;
  tie: string;
  kind: "cap" | "crown" | "hood" | "card" | "waves";
  eyes: "dots" | "shades" | "beam";
}

export type Category = "PFPs" | "404" | "TCG" | "Art" | "Gaming";

/** One piece of a collection. */
export interface Piece {
  id: string;
  /** Its number; null for one that has none. */
  n: number | null;
  imageUrl: string | null;
}

export interface Collection {
  slug: string;
  name: string;
  /** Its short code, as a ticker. */
  symbol?: string;
  verified: boolean;
  by: Person;
  chain: Extract<DexChain, "robinhood" | "solana" | "ethereum">;
  category: Category;
  face: Face;
  imageUrl: string | null;
  about: string;
  /** Null until the rate is known. */
  mintUsd: number | null;
  minted: number;
  supply: number;
  /** Percent of a resale that goes to the creator. */
  royaltyPct: number;
  /** When the mint closes, 0 once it has; `opens` for one that has not started. */
  closes: number | null;
  opens: number | null;
  /** The reader's own pieces. */
  mine: readonly Piece[];
  real?: {
    id: string;
    /** Its contract, on Robinhood and Ethereum. */
    contract: string | null;
    /** This reader can mint it. */
    mintable: boolean;
    /** The network it is on or will be on; null for one that was never given any. */
    network: Collection["chain"] | null;
    /** It has been put there: before that there is nothing to mint. */
    there: boolean;
    /** The row itself, where the reader made it: what its tools need (collections/phone/Manage). */
    owned: CollectionVM | null;
  };
}

export interface Bid {
  id: string;
  by: Person;
  amount: number;
  at: number;
}

export interface Auction {
  id: string;
  name: string;
  /** Null where the list does not say: one the reader has won. */
  by: Person | null;
  chain: Collection["chain"] | null;
  /** What is sold: a diamond, a loot box, or a piece. */
  tier: DiamondTier | null;
  box: boolean;
  face: Face;
  imageUrl?: string | null;
  /** Bids in dollars, or in Green Diamonds. */
  inDiamonds: boolean;
  opened: number;
  /** The least the next bid may be over the highest. */
  step: number;
  /** The highest bid; null while there is none. */
  top: number | null;
  /** It is the reader's. */
  yours: boolean;
  /** The newest first. A real one's are read on its page. */
  bids: readonly Bid[];
  count: number;
  /** 0 for one that is over. */
  ends: number;
  real?: {
    /** The reader is selling it. */
    own: boolean;
    /** The reader has won it, and has until then to say so (null: no end to that). */
    claim: { until: number | null } | null;
  };
}

export type Outcome = DiamondTier | "nothing";

export interface Find {
  id: string;
  by: Person;
  tier: DiamondTier;
  at: number;
}
