import "server-only";

import type { MarketStart } from "@/components/diamonds/phone/desk";
import type { Person } from "@/components/diamonds/phone/types";
import { identitiesForWallets, shortWallet } from "@/lib/marketplace/identity";
import { isDiamondsOnchain } from "../onchain/config";
import type { DiamondMarketData } from "../types";
import type { VaultCharge } from "./vaultCost";

/** What the phone's marketplace opens with: the market the desktop's page reads, each
 *  seller by their @, and the reader's Green Diamonds and scan price. */
export async function phoneMarket(data: DiamondMarketData, user: { username: string; greenDiamonds: bigint | number } | null, charge: VaultCharge): Promise<MarketStart> {
  // The sample market is the desktop's. The phone has samples of its own.
  const bundles = data.live ? data.bundles : [];
  const known = await identitiesForWallets(bundles.map((one) => one.seller.wallet));
  const sellerOf = (wallet: string | undefined): Person => {
    const who = wallet ? known.get(wallet) : undefined;
    return who?.handle ? { username: who.handle, avatarUrl: who.avatarUrl, badges: who.badges } : { username: shortWallet(wallet), avatarUrl: null, wallet: true };
  };
  return {
    forSale: bundles.map((bundle) => ({ bundle, seller: sellerOf(bundle.seller.wallet) })),
    // An empty market is an answer. On its network with no answer, it could not be read.
    failed: isDiamondsOnchain() && !data.live,
    greens: user ? Number(user.greenDiamonds) : null,
    scanCost: charge.cost,
    scanTier: charge.tier,
    me: user?.username ?? null,
  };
}
