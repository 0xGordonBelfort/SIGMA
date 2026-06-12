// PrivySdkHost — the ONLY module that imports @privy-io/react-auth.
//
// Loaded via next/dynamic (ssr: false) from `PrivyAppProvider`, and
// only when NEXT_PUBLIC_PRIVY_APP_ID is set, so the Privy SDK ships
// as a post-hydration lazy chunk instead of in every page's initial
// JS. It renders the real PrivyProvider around an invisible publisher
// that mirrors SDK state into the snapshot context consumers read via
// `usePrivySnapshot()` / `useSigmaWallet()`.
//
// Privy config
// ------------
// • loginMethods: ["email"]  — email + password is our auth surface.
// • embeddedWallets.createOnLogin: "users-without-wallets" — every
//   user who doesn't already have a wallet at login gets one created
//   silently in the background. This is the key to the Pump.fun-style
//   "invisible crypto" experience.
// • embeddedWallets.solana.createOnLogin: "users-without-wallets" —
//   same, but for Solana (Privy treats Solana + EVM separately).
// • appearance: walletList = []  — we don't show external-wallet
//   icons during signup; users can connect them later from /settings.
"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ReactElement, ReactNode } from "react";
import * as PrivySdkModule from "@privy-io/react-auth";
import type { PrivySnapshot, PrivyWalletEntry } from "./PrivyAppProvider";

// Same loose structural typing the old module-scope `require()` casts
// used — we deliberately don't lean on the SDK's own types so config
// fields it types differently across versions don't break tsc.
type PrivySdk = {
  PrivyProvider?: (props: {
    appId: string;
    config?: unknown;
    children: ReactNode;
  }) => ReactElement;
  usePrivy?: () => {
    ready: boolean;
    authenticated: boolean;
    user: { wallet?: { address: string } } | null;
  };
  useWallets?: () => { wallets: PrivyWalletEntry[] };
  useFundWallet?: () => { fundWallet: (addr?: string) => Promise<void> };
  useConnectWallet?: () => { connectWallet: () => Promise<void> };
  useImportWallet?: () => { importWallet: () => Promise<void> };
};

const sdk = PrivySdkModule as unknown as PrivySdk;

const RealPrivyProvider =
  typeof sdk.PrivyProvider === "function" ? sdk.PrivyProvider : null;

const PRIVY_CONFIG = {
  // Auth surface — email-only matches our existing Supabase flow.
  loginMethods: ["email"],
  // Visual chrome: dark to match the Sigma aesthetic.
  appearance: {
    theme: "dark",
    accentColor: "#FFFFFF",
    logo: process.env.NEXT_PUBLIC_PRIVY_LOGO_URL ?? undefined,
    // Don't show external-wallet icons during the auth modal.
    // They're available later via the Settings → Wallet tab.
    walletList: [],
  },
  // The magic: every user who completes signup without an
  // existing wallet gets one provisioned silently. The user
  // never sees a recovery phrase or signs anything during
  // onboarding.
  embeddedWallets: {
    createOnLogin: "users-without-wallets",
    requireUserPasswordOnCreate: false,
    noPromptOnSignature: true,
  },
  // Solana embedded wallets are configured separately from
  // EVM in Privy. We prefer Solana as the default chain for
  // Sigma since USDC + SOL settle there.
  solana: {
    createOnLogin: "users-without-wallets",
  } as unknown as object,
};

/**
 * Invisible component inside the real PrivyProvider. Reads the SDK
 * hooks and republishes their state to `PrivyAppProvider`'s snapshot
 * context whenever the underlying data changes.
 */
function SnapshotPublisher({
  onSnapshot,
}: {
  onSnapshot: (snapshot: PrivySnapshot) => void;
}) {
  // Hooks must be called unconditionally (rules of hooks); stub any
  // export this SDK version happens not to ship.
  const usePrivy =
    sdk.usePrivy ??
    (() => ({ ready: false, authenticated: false, user: null }));
  const useWallets = sdk.useWallets ?? (() => ({ wallets: [] }));
  const useFundWalletHook =
    sdk.useFundWallet ?? (() => ({ fundWallet: async () => {} }));
  const useImportWalletHook =
    sdk.useImportWallet ?? (() => ({ importWallet: async () => {} }));
  const useConnectWalletHook =
    sdk.useConnectWallet ?? (() => ({ connectWallet: async () => {} }));

  const { ready, authenticated, user } = usePrivy();
  const { wallets } = useWallets();
  const { fundWallet } = useFundWalletHook();
  const { importWallet } = useImportWalletHook();
  const { connectWallet } = useConnectWalletHook();

  // Privy doesn't guarantee stable identities for the action callbacks
  // across renders, so route them through stable wrappers — otherwise
  // every render would look like "new data" below and republishing
  // would re-render us in a loop.
  const actionsRef = useRef({ fundWallet, importWallet, connectWallet });
  actionsRef.current = { fundWallet, importWallet, connectWallet };
  const stableFundWallet = useCallback(async (addr?: string) => {
    await actionsRef.current.fundWallet(addr);
  }, []);
  const stableImportWallet = useCallback(async () => {
    await actionsRef.current.importWallet();
  }, []);
  const stableConnectWallet = useCallback(async () => {
    await actionsRef.current.connectWallet();
  }, []);

  // Publish on data change only (value comparison, not identity) so a
  // hook returning a fresh-but-equal array can't trigger a publish →
  // re-render → publish loop.
  const lastKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify([
      ready,
      authenticated,
      user?.wallet?.address ?? null,
      wallets.map((w) => [
        w.address,
        w.walletClientType ?? null,
        w.chainId ?? null,
        w.type ?? null,
        typeof w.signTransaction === "function",
      ]),
    ]);
    if (key === lastKeyRef.current) return;
    lastKeyRef.current = key;
    onSnapshot({
      ready,
      authenticated,
      user: user ?? null,
      wallets,
      fundWallet: stableFundWallet,
      importWallet: stableImportWallet,
      connectWallet: stableConnectWallet,
    });
  });

  return null;
}

export default function PrivySdkHost({
  appId,
  onSnapshot,
}: {
  appId: string;
  onSnapshot: (snapshot: PrivySnapshot) => void;
}) {
  if (!RealPrivyProvider) return null;
  return (
    <RealPrivyProvider appId={appId} config={PRIVY_CONFIG}>
      <SnapshotPublisher onSnapshot={onSnapshot} />
    </RealPrivyProvider>
  );
}
