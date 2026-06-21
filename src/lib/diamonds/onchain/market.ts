// Server-side: assemble the marketplace VM from on-chain data (DAS), for when the
// DIAMONDS_ONCHAIN flag is on. Maps the collection's compressed NFTs into DiamondBundleVMs.
//
// NOTE (stopgap): on-chain NFTs carry no PRICE or SELLER — those come from a LISTING, which
// is the settlement program (Phase 3, not built). Until then we derive a tier-floor
// placeholder price and surface the on-chain owner as the seller. Green Diamonds (points)
// and the SOL balance are NOT on-chain here, so the caller keeps the demo balances.
import "server-only";

import { unstable_cache } from "next/cache";
import { getAsset, getCollectionAssets, collectDiamonds, dasAssetToDiamond } from "./dasClient";
import { isDiamondsReadConfigured } from "./config";
import type { DiamondTier } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM, DiamondMarketData } from "@/lib/diamonds/types";
import type { DiamondNft } from "./types";

// Placeholder per-tier floor (SOL) until the listings/settlement layer provides real asks.
const TIER_PLACEHOLDER_FLOOR: Record<DiamondTier, number> = { gold: 40, blue: 9, green: 1.5 };

function shortAddr(addr: string): string {
  return addr.length > 8 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

function nftToBundle(nft: DiamondNft): DiamondBundleVM {
  return {
    id: nft.assetId,
    tier: nft.tier,
    serial: nft.serial,
    priceSol: TIER_PLACEHOLDER_FLOOR[nft.tier], // placeholder — real price comes from a listing
    seller: { username: shortAddr(nft.owner), displayName: null, avatarUrl: null },
  };
}

async function buildOnchainMarket(): Promise<DiamondMarketData | null> {
  if (!isDiamondsReadConfigured()) return null;
  try {
    const nfts = await collectDiamonds((p) => getCollectionAssets(p, 1000));
    if (nfts.length === 0) return null; // nothing indexed yet → fall back to demo
    const bundles = nfts.map(nftToBundle);
    return {
      balance: 0, // Green Diamonds are an off-chain points ledger (overridden by the caller)
      solBalance: 0, // SOL balance comes from the viewer's wallet (overridden by the caller)
      stats: {
        floorSol: Math.min(...bundles.map((b) => b.priceSol)),
        volume24hSol: 0,
        listings: bundles.length,
      },
      bundles,
    };
  } catch {
    return null; // any DAS error → fall back to demo
  }
}

/** Fetch the marketplace VM from on-chain (DAS). Returns null on not-configured / empty /
 *  error so the caller falls back to demo data — the grid never breaks. The O(supply)
 *  collection walk is cached (30s TTL) so the layout + page + repeated navigations don't
 *  each re-scan the chain. */
export const fetchOnchainMarket = unstable_cache(buildOnchainMarket, ["diamonds:onchain:market"], {
  revalidate: 30,
});

/** Resolve ONE listing by asset id (the detail page) — directly via getAsset, so a
 *  transient grid/detail divergence can't 404 a card the grid just rendered. */
export async function fetchOnchainListing(id: string): Promise<DiamondBundleVM | null> {
  if (!isDiamondsReadConfigured()) return null;
  try {
    const nft = dasAssetToDiamond(await getAsset(id));
    return nft ? nftToBundle(nft) : null;
  } catch {
    return null;
  }
}
