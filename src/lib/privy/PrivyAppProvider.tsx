// Privy provider mounted at the app root.
//
// The Privy SDK itself lives in `PrivySdkHost.tsx`, loaded via
// next/dynamic (ssr: false) so @privy-io/react-auth ships in its own
// lazy chunk instead of the shared layout bundle. The rest of the
// codebase consumes the embedded wallet through `useSigmaWallet`
// (in `usePrivyWallet.ts`), which reads the snapshot context below.
//
// Graceful degradation
// --------------------
// In a fully provisioned environment you'd run:
//   1. `npm install @privy-io/react-auth`
//   2. set NEXT_PUBLIC_PRIVY_APP_ID=cl…
// and the real Privy SDK takes over. While NEXT_PUBLIC_PRIVY_APP_ID is
// unset, this is a pure passthrough: children render directly, the
// SDK chunk is never even fetched (the env var is inlined at build
// time, so the dynamic import below is dead-code-eliminated), and the
// hook returns a "not ready" snapshot. This keeps the build green and
// lets the app run end-to-end (signups still complete, profile pages
// still render — the wallet sections just show empty / "Set up
// wallet" CTAs).
"use client";

import dynamic from "next/dynamic";
import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from "react";
import type { Transaction } from "@solana/web3.js";

const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

/**
 * Context flag the hook reads to decide whether the SDK is mounted.
 * `true` only when the Privy app id is configured and the SDK host is
 * mounted above us; otherwise we return stub data.
 */
const PrivyMountedContext = createContext<boolean>(false);

export function usePrivyMounted(): boolean {
  return useContext(PrivyMountedContext);
}

/** One wallet as mirrored out of the SDK by `PrivySdkHost`. Loose,
 *  structural typing — same shape the old module-scope `require()`
 *  casts used — so we never depend on the SDK's own types here. */
export type PrivyWalletEntry = {
  address: string;
  walletClientType?: string;
  chainId?: string;
  type?: string;
  signTransaction?: (tx: Transaction) => Promise<Transaction>;
};

/**
 * Live mirror of the Privy SDK state, published by `PrivySdkHost`
 * (which renders inside the real PrivyProvider) once its lazy chunk
 * loads. Until then — and forever, when Privy isn't configured —
 * consumers see this module's stub: ready false, no wallets, no-op
 * actions.
 */
export type PrivySnapshot = {
  ready: boolean;
  authenticated: boolean;
  user: { wallet?: { address: string } } | null;
  wallets: PrivyWalletEntry[];
  fundWallet: (address?: string) => Promise<void>;
  importWallet: () => Promise<void>;
  connectWallet: () => Promise<void>;
};

const SNAPSHOT_STUB: PrivySnapshot = {
  ready: false,
  authenticated: false,
  user: null,
  wallets: [],
  fundWallet: async () => {},
  importWallet: async () => {},
  connectWallet: async () => {},
};

const PrivySnapshotContext = createContext<PrivySnapshot>(SNAPSHOT_STUB);

export function usePrivySnapshot(): PrivySnapshot {
  return useContext(PrivySnapshotContext);
}

// NEXT_PUBLIC_PRIVY_APP_ID is replaced with a literal at build time,
// so when it's unset this whole branch — import() included — is
// stripped from the client bundle.
const PrivySdkHost = PRIVY_APP_ID
  ? dynamic(() => import("./PrivySdkHost"), { ssr: false })
  : null;

/**
 * App-root Privy provider. Wraps `<body>` in `src/app/layout.tsx`.
 *
 * When the SDK is unavailable, this is a passthrough — no extra DOM,
 * no errors, but `usePrivyWallet()` returns `{ ready: false, address: null }`
 * so feature-flagged UI (the Sigma Wallet card, the Fund Wallet button)
 * just hides itself.
 */
export function PrivyAppProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<PrivySnapshot>(SNAPSHOT_STUB);

  if (!PRIVY_APP_ID || !PrivySdkHost) {
    return (
      <PrivyMountedContext.Provider value={false}>
        {children}
      </PrivyMountedContext.Provider>
    );
  }

  return (
    <PrivyMountedContext.Provider value={true}>
      <PrivySnapshotContext.Provider value={snapshot}>
        {/* Sibling, not wrapper: children never wait on the SDK chunk.
            The host mounts the real PrivyProvider around a publisher
            that mirrors SDK state into the snapshot context above. */}
        <PrivySdkHost appId={PRIVY_APP_ID} onSnapshot={setSnapshot} />
        {children}
      </PrivySnapshotContext.Provider>
    </PrivyMountedContext.Provider>
  );
}
