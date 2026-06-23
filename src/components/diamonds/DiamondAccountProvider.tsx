"use client";

// Shared "diamond account" state for the Marketplace surfaces — the viewer's SOL
// balance and the set of listings they own this session. It lives in the diamonds
// route LAYOUT so the state persists across navigation between the grid (/diamonds)
// and a listing detail (/diamonds/[id]): buying on either surface debits the SAME
// SOL balance and marks the SAME piece owned, so the buy experience is consistent
// everywhere. FRONT-END ONLY — no settlement; a full reload reseeds from demo data.
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import type { DiamondBundleVM } from "@/lib/diamonds/types";
import { DIAMONDS_TREASURY, isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import { fetchBuyArgs } from "@/lib/diamonds/onchain/buyArgs";
import { useDiamondSettlement } from "@/lib/diamonds/onchain/useDiamondSettlement";

type DiamondAccount = {
  /** Spendable SOL — debited per purchase. */
  solBalance: number;
  isOwned: (id: string) => boolean;
  canAfford: (priceSol: number) => boolean;
  /** Settle a purchase. On-chain (real SOL + cNFT transfer) when DIAMONDS_ONCHAIN
   *  is on and the bundle is a real cNFT; otherwise the demo debit. Rejects on an
   *  on-chain failure so the caller/modal can surface it. No-op if already owned
   *  or unaffordable (callers gate too; this is the safety net). */
  buy: (bundle: DiamondBundleVM) => Promise<void>;
};

/** A real on-chain bundle carries the cNFT asset id as its `id` (a base58 pubkey);
 *  demo bundles use ids like "d1". */
function isLikelyAssetPubkey(id: string): boolean {
  try {
    return new PublicKey(id).toBytes().length === 32;
  } catch {
    return false;
  }
}

const DiamondAccountContext = createContext<DiamondAccount | null>(null);

export function DiamondAccountProvider({
  initialSolBalance,
  children,
}: {
  initialSolBalance: number;
  children: ReactNode;
}) {
  const [solBalance, setSolBalance] = useState(initialSolBalance);
  const [owned, setOwned] = useState<Set<string>>(() => new Set());
  const settlement = useDiamondSettlement();

  const isOwned = useCallback((id: string) => owned.has(id), [owned]);
  const canAfford = useCallback((priceSol: number) => solBalance >= priceSol, [solBalance]);

  const markOwned = useCallback((bundle: DiamondBundleVM) => {
    setSolBalance((s) => s - bundle.priceSol);
    setOwned((prev) => new Set(prev).add(bundle.id));
  }, []);

  const buy = useCallback(
    async (bundle: DiamondBundleVM) => {
      if (owned.has(bundle.id) || solBalance < bundle.priceSol) return;

      // On-chain settlement: real SOL 90/10 split + cNFT transferV2, behind the
      // flag and only for real cNFT bundles. Throws (caught by the modal) on
      // wallet/RPC/program errors; nothing is marked owned unless it confirms.
      if (isDiamondsOnchain() && isLikelyAssetPubkey(bundle.id)) {
        if (!DIAMONDS_TREASURY) throw new Error("Diamonds treasury is not configured");
        const { seller, cnft, transferArgs } = await fetchBuyArgs(bundle.id);
        await settlement.buyDiamond({
          assetId: new PublicKey(bundle.id),
          maxPriceLamports: BigInt(Math.round(bundle.priceSol * LAMPORTS_PER_SOL)),
          seller,
          treasury: new PublicKey(DIAMONDS_TREASURY),
          cnft,
          transferArgs,
        });
        markOwned(bundle);
        return;
      }

      // Demo path — local debit + mark owned.
      markOwned(bundle);
    },
    [owned, solBalance, settlement, markOwned]
  );

  const value = useMemo<DiamondAccount>(
    () => ({ solBalance, isOwned, canAfford, buy }),
    [solBalance, isOwned, canAfford, buy]
  );

  return <DiamondAccountContext.Provider value={value}>{children}</DiamondAccountContext.Provider>;
}

export function useDiamondAccount(): DiamondAccount {
  const ctx = useContext(DiamondAccountContext);
  if (!ctx) throw new Error("useDiamondAccount must be used within a DiamondAccountProvider");
  return ctx;
}
