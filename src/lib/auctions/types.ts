// Auctions — view-model types for the Diamond Marketplace Auctions tab.
// Solana NFT auctions + platform-only Σ loot boxes, bid in SOL or Diamonds.

import type { DiamondTier } from "@/lib/diamonds/tiers";
import type { UserBadge } from "@/components/org/BadgeIcon";

export type AuctionKind = "NFT" | "LOOT_BOX";
export type AuctionCurrency = "SOL" | "DIAMONDS";
// NOTE (2026-08-29): only LIVE and ENDED are ever observed. settle.ts writes
// ENDED on BOTH the sold and the no-sale path — never SETTLED — and the only
// other mutation route (DELETE /api/auctions/[id]) is hard-gated to DRAFT with
// zero bids. Nothing anywhere writes SETTLED or CANCELED, and there is no way
// to abort a LIVE auction early: bidders' locked diamonds release at the
// natural close via the every-minute cron. Treat SETTLED/CANCELED as reserved
// but unreachable. (This VM union also omits the DB enum's DRAFT on purpose —
// drafts are not board rows.)
export type AuctionStatus = "LIVE" | "ENDED" | "SETTLED" | "CANCELED";

export interface AuctionSellerVM {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
}

/** One odds chip on a loot-box card, e.g. { label: "GOLD 4%", rgb: "251,191,36" }. */
export interface LootOddsVM {
  label: string;
  rgb: string;
}

export interface AuctionVM {
  id: string;
  kind: AuctionKind;
  title: string;
  /** NFT image (DAS) — glyph fallback renders when null. */
  imageUrl: string | null;
  /** Emoji/char fallback centered on the tier gradient when no image. */
  glyph: string;
  /** Media tone — reuses the marketplace tier palette; null = violet mystery tone. */
  tier: DiamondTier | null;
  currency: AuctionCurrency;
  /** Current top bid in DISPLAY units (SOL / whole diamonds). */
  currentBid: number;
  /** What bidding opened at, in the same units. */
  startPrice?: number;
  minIncrement: number;
  bids: number;
  endsAt: string; // ISO
  status: AuctionStatus;
  /** null = no reserve; boolean = reserve state (shown when not met). */
  reserveMet: boolean | null;
  seller: AuctionSellerVM;
  /** Loot boxes only — platform-authored odds table teaser. */
  odds?: LootOddsVM[];
  /** Top bidder handle (winner-elect while LIVE). */
  topBidder: string | null;
  viewerIsSeller: boolean;
  demo?: boolean;
  /** Trust badge ("verified cNFT"). Real rows are ALWAYS false: nothing in
   *  phase 1 proves a seller owns what they listed — assetId was only ever a
   *  seller-supplied string. Only the DEMO fixtures set it, and those render
   *  only behind the viewer's demo switch. Do NOT re-derive this from
   *  assetId; it needs a DAS ownership lookup, which lands with the phase-2
   *  escrow. */
  verified?: boolean;
}

/** One row in the live bid ladder. */
export interface BidRowVM {
  id: string;
  bidder: string;
  avatarUrl?: string | null;
  /** Display units. */
  amount: number;
  at: string; // ISO
  outbid: boolean;
}

/** The single-auction detail view model — the board VM plus settlement +
 *  viewer-relationship fields the detail page needs. */
export interface AuctionDetailVM extends AuctionVM {
  description: string | null;
  startPrice: number;
  reservePrice: number | null;
  /** Settlement (null while LIVE). */
  winner: string | null;
  winningBid: number | null;
  settledAt: string | null;
  claimExpiresAt: string | null;
  claimedAt: string | null;
  viewerIsWinner: boolean;
  /** The opening bid history (latest first) for the "Full bid history" panel. */
  history: BidRowVM[];
}
