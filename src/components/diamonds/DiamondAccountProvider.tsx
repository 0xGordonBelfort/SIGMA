"use client";

// Shared "diamond account" state for the Marketplace surfaces — the viewer's SOL
// balance and the set of listings they own this session. It lives in the diamonds
// route LAYOUT so the state persists across navigation between the grid (/diamonds)
// and a listing detail (/diamonds/[id]): buying on either surface debits the SAME
// SOL balance and marks the SAME piece owned, so the buy experience is consistent
// everywhere. FRONT-END ONLY — no settlement; a full reload reseeds from demo data.
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

type DiamondAccount = {
  /** Spendable SOL — debited per purchase. */
  solBalance: number;
  isOwned: (id: string) => boolean;
  canAfford: (priceSol: number) => boolean;
  /** Settle a purchase in SOL: debit the full ask + mark owned. No-op if already
   *  owned or unaffordable (callers gate too; this is the safety net). */
  buy: (bundle: DiamondBundleVM) => void;
};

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

  const isOwned = useCallback((id: string) => owned.has(id), [owned]);
  const canAfford = useCallback((priceSol: number) => solBalance >= priceSol, [solBalance]);

  const buy = useCallback(
    (bundle: DiamondBundleVM) => {
      if (owned.has(bundle.id) || solBalance < bundle.priceSol) return;
      setSolBalance((s) => s - bundle.priceSol);
      setOwned((prev) => new Set(prev).add(bundle.id));
    },
    [owned, solBalance]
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
