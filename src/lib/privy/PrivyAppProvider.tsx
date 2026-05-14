// Privy provider mounted at the app root.
//
// This is the only place the Privy SDK gets imported. The rest of
// the codebase consumes the embedded wallet through `usePrivyWallet`
// (re-exported below from `usePrivyWallet.ts`).
//
// Graceful degradation
// --------------------
// In a fully provisioned environment you'd run:
//   1. `npm install @privy-io/react-auth`
//   2. set NEXT_PUBLIC_PRIVY_APP_ID=cl…
// and the real Privy SDK takes over. But the demo codebase ships
// without the package installed, so we conditionally `require()` the
// real provider — if either the package or the env var is missing,
// we render children directly and the hook returns a "not ready"
// snapshot. This keeps the build green and lets the app run end-to-
// end (signups still complete, profile pages still render — the
// wallet sections just show empty / "Set up wallet" CTAs).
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

import { createContext, useContext, type ReactNode } from "react";

const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

/**
 * Context flag the hook reads to decide whether the SDK is mounted.
 * `true` only when the real PrivyProvider above us has actually
 * loaded; otherwise we return stub data.
 */
const PrivyMountedContext = createContext<boolean>(false);

export function usePrivyMounted(): boolean {
  return useContext(PrivyMountedContext);
}

// Try to load the real SDK at module init. We do this with a regular
// `require` inside a try block so we don't trip TypeScript when the
// package isn't installed yet — `@privy-io/react-auth` is declared as
// optional in package.json. If the require fails we fall back to a
// passthrough provider.
type RealPrivyProvider = (props: {
  appId: string;
  config?: unknown;
  children: ReactNode;
}) => JSX.Element;

let RealPrivyProvider: RealPrivyProvider | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require("@privy-io/react-auth");
  if (mod && typeof mod.PrivyProvider === "function") {
    RealPrivyProvider = mod.PrivyProvider as RealPrivyProvider;
  }
} catch {
  // Package not installed — that's fine, we'll stub.
  RealPrivyProvider = null;
}

/**
 * App-root Privy provider. Wraps `<body>` in `src/app/layout.tsx`.
 *
 * When the SDK is unavailable, this is a passthrough — no extra DOM,
 * no errors, but `usePrivyWallet()` returns `{ ready: false, address: null }`
 * so feature-flagged UI (the Sigma Wallet card, the Fund Wallet button)
 * just hides itself.
 */
export function PrivyAppProvider({ children }: { children: ReactNode }) {
  if (!RealPrivyProvider || !PRIVY_APP_ID) {
    return (
      <PrivyMountedContext.Provider value={false}>
        {children}
      </PrivyMountedContext.Provider>
    );
  }
  return (
    <PrivyMountedContext.Provider value={true}>
      <RealPrivyProvider
        appId={PRIVY_APP_ID}
        config={{
          // Auth surface — email-only matches our existing Supabase flow.
          loginMethods: ["email"],
          // Visual chrome: dark to match the Sigma aesthetic.
          appearance: {
            theme: "dark",
            accentColor: "#FFFFFF",
            logo:
              process.env.NEXT_PUBLIC_PRIVY_LOGO_URL ?? undefined,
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
        }}
      >
        {children}
      </RealPrivyProvider>
    </PrivyMountedContext.Provider>
  );
}
