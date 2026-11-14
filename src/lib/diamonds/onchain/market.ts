// Server-side: assemble the marketplace VM from REAL on-chain listings, for when
// the DIAMONDS_ONCHAIN flag is on. The grid is driven by the settlement program's
// Listing PDAs — actual price + seller — not by every owned cNFT. For each
// listing we pull the cNFT's tier/serial/media from DAS (batched). Green Diamonds
// (points) and the SOL balance are NOT on-chain here, so the caller keeps the demo
// balances.
import "server-only";

import { unstable_cache } from "next/cache";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAsset, getAssetBatch, dasAssetToDiamond } from "./dasClient";
import { DIAMONDS_COLLECTION, DIAMONDS_DAS_RPC_URL, isDiamondsReadConfigured } from "./config";
import { fetchAllListings, fetchListing, type OnchainListing } from "./listings";
import type { DiamondBundleVM, DiamondMarketData } from "@/lib/diamonds/types";
import type { DasAsset, DiamondNft } from "./types";

const EMPTY: DiamondMarketData = {
  balance: 0,
  solBalance: 0,
  stats: { floorSol: 0, volume24hSol: null, listings: 0 },
  bundles: [],
};

function shortAddr(addr: string): string {
  return addr.length > 8 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

function toBundle(nft: DiamondNft, priceLamports: bigint, seller: string): DiamondBundleVM {
  return {
    id: nft.assetId,
    tier: nft.tier,
    serial: nft.serial,
    priceSol: Number(priceLamports) / LAMPORTS_PER_SOL, // the REAL ask from the listing
    // `wallet` carries the raw address so the detail page can resolve the seller's
    // Sigma profile server-side (the truncated username is display-only, not a route).
    seller: { username: shortAddr(seller), displayName: null, avatarUrl: null, wallet: seller },
  };
}

/** DAS indexes a confirmed Bubblegum delegate a few seconds behind the chain.
 *  A Listing PDA created within this window whose asset DAS still shows with
 *  NO delegate is treated as live (the seller still owns it), so a fresh
 *  listing isn't cached as invisible for the next 30s. A transfer away fails
 *  the owner check regardless; an asset delegated to anything else does too. */
const FRESH_LISTING_GRACE_S = 120;

/** ⚠️ A LISTING PDA IS NOT PROOF THE DIAMOND IS STILL FOR SALE. The PDA is keyed
 *  by asset id and only the seller can close it, but a leaf owner can still move
 *  the cNFT (a Bubblegum transfer clears the delegate) and the PDA stays behind.
 *  Advertising that row offers a buy that fails in Bubblegum. A listing is live
 *  only while the asset is (a) still owned by the listing's seller, (b) still
 *  delegated to THIS Listing PDA — the transfer authority `buy` signs with — and
 *  (c) in the Diamonds collection, so a lookalike cNFT from another tree with a
 *  "Tier" attribute is never shown as a listed diamond. */
function isLiveListing(asset: DasAsset, listing: OnchainListing): boolean {
  if (asset.ownership?.owner !== listing.seller.toBase58()) return false;
  const delegate = asset.ownership?.delegate || null;
  if (delegate !== listing.listingPda.toBase58()) {
    const ageS = Date.now() / 1000 - listing.createdAt;
    const fresh = listing.createdAt > 0 && ageS < FRESH_LISTING_GRACE_S;
    if (!(fresh && delegate === null)) return false;
  }
  return (asset.grouping ?? []).some(
    (g) => g.group_key === "collection" && g.group_value === DIAMONDS_COLLECTION
  );
}

async function buildOnchainMarket(): Promise<DiamondMarketData | null> {
  if (!isDiamondsReadConfigured() || !DIAMONDS_DAS_RPC_URL) return null;
  try {
    const conn = new Connection(DIAMONDS_DAS_RPC_URL, "confirmed");
    const listings = await fetchAllListings(conn);
    if (listings.length === 0) return EMPTY; // a real, empty marketplace (not an error → not demo)

    const assets = await getAssetBatch(listings.map((l) => l.assetId.toBase58()));
    const byId = new Map<string, DasAsset>();
    for (const a of assets) if (a) byId.set(a.id, a);

    const bundles = listings
      .map((l) => {
        const asset = byId.get(l.assetId.toBase58());
        const nft = asset && isLiveListing(asset, l) ? dasAssetToDiamond(asset) : null;
        return nft ? toBundle(nft, l.priceLamports, l.seller.toBase58()) : null;
      })
      .filter((b): b is DiamondBundleVM => b !== null);

    return {
      balance: 0,
      solBalance: 0,
      stats: {
        floorSol: bundles.length ? Math.min(...bundles.map((b) => b.priceSol)) : 0,
        // No source yet: sales close their Listing PDA, so nothing here can sum a
        // 24h volume. null renders "—" (types.ts) — never a fabricated $0.00.
        volume24hSol: null,
        listings: bundles.length,
      },
      bundles,
    };
  } catch {
    return null; // RPC/DAS error → caller falls back to demo so the grid never breaks
  }
}

/** Fetch the marketplace VM from on-chain listings. Returns null on
 *  not-configured / error so the caller falls back to demo (an EMPTY result, by
 *  contrast, is a real "no listings yet"). Cached (30s) so the layout + page +
 *  navigations don't each re-scan the chain. */
export const MARKET_CACHE_TAG = "diamonds:onchain:market";
export const fetchOnchainMarket = unstable_cache(buildOnchainMarket, ["diamonds:onchain:market"], {
  revalidate: 30,
  // Busted by POST /api/diamonds/market/revalidate after a list / cancel / buy.
  tags: [MARKET_CACHE_TAG],
});

/** Resolve ONE listing by asset id (the detail page). null when the asset isn't
 *  currently listed (no Listing PDA) — an unlisted diamond isn't buyable. */
export async function fetchOnchainListing(id: string): Promise<DiamondBundleVM | null> {
  if (!isDiamondsReadConfigured() || !DIAMONDS_DAS_RPC_URL) return null;
  try {
    const conn = new Connection(DIAMONDS_DAS_RPC_URL, "confirmed");
    const listing = await fetchListing(conn, new PublicKey(id));
    if (!listing) return null;
    const asset = await getAsset(id);
    if (!isLiveListing(asset, listing)) return null; // stale PDA — see isLiveListing
    const nft = dasAssetToDiamond(asset);
    return nft ? toBundle(nft, listing.priceLamports, listing.seller.toBase58()) : null;
  } catch {
    return null;
  }
}
