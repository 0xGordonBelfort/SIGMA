// Server-side data assembler for the Diamond Exchange (/diamonds) — mirrors the
// streams getLivePageData pattern (thin server shell awaits this, hands the VM to
// the client view).
//
// There is no real listings source yet: the P2P listings model + supply control
// (reward caps / milestones) + SOL settlement are deliberate follow-ups. So for
// a viewer whose demo switch is on (`demo`, read by the page and passed in) this
// returns the design-surface sample market; otherwise it returns an empty market
// (no fabricated listings) until that layer lands. The viewer's real diamond
// balance wiring is a follow-up too.
import "server-only";

import { prisma } from "@/lib/prisma";
import { demoDiamondMarket } from "./demo";
import { isDiamondsOnchain } from "./onchain/config";
import { fetchOnchainMarket, fetchOnchainListing } from "./onchain/market";
import type { DiamondBundleVM, DiamondMarketData } from "./types";

const EMPTY: DiamondMarketData = {
  balance: 0,
  solBalance: 0,
  stats: { floorSol: 0, volume24hSol: 0, listings: 0 },
  bundles: [],
};

export async function getDiamondMarketData(demo: boolean): Promise<DiamondMarketData> {
  const fallback = demo ? demoDiamondMarket(demo) : EMPTY;

  // Behind the DIAMONDS_ONCHAIN flag: source the grid from on-chain (DAS). The viewer's
  // Green Diamond balance isn't on-chain here, so keep it from the fallback (the real SOL
  // balance is read client-side from the connected wallet — see DiamondAccountProvider).
  // `live: true` marks this as the real market so purchases settle in real SOL. Any
  // not-configured / empty / error case returns null → we use the fallback (demo) market.
  if (isDiamondsOnchain()) {
    const onchain = await fetchOnchainMarket();
    if (onchain) {
      return { ...onchain, balance: fallback.balance, solBalance: fallback.solBalance, live: true };
    }
  }

  return { ...fallback, live: false };
}

/** Attach the seller's REAL Sigma profile (marketplace vision: seller → Sigma
 *  profile) when the listing's seller wallet maps to an account. Only a resolved
 *  seller gets `profileUsername` — the detail page links /profile/<handle> for
 *  those and renders the row unlinked otherwise (a truncated wallet address or a
 *  demo handle is not a real profile route). Never throws: on any DB error the
 *  listing ships unresolved. */
async function withSellerProfile(listing: DiamondBundleVM): Promise<DiamondBundleVM> {
  const wallet = listing.seller.wallet;
  if (!wallet) return listing;
  try {
    const user = await prisma.user.findFirst({
      where: { OR: [{ embeddedWalletAddress: wallet }, { walletAddress: wallet }] },
      select: { username: true, displayName: true, avatarUrl: true },
    });
    if (!user) return listing;
    return {
      ...listing,
      seller: {
        ...listing.seller,
        username: user.username,
        displayName: listing.seller.displayName ?? user.displayName,
        avatarUrl: listing.seller.avatarUrl ?? user.avatarUrl,
        profileUsername: user.username,
      },
    };
  } catch {
    return listing;
  }
}

/** Resolve a single listing for the detail page (/diamonds/[id]). Behind the flag, resolves
 *  the asset directly on-chain (so it can't 404 just because the grid + detail disagree);
 *  otherwise (and on an on-chain miss) finds it in the demo set. */
export async function getDiamondListing(id: string, demo: boolean): Promise<DiamondBundleVM | null> {
  if (isDiamondsOnchain()) {
    const onchain = await fetchOnchainListing(id);
    if (onchain) return withSellerProfile(onchain);
  }
  const fallback = demo ? demoDiamondMarket(demo) : EMPTY;
  return fallback.bundles.find((b) => b.id === id) ?? null;
}

/** The listing plus the market context around it, for the detail page. */
export interface DiamondListingDetail {
  listing: DiamondBundleVM;
  /** Other open listings from the SAME seller (max 6, cheapest first). */
  moreFromSeller: DiamondBundleVM[];
  /** Where this listing sits in its own tier. Null when the market has nothing
   *  else in that tier to compare against — the panel hides rather than
   *  publishing a "floor" that is just this listing's own ask. */
  tierStats: { floorSol: number; listings: number } | null;
}

/**
 * The detail page's view model. Everything beyond the listing itself is DERIVED
 * from the same assembled market the grid renders — nothing here is invented,
 * so the "tier floor" the detail page prints is a price you can actually find
 * on the grid, and "more from @seller" only ever links to listings that exist.
 *
 * Follows the market: demo rows behind the viewer's demo switch, on-chain rows
 * behind the flag, and an empty market otherwise ⇒ no context sections at all.
 */
export async function getDiamondListingDetail(
  id: string,
  demo: boolean
): Promise<DiamondListingDetail | null> {
  const listing = await getDiamondListing(id, demo);
  if (!listing) return null;

  const market = await getDiamondMarketData(demo).catch(() => null);
  const bundles = market?.bundles ?? [];

  const moreFromSeller = bundles
    .filter((b) => b.id !== listing.id && b.seller.username === listing.seller.username)
    .sort((a, b) => a.priceSol - b.priceSol)
    .slice(0, 6);

  const sameTier = bundles.filter((b) => b.tier === listing.tier);
  const tierStats =
    sameTier.length > 1
      ? {
          floorSol: Math.min(...sameTier.map((b) => b.priceSol)),
          listings: sameTier.length,
        }
      : null;

  return { listing, moreFromSeller, tierStats };
}
