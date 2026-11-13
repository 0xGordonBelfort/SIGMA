// View-model types for the Diamond Marketplace (/diamonds) — a market for rare
// collectible diamonds (Gold / Silver / Bronze) won on the Wheel and traded in
// SOL. Mirrors the shape-first approach of the Live page's liveTypes: presentational
// components consume these VMs; a server assembler (later) fills them from real data.
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { DiamondTier } from "./tiers";

/** A single rare-collectible listing in the Market grid. */
export interface DiamondBundleVM {
  id: string;
  /** The collectible's tier (Gold / Silver / Bronze). */
  tier: DiamondTier;
  /** Edition / serial number for collectible flavour (rendered as "#0042"). */
  serial: number;
  /** Fixed ask, in SOL. */
  priceSol: number;
  /** The lister. Verified badge shown next to the @handle (BadgeRow). */
  seller: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
    /** Raw seller wallet address (on-chain listings) — the server-side key for
     *  resolving the seller's Sigma profile. */
    wallet?: string;
    /** The seller's REAL Sigma handle, resolved server-side from the wallet.
     *  Only when set does the UI link to /profile/… — an unresolved seller
     *  (truncated wallet address / demo handle) renders unlinked, since no
     *  such profile route exists. */
    profileUsername?: string;
  };
}

/** Top-of-market summary stats for the hero. */
export interface DiamondMarketStats {
  /** Lowest listing price across the market, in SOL. */
  floorSol: number;
  /** Total SOL traded in the last 24h. null = no volume source (the on-chain
   *  market reads Listing PDAs only — settled sales leave no PDA to sum), so
   *  surfaces render "—" rather than a "$0.00" that reads as a dead market. */
  volume24hSol: number | null;
  /** Live listing count. */
  listings: number;
}

/** The full Market-tab view model handed to DiamondsView. */
export interface DiamondMarketData {
  /** Viewer's current Green Diamond balance (spendable in The Vault). */
  balance: number;
  /** Viewer's current SOL balance — what marketplace purchases are settled in. */
  solBalance: number;
  stats: DiamondMarketStats;
  bundles: DiamondBundleVM[];
  /** True only when these bundles are the REAL on-chain market (live Listing PDAs),
   *  so purchases settle in real wallet SOL. False/absent for the demo/fallback
   *  market, where the play-money balance applies. */
  live?: boolean;
}
