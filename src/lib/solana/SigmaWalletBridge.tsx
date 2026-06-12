"use client";

// SigmaWalletBridge — invisible component that mirrors the currently
// active Privy embedded wallet onto a global ref so the imperative
// `useSigma` actions can sign transactions without each action having
// to call hooks (which is illegal inside an async callback).
//
// Mount once at the app root (inside <PrivyAppProvider>); zero DOM
// output. The wallets come from the snapshot context that the lazily
// loaded PrivySdkHost publishes — no Privy SDK import here. When
// Privy isn't configured, the snapshot stays empty and the bridge
// stays dormant — the useSigma actions then throw NoWalletError,
// which the UI surfaces as "connect wallet".

import { useEffect } from "react";
import { usePrivyMounted, usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { publishWindowSigner } from "./useSigma";

export function SigmaWalletBridge() {
  const mounted = usePrivyMounted();
  const { wallets } = usePrivySnapshot();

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
