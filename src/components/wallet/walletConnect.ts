// Open the wallet modal from anywhere: a trade panel's Connect, Settings →
// Wallet, Change wallet address. Same shape as fundingSheet.ts: a tiny
// external store that <WalletConnectHost /> (mounted once, in the root layout)
// renders from. `openWalletConnect` resolves when the modal closes, with the
// wallet the person linked or picked, if any; it never rejects.

import type { LinkedWallet, WalletChainType } from "@/lib/wallet/externalWallets";

export type WalletConnectIntent =
  /** List the account's wallets and link more (Settings). */
  | "manage"
  /** Pick a wallet to pair as the payout address (Change wallet address). */
  | "pair"
  /** A trade needs a wallet (a trade panel's Connect). */
  | "trade";

export type WalletConnectRequest = {
  intent?: WalletConnectIntent;
  /** Only these chains. Change wallet address pairs a Solana address only. */
  chainTypes?: WalletChainType[];
};

export type WalletConnectResult = {
  /** The wallet linked or picked while the modal was open, if any. */
  picked: LinkedWallet | null;
};

export interface WalletConnectState {
  open: boolean;
  intent: WalletConnectIntent;
  chainTypes: WalletChainType[];
}

const CLOSED: WalletConnectState = {
  open: false,
  intent: "manage",
  chainTypes: ["solana", "ethereum"],
};

let state: WalletConnectState = CLOSED;
let settle: ((r: WalletConnectResult) => void) | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

export function openWalletConnect(req?: WalletConnectRequest): Promise<WalletConnectResult> {
  // No host on this page (it lives in the root layout, so this means a test
  // or a broken mount): answer at once rather than leave the caller hanging.
  if (listeners.size === 0) return Promise.resolve({ picked: null });
  // A second open while one is showing settles the first as "nothing picked".
  const previous = settle;
  settle = null;
  previous?.({ picked: null });
  state = {
    open: true,
    intent: req?.intent ?? "manage",
    chainTypes: req?.chainTypes?.length ? [...req.chainTypes] : [...CLOSED.chainTypes],
  };
  emit();
  return new Promise((resolve) => {
    settle = resolve;
  });
}

export function closeWalletConnect(result: WalletConnectResult = { picked: null }): void {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
  const done = settle;
  settle = null;
  done?.(result);
}

/**
 * A trade found no wallet to sign with: open the modal and, once it closes,
 * give the Sigma wallet's signer a moment to publish. REJECTS when there is
 * still nothing to sign with, so a caller's "Wallet connected — tap Buy again"
 * can never follow a modal that connected nothing (the dead path this
 * replaces resolved either way).
 */
export async function connectWalletForTrade(hasSigner: () => boolean): Promise<void> {
  await openWalletConnect({ intent: "trade" });
  for (let i = 0; i < 20 && !hasSigner(); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!hasSigner()) throw new Error("No wallet connected.");
}

export function subscribeWalletConnect(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWalletConnectState(): WalletConnectState {
  return state;
}

export function getWalletConnectServerState(): WalletConnectState {
  return CLOSED;
}
