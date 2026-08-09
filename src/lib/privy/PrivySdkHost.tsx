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
// • customAuth  — Privy authenticates with the SUPABASE session rather than
//   its own login (see the block in PrivySdkHost below). This is what makes
//   createOnLogin below actually fire; without it Privy is never signed in
//   and provisions nothing. Requires the Privy dashboard to carry Supabase's
//   JWKS endpoint + issuer.
// • loginMethods: ["email"]  — email + password is our auth surface.
// • embeddedWallets.solana.createOnLogin: "users-without-wallets" — every
//   user who doesn't already have a wallet at login gets a SOLANA one
//   created silently in the background. This is the key to the Pump.fun-
//   style "invisible crypto" experience. Solana only: the app settles in
//   SOL/USDC and the address column is validated as Solana base58. The EVM
//   `embeddedWallets.createOnLogin` was removed — see the block below.
// • appearance: walletList = []  — we don't show external-wallet
//   icons during signup; users can connect them later from /settings.
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import * as PrivySdkModule from "@privy-io/react-auth";
import { createClient } from "@/lib/supabase/client";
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
  //
  // SOLANA ONLY. Sigma settles in SOL and USDC end to end: the launchpad
  // curve, the DEX, super chats, bounty escrow and the diamond vault are
  // all Solana programs, and User.embeddedWalletAddress is validated as
  // Solana base58 server-side (isValidSolana, src/lib/wallets.ts).
  //
  // The bare `createOnLogin` that used to sit here was the EVM one, and it
  // was the ONLY one Privy honoured: the Solana config was written as a
  // TOP-LEVEL `solana` key behind an `as unknown as object` cast, which put
  // it somewhere Privy never reads and hid the mismatch from tsc. So every
  // account got an Ethereum wallet and no Solana wallet. The linker then
  // posted that 0x… address into embeddedWalletAddress and every write died
  // as 400 INVALID_BODY, silently, because the backfill swallowed non-OK
  // responses — which is why accounts sat walletless with nothing in any log
  // to explain it. The Solana RPC balance calls failed the same way
  // ("Non-base58 character").
  //
  // Re-adding EVM later is deliberately NOT just restoring `createOnLogin`
  // here: embeddedWalletAddress can only hold one address, so multi-chain
  // needs a per-chain column (or a wallets table) first, plus a chain-aware
  // picker in usePrivyWallet — which currently, and correctly, refuses any
  // non-Solana address.
  embeddedWallets: {
    requireUserPasswordOnCreate: false,
    noPromptOnSignature: true,
    solana: {
      createOnLogin: "users-without-wallets",
    },
  },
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
  // ── customAuth: hand Privy the Supabase session ──────────────────────
  // Sigma authenticates with Supabase; nothing ever calls Privy's login().
  // Without this, `usePrivy().authenticated` stays permanently false and
  // `embeddedWallets.createOnLogin` never fires — the SDK boots and sits
  // there, which is why accounts reached the app with no wallet at all.
  //
  // Feeding Privy the Supabase access token makes it authenticate as the
  // same user, so it provisions (and can sign with) an embedded wallet with
  // no extra login. Requires the Privy dashboard for this app id to be
  // configured with Supabase's JWKS endpoint + issuer; without that every
  // token is rejected and the SDK ends up worse off than not enabling it.
  const supabase = useMemo(() => createClient(), []);
  // `isLoading` must be TRUE until we know whether a session exists.
  // Reporting "not loading, no token" during the initial async read would
  // tell Privy the user is signed out, and it would settle unauthenticated
  // instead of waiting the few ms for the session to resolve.
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void supabase.auth.getSession().then(() => {
      if (!cancelled) setAuthLoading(false);
    });
    // Keep following sign-in / sign-out / token-refresh so Privy re-reads the
    // token instead of holding the one it saw at mount.
    const { data } = supabase.auth.onAuthStateChange(() => {
      if (!cancelled) setAuthLoading(false);
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, [supabase]);

  // Memoised on `authLoading` alone: a new config object identity on every
  // render would churn the provider. getCustomAccessToken deliberately reads
  // the session fresh on each call rather than closing over one, so a
  // refreshed token is picked up without rebuilding the config.
  const config = useMemo(
    () => ({
      ...PRIVY_CONFIG,
      customAuth: {
        enabled: true,
        isLoading: authLoading,
        getCustomAccessToken: async () => {
          const { data } = await supabase.auth.getSession();
          // undefined (not "") when signed out — Privy treats an empty string
          // as a token and would try, and fail, to verify it.
          return data.session?.access_token ?? undefined;
        },
      },
    }),
    [authLoading, supabase]
  );

  if (!RealPrivyProvider) return null;
  return (
    <RealPrivyProvider appId={appId} config={config}>
      <SnapshotPublisher onSnapshot={onSnapshot} />
    </RealPrivyProvider>
  );
}
