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
import { DIAMONDS_DAS_RPC_URL, isDiamondsReadConfigured } from "./config";
import { fetchAllListings, fetchListing } from "./listings";
import type { DiamondBundleVM, DiamondMarketData } from "@/lib/diamonds/types";
import type { DasAsset, DiamondNft } from "./types";

const EMPTY: DiamondMarketData = {
  balance: 0,
  solBalance: 0,
  stats: { floorSol: 0, volume24hSol: 0, listings: 0 },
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
        const nft = asset ? dasAssetToDiamond(asset) : null;
        return nft ? toBundle(nft, l.priceLamports, l.seller.toBase58()) : null;
      })
      .filter((b): b is DiamondBundleVM => b !== null);

    return {
      balance: 0,
      solBalance: 0,
      stats: {
        floorSol: bundles.length ? Math.min(...bundles.map((b) => b.priceSol)) : 0,
        volume24hSol: 0,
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
export const fetchOnchainMarket = unstable_cache(buildOnchainMarket, ["diamonds:onchain:market"], {
  revalidate: 30,
});

/** Resolve ONE listing by asset id (the detail page). null when the asset isn't
 *  currently listed (no Listing PDA) — an unlisted diamond isn't buyable. */
export async function fetchOnchainListing(id: string): Promise<DiamondBundleVM | null> {
  if (!isDiamondsReadConfigured() || !DIAMONDS_DAS_RPC_URL) return null;
  try {
    const conn = new Connection(DIAMONDS_DAS_RPC_URL, "confirmed");
    const listing = await fetchListing(conn, new PublicKey(id));
    if (!listing) return null;
    const nft = dasAssetToDiamond(await getAsset(id));
    return nft ? toBundle(nft, listing.priceLamports, listing.seller.toBase58()) : null;
  } catch {
    return null;
  }
}
