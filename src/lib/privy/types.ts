// Minimal type shims for the Privy SDK we depend on.
//
// We intentionally don't depend on `@privy-io/react-auth` types here so
// the rest of the codebase still type-checks before the SDK package is
// installed. Once you run `npm install @privy-io/react-auth`, the real
// types will silently take over wherever we re-export from the shim
// in `PrivyAppProvider.tsx`.
//
// If you want fully accurate IntelliSense, you can replace these with:
//   import type { PrivyUser, ConnectedWallet } from "@privy-io/react-auth";
// once the package is installed.

/** Chains we surface in the Sigma wallet UX. We render USDC + SOL
 *  balances on Solana, plus optionally any imported EVM wallet. */
export type WalletChain = "SOLANA" | "ETHEREUM";

/** Result of a Privy-managed wallet (embedded or imported). The
 *  `chainType` is what Privy returns; we map it onto `WalletChain`
 *  for our own UI. */
export interface PrivyWallet {
  /** Public address (Solana base58 or 0x… for EVM). */
  address: string;
  /** "solana" | "ethereum" | "polygon" | etc — Privy's identifier. */
  chainType: string;
  /** True if Privy created this wallet for the user (vs imported). */
  embedded: boolean;
}

/** Snapshot of the user's Sigma Wallet that the UI renders. All
 *  values are nullable while the SDK is initializing, returning from
 *  RPC, or when the feature flag is off. */
export interface SigmaWalletSnapshot {
  /** Whether the wallet snapshot has SETTLED — either Privy finished
   *  bootstrapping, or we've established it never will (chunk failed) and
   *  fallen back to the stored address. False means "still resolving";
   *  it does NOT mean "no wallet". */
  ready: boolean;
  /** True only when ready AND a user is signed in AND an embedded
   *  wallet has been provisioned. */
  hasEmbeddedWallet: boolean;
  /** The embedded wallet's Solana address (or null). */
  address: string | null;
  /** Where `address` came from. `"privy"` is a live SDK wallet object;
   *  `"profile"` is the address stored on the signed-in user's row —
   *  correct for display, lookups and creator-matching, but NOT a signer.
   *  null when there is no address. */
  addressSource: "privy" | "profile" | null;
  /** True only when `address` belongs to a live Privy wallet that can
   *  actually sign a transaction. Gate any "sign / send / trade" CTA on
   *  this, never on `address` alone. */
  canSign: boolean;
  /** USDC balance in this wallet, expressed as USD whole + decimals
   *  (e.g. 12.34 = $12.34). null while loading. */
  usdcBalance: number | null;
  /** SOL balance in this wallet (e.g. 0.0123 SOL). null while loading. */
  solBalance: number | null;
}

/** Action surface returned from the wallet hook — split out from the
 *  snapshot so consumers can destructure `{ ready }` without pulling
 *  in callback identity. */
export interface SigmaWalletActions {
  /** Open Privy's Apple Pay / on-ramp funding flow. It buys SOL, or with
   *  `dollars` USDC: what a cash balance is made of. */
  fundWallet: (what?: { dollars?: boolean }) => Promise<void>;
  /** Trigger Privy's "import existing wallet" UX (private key /
   *  mnemonic / WalletConnect handoff). */
  importExternalWallet: () => Promise<void>;
  /** Connect to an external wallet via WalletConnect. Different
   *  from `importExternalWallet` — this one keeps custody with
   *  the original wallet, we just read its address for display. */
  connectViaWalletConnect: () => Promise<void>;
  /** Refresh balances from RPC. UI calls this after a payment fires
   *  so the new balance reflects immediately. */
  refresh: () => Promise<void>;
}

export type SigmaWallet = SigmaWalletSnapshot & SigmaWalletActions;
