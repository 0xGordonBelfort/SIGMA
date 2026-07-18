"use client";

// useIsTokenCreator — client-side "is the signed-in user the CREATOR of this
// token" check (#1). Mirrors the server's isAgentCreator (lib/launchpad/agent.ts)
// but on the client: it unions ALL of the user's wallets — the embedded Privy
// "Sigma Wallet", every wallet Privy reports (embedded + imported + connected),
// and any external wallet connected via connectWallet (Phantom/MetaMask) — and
// compares each (case-insensitive) against the token's creator wallet. This is
// why it works for both auto-generated Privy wallets AND connected wallets.

import { useEffect, useState } from "react";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { loadStoredWallet } from "@/lib/wallet/connectWallet";

/** All wallet addresses the current user controls, lowercased. */
export function useUserWallets(): string[] {
  const wallet = useSigmaWallet();
  const snap = usePrivySnapshot();
  const [externalAddr, setExternalAddr] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setExternalAddr(loadStoredWallet()?.address ?? null);
    read();
    // AccountSwitcherFooter persists connected wallets and fires storage events.
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);
  const raw: (string | null | undefined)[] = [
    wallet.address,
    snap.user?.wallet?.address,
    ...(snap.wallets ?? []).map((w) => w.address),
    externalAddr,
  ];
  return Array.from(
    new Set(raw.filter((a): a is string => !!a).map((a) => a.toLowerCase()))
  );
}

export function useIsTokenCreator(
  creatorWallet: string | null | undefined
): boolean {
  const wallets = useUserWallets();
  if (!creatorWallet) return false;
  return wallets.includes(creatorWallet.toLowerCase());
}
