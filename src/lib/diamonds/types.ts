// View-model types for the Diamond Marketplace (/diamonds) — a secondary market
// for the platform's earned reward diamonds (the green PTS glyph). Mirrors the
// shape-first approach of the Live page's liveTypes: presentational components
// consume these VMs; a server assembler (later) fills them from real data.
import type { UserBadge } from "@/components/org/BadgeIcon";

/** A single diamond-bundle listing in the Market grid. */
export interface DiamondBundleVM {
  id: string;
  /** Diamonds in the bundle (e.g. 100, 500, 1000). */
  amount: number;
  /** Total ask, in SOL. Price-per-diamond is derived (priceSol / amount). */
  priceSol: number;
  /** The lister. Verified badge shown next to the @handle (BadgeRow). */
  seller: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  };
}

/** Top-of-market summary stats for the hero. */
export interface DiamondMarketStats {
  /** Lowest price-per-diamond across live listings, in SOL. */
  floorPerDiamond: number;
  /** Total SOL traded in the last 24h. */
  volume24hSol: number;
  /** Live listing count. */
  listings: number;
}

/** The full Market-tab view model handed to DiamondsView. */
export interface DiamondMarketData {
  /** Viewer's current diamond balance (the top-right chip). */
  balance: number;
  stats: DiamondMarketStats;
  bundles: DiamondBundleVM[];
}
