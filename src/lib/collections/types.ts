// Collections — view models. The board card VM mirrors the Auctions VM
// grammar (tier tones, demo flag, seller→creator) plus the launchpad state:
// supply/minted progress and a status-driven LED clock.

import type { UserBadge } from "@/components/org/BadgeIcon";

export type CollectionStatus = "UPCOMING" | "LIVE" | "SOLD_OUT";
export type CollectionCurrency = "SOL" | "DIAMONDS";

export interface CollectionVM {
  id: string;
  slug: string;
  name: string;
  description?: string | null;
  /** Banner art; glyph fallback on the tier tone when null. */
  bannerUrl: string | null;
  avatarUrl: string | null;
  glyph: string;
  /** Media tone — "gold" | "blue" | "green" | null (violet mystery tone). */
  tier: "gold" | "blue" | "green" | null;
  currency: CollectionCurrency;
  /** Display units (SOL, whole diamonds). */
  mintPrice: number;
  supply: number;
  minted: number;
  status: CollectionStatus;
  /** LIVE: mint-window end. UPCOMING: launch time. SOLD_OUT: null. */
  clockIso: string | null;
  hearts: number;
  diamonds: number;
  /** Platform-granted curation check (gold ✔ on the creator row). */
  verified: boolean;
  creator: {
    username: string;
    displayName?: string | null;
    avatarUrl: string | null;
    badges: UserBadge[];
  };
  viewerIsCreator: boolean;
  /** Sample rows: celebrate locally, never write, never link. */
  demo?: boolean;
}
