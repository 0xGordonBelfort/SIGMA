// Server-side data assembler for the Diamond Exchange (/diamonds) — mirrors the
// streams getLivePageData pattern (thin server shell awaits this, hands the VM to
// the client view).
//
// There is no real listings source yet: the P2P listings model + supply control
// (reward caps / milestones) + SOL settlement are deliberate follow-ups. So in
// DEMO_MODE this returns the design-surface sample market; in prod it returns an
// empty market (no fabricated listings) until that layer lands. The viewer's
// real diamond balance wiring is a follow-up too.
import "server-only";

import { prisma } from "@/lib/prisma";
import { DEMO_MODE } from "@/lib/demoMode";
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

export async function getDiamondMarketData(): Promise<DiamondMarketData> {
  const fallback = DEMO_MODE ? demoDiamondMarket() : EMPTY;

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
export async function getDiamondListing(id: string): Promise<DiamondBundleVM | null> {
  if (isDiamondsOnchain()) {
    const onchain = await fetchOnchainListing(id);
    if (onchain) return withSellerProfile(onchain);
  }
  const fallback = DEMO_MODE ? demoDiamondMarket() : EMPTY;
  return fallback.bundles.find((b) => b.id === id) ?? null;
}
