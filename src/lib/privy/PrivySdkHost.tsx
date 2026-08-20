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
// Smart wallets power the EVM signing path (Base / BNB / Robinhood): the
// embedded EOA owns a smart account whose paymaster sponsors gas, so those
// chains stay gasless without the backend holding any key.
import { SmartWalletsProvider } from "@privy-io/react-auth/smart-wallets";
// Solana wallets live ONLY behind this subpath — the root useWallets() is
// EVM-only. Requires @solana-program/memo, which the subpath imports statically.
import { useWallets as useSolanaWalletsHook } from "@privy-io/react-auth/solana";
import { paymasterContext } from "@/lib/gas/policy";
// npm i viem — not previously a dependency of this repo.
import { base, bsc } from "viem/chains";
import { createClient } from "@/lib/supabase/client";
import type {
  PrivyLinkedWallet,
  PrivySnapshot,
  PrivyWalletEntry,
} from "./PrivyAppProvider";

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
    user: {
      wallet?: { address: string };
      // Loosely typed on purpose, matching this stub's convention: the entries
      // are a discriminated union in the SDK, and we narrow on `type ===
      // "wallet"` at the use site rather than importing the union here.
      linkedAccounts?: Array<Record<string, unknown>>;
    } | null;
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
  // EMBEDDED WALLET PROVISIONING — BOTH CHAINS.
  //
  // `ethereum` and `solana` are SIBLING nested keys under `embeddedWallets`,
  // and each DEFAULTS TO 'off'. Verified against the installed 3.25.0 typings
  // (node_modules/@privy-io/react-auth/dist/dts/types-j5ABA33q.d.ts, the
  // `embeddedWallets` member of PrivyClientConfig). Both must be written
  // explicitly; omitting `ethereum` is what left every account Solana-only.
  //
  // ── ABOUT THE COMMENT THAT USED TO BE HERE ──
  // The previous note blamed the historical EVM-only provisioning on a
  // top-level `solana` key smuggled past tsc with an `as unknown as object`
  // cast. That cast no longer exists in code (`grep -rn "as unknown as object"
  // src/lib/privy/` finds only prose), and the `solana` key below has been
  // correctly nested for some time. The note described an ALREADY-FIXED bug;
  // it was removed so nobody debugs a ghost.
  //
  // Worth knowing, because it constrains how you may edit this object: a
  // MIS-NESTED `solana: { createOnLogin }` at the top level IS caught by the
  // compiler (TS2353) — PrivyClientConfig does have a top-level `solana?:` key,
  // but it is `{ rpcs?: … }`, the @solana/kit RPC config, with no
  // `createOnLogin` member. What the compiler CANNOT catch is an OMITTED key,
  // since every key is optional. That is why `SigmaPrivyConfig` below makes
  // both chains required, and why PrivyProvisioningAssert checks at runtime.
  //
  // 'all-users' on both chains, deliberately, rather than
  // 'users-without-wallets': that setting is satisfied by ANY linked wallet of
  // that chain type, so a user who connected Phantom would be starved of an
  // embedded Solana wallet — and a user with any wallet at all would never get
  // the EVM one they now need to receive tokens on Base/BNB.
  embeddedWallets: {
    ethereum: {
      createOnLogin: "all-users",
    },
    solana: {
      createOnLogin: "all-users",
    },
  },
  // Base + BNB Chain. Privy needs these declared to sign/send on them.
  // NOTE: this does NOT enable the card on-ramp for BNB — Privy's on-ramp does
  // not support chain 56 and silently falls back to Ethereum mainnet, so
  // `fundWallet({ chain: bsc })` must never be called. See docs/multichain-architecture.md §0.2.
  supportedChains: [base, bsc],
  defaultChain: base,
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

  // ── WHERE THE WALLETS ACTUALLY ARE ──
  //
  // An earlier version read these from `user.linkedAccounts`. That was wrong,
  // and it failed SILENTLY: with customAuth the array contained two non-wallet
  // accounts (the email and the custom-JWT account), so the filter matched
  // nothing, `linkedWallets` was always empty, and the linker returned early
  // without ever calling the server. Nothing errored anywhere.
  //
  // Meanwhile Privy HAD created both wallets — the dashboard showed an SVM and
  // an EVM wallet provisioned one second apart. They are exposed through the
  // hooks, not through linkedAccounts:
  //
  //   root  useWallets()  -> EVM only (ConnectedWallet extends
  //                          BaseConnectedEthereumWallet)
  //   /solana useWallets() -> Solana only (ConnectedStandardSolanaWallet)
  //
  // So read BOTH and tag each side explicitly. Never infer chain from the
  // address shape.
  const { wallets: solanaWallets } = useSolanaWalletsHook();

  const linkedWallets: PrivyLinkedWallet[] = useMemo(() => {
    const evm: PrivyLinkedWallet[] = wallets.map((w) => ({
      address: w.address,
      chainType: "ethereum" as const,
      privyWalletId: null,
      walletClientType: w.walletClientType,
      imported: (w as { imported?: boolean }).imported,
      delegated: (w as { delegated?: boolean }).delegated,
    }));

    // ConnectedStandardSolanaWallet exposes `address` and signing methods only
    // — no chainType and no walletClientType. The hook returns Solana wallets
    // exclusively, so the chain is implied rather than read.
    const sol: PrivyLinkedWallet[] = (solanaWallets ?? []).map((w) => ({
      address: w.address,
      chainType: "solana" as const,
      privyWalletId: null,
    }));

    const all = [...sol, ...evm];

    if (typeof window !== "undefined") {
      const sig = `${authenticated}:${sol.length}:${evm.length}`;
      const g = window as unknown as Record<string, unknown>;
      if (g.__sigmaLinkedSig__ !== sig) {
        g.__sigmaLinkedSig__ = sig;
        console.info(
          "[sigma-wallet] wallets :: " +
            JSON.stringify({
              authenticated,
              solana: sol.length,
              evm: evm.length,
              addrs: all.map((w) => `${w.chainType}:${w.address.slice(0, 8)}`),
            })
        );
      }
    }
    return all;
  }, [wallets, solanaWallets, authenticated]);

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
      linkedWallets.map((w) => [w.address, w.chainType, w.privyWalletId ?? null]),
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
      // Root useWallets() is EVM-only, so tag every entry accordingly rather
      // than letting a consumer guess from the address shape.
      wallets: wallets.map((w) => ({ ...w, chainType: "ethereum" as const })),
      linkedWallets,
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
      {/* Must sit INSIDE PrivyProvider: useSmartWallets() reads the Privy
          context. Without this mounted, the EVM branch of useSignAndSubmit
          fails at runtime with SMART_WALLET_UNAVAILABLE — tsc cannot catch a
          missing provider. */}
      {/* paymasterContext carries the provider's sponsorship POLICY id, which
          is what decides whether a given UserOperation actually gets paid for.
          Its shape is provider-specific (Pimlico: sponsorshipPolicyId,
          Alchemy: policyId) — see src/lib/gas/policy.ts. The bundler and
          paymaster URLs themselves are configured PER CHAIN in the Privy
          dashboard; a chain missing them yields no client from
          getClientForChain, which useSignAndSubmit surfaces rather than
          silently charging the user. */}
      <SmartWalletsProvider config={{ paymasterContext: paymasterContext() }}>
        <SnapshotPublisher onSnapshot={onSnapshot} />
      </SmartWalletsProvider>
    </RealPrivyProvider>
  );
}
