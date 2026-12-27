// What the phone's marketplace shows. Prices are dollars.

import type { UserBadge } from "@/components/org/BadgeIcon";
import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { DiamondTier } from "@/lib/diamonds/tiers";

export interface Person {
  username: string;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

/** A diamond for sale, or one of the reader's own. */
export interface Diamond {
  id: string;
  tier: DiamondTier;
  serial: number;
  /** What it is for sale at; null while it is not. */
  usd: number | null;
  /** Who sells it; null for the reader's own. */
  seller: Person | null;
}

/** The palette a sample's picture is drawn in. */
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

export interface Collection {
  slug: string;
  name: string;
  verified: boolean;
  by: Person;
  chain: Extract<DexChain, "robinhood" | "solana" | "ethereum">;
  category: Category;
  face: Face;
  imageUrl: string | null;
  about: string;
  mintUsd: number;
  minted: number;
  supply: number;
  /** Percent of a resale that goes to the creator. */
  royaltyPct: number;
  /** When the mint closes; `opens` for one that has not started. */
  closes: number | null;
  opens: number | null;
  /** The reader's own pieces. */
  mine: number[];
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
  by: Person;
  chain: Collection["chain"];
  /** What is sold: a diamond, a loot box, or a piece. */
  tier: DiamondTier | null;
  box: boolean;
  face: Face;
  /** Bids in dollars, or in Green Diamonds. */
  inDiamonds: boolean;
  opened: number;
  /** The least the next bid may be over the highest. */
  step: number;
  bids: Bid[];
  count: number;
  ends: number;
}

export type Outcome = DiamondTier | "nothing";

export interface Find {
  id: string;
  by: Person;
  tier: DiamondTier;
  at: number;
}
