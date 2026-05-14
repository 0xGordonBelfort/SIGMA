// useSigmaWallet — the canonical hook the rest of the app calls to
// read the user's embedded wallet snapshot + invoke wallet actions
// (fund, import, refresh).
//
// This wraps the underlying Privy SDK so:
//   1. UI components don't have to know about Privy specifics.
//   2. We can swap providers later without touching the call sites.
//   3. The hook still works (returning a "not ready" snapshot) when
//      Privy isn't installed yet — keeps the demo build green.
//
// Why "Sigma Wallet" + "Privy wallet" are the same thing
// ------------------------------------------------------
// The user-facing label is "Sigma Wallet" (or "Primary Wallet"). The
// underlying implementation is a Privy embedded wallet on Solana.
// Calling it Sigma Wallet in the UI keeps the experience consistent
// with Pump.fun's framing — "invisible crypto" — and means we can
// swap Privy out later without breaking anyone's mental model.

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchSigmaWalletBalances,
} from "@/lib/privy/balances";
import { usePrivyMounted } from "@/lib/privy/PrivyAppProvider";
import type { SigmaWallet } from "@/lib/privy/types";

// Lazy-load the real Privy hooks so the module evaluates cleanly when
// the SDK isn't installed. Same trick we use in PrivyAppProvider.
type PrivySdk = {
  usePrivy?: () => {
    ready: boolean;
    authenticated: boolean;
    user: { wallet?: { address: string } } | null;
  };
  useWallets?: () => {
    wallets: Array<{
      address: string;
      walletClientType?: string;
      chainId?: string;
      type?: string;
    }>;
  };
  useFundWallet?: () => { fundWallet: (addr?: string) => Promise<void> };
  useConnectWallet?: () => { connectWallet: () => Promise<void> };
  useImportWallet?: () => { importWallet: () => Promise<void> };
};

let privySdk: PrivySdk = {};
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  privySdk = require("@privy-io/react-auth") as PrivySdk;
} catch {
  privySdk = {};
}

const NOT_READY: SigmaWallet = {
  ready: false,
  hasEmbeddedWallet: false,
  address: null,
  usdcBalance: null,
  solBalance: null,
  fundWallet: async () => {},
  importExternalWallet: async () => {},
  connectViaWalletConnect: async () => {},
  refresh: async () => {},
};

/**
 * Read the user's Sigma Wallet snapshot. Always safe to call from any
 * client component; returns `{ ready: false, ... }` when:
 *   - the Privy SDK isn't installed
 *   - NEXT_PUBLIC_PRIVY_APP_ID isn't set
 *   - the user isn't signed in yet
 *   - Privy is still bootstrapping
 */
export function useSigmaWallet(): SigmaWallet {
  const mounted = usePrivyMounted();

  // These hooks must be called unconditionally (rules of hooks). When
  // Privy isn't loaded we pass through stub values via destructure
  // defaults below.
  const usePrivy = privySdk.usePrivy ?? (() => ({
    ready: false,
    authenticated: false,
    user: null,
  }));
  const useWallets = privySdk.useWallets ?? (() => ({ wallets: [] }));
  const useFundWalletHook =
    privySdk.useFundWallet ?? (() => ({ fundWallet: async () => {} }));
  const useImportWalletHook =
    privySdk.useImportWallet ?? (() => ({ importWallet: async () => {} }));
  const useConnectWalletHook =
    privySdk.useConnectWallet ?? (() => ({ connectWallet: async () => {} }));

  const { ready: privyReady, authenticated, user } = usePrivy();
  const { wallets } = useWallets();
  const { fundWallet: privyFundWallet } = useFundWalletHook();
  const { importWallet: privyImportWallet } = useImportWalletHook();
  const { connectWallet: privyConnectWallet } = useConnectWalletHook();

  // Resolve the embedded wallet — Privy may return multiple wallets
  // (embedded + imported + connected). We prefer:
  //   1. an embedded Solana wallet (`walletClientType === "privy"`)
  //   2. anything Solana-y on `user.wallet`
  //   3. nothing (return null and let the UI show the empty state)
  const address = useMemo(() => {
    if (!mounted || !privyReady || !authenticated) return null;
    const embedded = wallets.find(
      (w) => w.walletClientType === "privy" && (w.type === "solana" || !w.type)
    );
    if (embedded) return embedded.address;
    if (user?.wallet?.address) return user.wallet.address;
    return null;
  }, [mounted, privyReady, authenticated, wallets, user]);

  // Balances — null while loading, refreshed via the `refresh` action.
  const [usdcBalance, setUsdcBalance] = useState<number | null>(null);
  const [solBalance, setSolBalance] = useState<number | null>(null);

  const loadBalances = useCallback(async () => {
    if (!address) {
      setUsdcBalance(null);
      setSolBalance(null);
      return;
    }
    const { usdcBalance: u, solBalance: s } =
      await fetchSigmaWalletBalances(address);
    setUsdcBalance(u);
    setSolBalance(s);
  }, [address]);

  // Initial fetch + refetch when the address changes (which happens
  // exactly once for most users — at the moment Privy provisions
  // their embedded wallet).
  useEffect(() => {
    void loadBalances();
  }, [loadBalances]);

  if (!mounted) return NOT_READY;

  return {
    ready: privyReady,
    hasEmbeddedWallet: !!address,
    address,
    usdcBalance,
    solBalance,
    fundWallet: async () => {
      if (!address) return;
      await privyFundWallet(address);
      await loadBalances();
    },
    importExternalWallet: async () => {
      await privyImportWallet();
    },
    connectViaWalletConnect: async () => {
      await privyConnectWallet();
    },
    refresh: loadBalances,
  };
}
