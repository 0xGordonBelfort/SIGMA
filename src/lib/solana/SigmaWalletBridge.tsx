"use client";

// SigmaWalletBridge — invisible component that mirrors the currently
// active Privy embedded wallet onto a global ref so the imperative
// `useSigma` actions can sign transactions without each action having
// to call hooks (which is illegal inside an async callback).
//
// Mount once at the app root (inside <PrivyAppProvider>); zero DOM
// output. When Privy isn't installed, the SDK lazy-load fails
// silently and the bridge stays dormant — the useSigma actions then
// throw NoWalletError, which the UI surfaces as "connect wallet".

import { useEffect } from "react";
import type { Transaction } from "@solana/web3.js";
import { usePrivyMounted } from "@/lib/privy/PrivyAppProvider";
import { publishWindowSigner } from "./useSigma";

// Lazy SDK load — same pattern usePrivyWallet uses.
type PrivySdk = {
  useWallets?: () => {
    wallets: Array<{
      address: string;
      walletClientType?: string;
      type?: string;
      signTransaction?: (tx: Transaction) => Promise<Transaction>;
    }>;
  };
};

let privySdk: PrivySdk = {};
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  privySdk = require("@privy-io/react-auth") as PrivySdk;
} catch {
  privySdk = {};
}

export function SigmaWalletBridge() {
  const mounted = usePrivyMounted();
  const useWallets = privySdk.useWallets ?? (() => ({ wallets: [] }));
  const { wallets } = useWallets();

  useEffect(() => {
    if (!mounted) {
      publishWindowSigner(null);
      return;
    }
    // Prefer the embedded Solana wallet — that's the one signed-in
    // users always have. Fall back to anything Solana-y.
    const embedded = wallets.find(
      (w) =>
        w.walletClientType === "privy" &&
        (w.type === "solana" || !w.type) &&
        typeof w.signTransaction === "function"
    );
    if (embedded && embedded.signTransaction) {
      publishWindowSigner({
        address: embedded.address,
        signTransaction: embedded.signTransaction,
      });
      return;
    }
    // Imported / external — any wallet that has a signTransaction.
    const imported = wallets.find(
      (w) => typeof w.signTransaction === "function"
    );
    if (imported && imported.signTransaction) {
      publishWindowSigner({
        address: imported.address,
        signTransaction: imported.signTransaction,
      });
      return;
    }
    publishWindowSigner(null);
    return () => {
      publishWindowSigner(null);
    };
  }, [mounted, wallets]);

  return null;
}
