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
  /** Ticker-style short code (e.g. "PUMPS"). Shown on the collection's own
   *  page beside the name; not unique across creators.
   *
   *  OPTIONAL on the VM even though Collection.symbol is NOT NULL: the demo
   *  cohorts are legitimate producers of this view model and carry no symbol,
   *  and requiring it here would mean editing eight fixture files to satisfy a
   *  display field. Real rows always populate it. */
  symbol?: string;
  description?: string | null;
  /** Banner art; glyph fallback on the tier tone when null. */
  bannerUrl: string | null;
  avatarUrl: string | null;
  glyph: string;
  /** Media tone — "gold" | "blue" | "green" | null (violet mystery tone). */
  tier: "gold" | "blue" | "green" | null;
  currency: CollectionCurrency;
  /** Display units (SOL, whole diamonds) — NATIVE, not dollars.
   *  Consumers multiply by the live rate and fail closed. Legacy contract,
   *  kept because five card surfaces already depend on it. */
  mintPrice: number;
  /** THE price in whole USD, when the collection carries one
   *  (Collection.mintPriceMicroUsd). Chain-agnostic and needs no oracle —
   *  it IS dollars.
   *
   *  Prefer this over `mintPrice` wherever it is non-null. A USD-priced
   *  collection stores 0 in the legacy lamports column, so a consumer that
   *  only reads `mintPrice` renders "$0.00" for a drop that costs $25. */
  mintPriceUsd?: number | null;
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
  /** The chain leg (2026-11-09): the mpl-core collection address once the
   *  creator signed it and /confirm verified it, and the royalty the program
   *  was initialised with. Absent on demo rows. */
  onChain?: boolean;
  collectionMint?: string | null;
  chain?: "SOLANA" | "ETHEREUM" | "ROBINHOOD" | null;
  /** EVM (Robinhood / Ethereum): the SigmaBasicNFT contract, once
   *  /api/collections/[id]/evm/confirm verified the creator's deploy. Null
   *  before that (and on Solana rows, whose address is collectionMint). */
  contractAddress?: string | null;
  royaltyBps?: number;
  /** Buyers may mint (the creator named Sigma's mint authority as a
   *  delegate on the collection and the server verified it). */
  publicMint?: boolean;
  /** Sample rows: celebrate locally, never write, never link. */
  demo?: boolean;
}
