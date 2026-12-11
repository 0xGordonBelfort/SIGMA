"use client";

// The wallet the person trades from, per chain, picked in the wallet modal.
// Switching it never changes the signed-in account.
//
// ── WHAT THE ACTIVE WALLET SIGNS (founder, 2026-12-11) ──
// "Option A, only its own token trades: launchpad and DEX buys and sells, EVM
// token trades, stock and cross-chain buys and withdrawals. Perps and launches
// stay on the Sigma wallet. … switch among the Privy wallets that already
// exist. No creating extra Sigma wallets from the modal."
//
// Built on that:
//   • Solana launchpad buys and sells (with a presale's contribute, claim and
//     refund) and DEX swaps and liquidity: useSigma's trade calls and
//     useSigmaDex, through SigmaWalletBridge's signer.
//   • EVM token trades: useEvmTrade.
// Still on the Sigma wallet, whatever is active:
//   • launches, fee vaults, Big Red, fee sharing, marketing writes: useSigma's
//     `wallet`;
//   • perps;
//   • everything that pays or proves identity (subscriptions, badges, super
//     chats, Bag Work, diamonds, payouts).
// Stock buys follow the founder's ruling — own funds, the wallet's own USDC
// and gas, outside the USD balance, with Sigma's fee on chain in the same
// transaction: a linked Phantom or Backpack buys a Solana stock through
// /api/wallets/linked-buy, beside the intents rail (lib/wallet/linkedStockBuy.ts
// picks the engine). Cross-chain buys and withdrawals from a linked wallet are
// not built (docs/external-wallets-2026-12-11.md); those still run from the
// USD balance and the Sigma wallet, exactly as before.
//
// ── WHERE IT LIVES ──
// localStorage under the `sigma:` prefix, so clearUserLocalState() wipes it on
// sign-out and on every account switch, and a pick never carries to another
// account. It is a preference, not a proof. Each signer still checks, at
// signing time, that the wallet it is asked for is there and is this one:
//   • a Privy wallet must be in Privy's own list;
//   • a linked wallet must answer, in its extension, as the same account.
// The modal only offers wallets the server recorded for this account, so only
// a proven, linked wallet can become active.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { fetchSigmaWalletBalances } from "@/lib/privy/balances";
import { usePrivySnapshot, type PrivyLinkedWallet } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import type { SigmaWallet } from "@/lib/privy/types";
import type { ExternalWalletKind, WalletChainType } from "@/lib/wallet/externalWallets";

export type ActiveWalletKind = "sigma" | ExternalWalletKind;

export type ActiveWallet = {
  address: string;
  /** "sigma": one of the account's Privy wallets. Otherwise the app that holds
   *  a linked wallet, which is also the one asked to sign. */
  kind: ActiveWalletKind;
};

export type ActiveWallets = Partial<Record<WalletChainType, ActiveWallet>>;

const KEY = "sigma:active-wallets:v1";
const EMPTY: ActiveWallets = Object.freeze({});
const KINDS: ReadonlySet<string> = new Set(["sigma", "phantom", "backpack", "metamask"]);

let lastRaw: string | null = null;
let lastParsed: ActiveWallets = EMPTY;
const listeners = new Set<() => void>();

function parse(raw: string | null): ActiveWallets {
  if (!raw) return EMPTY;
  try {
    const obj = JSON.parse(raw) as Record<string, { address?: unknown; kind?: unknown }>;
    const out: ActiveWallets = {};
    for (const chainType of ["solana", "ethereum"] as const) {
      const w = obj?.[chainType];
      if (w && typeof w.address === "string" && w.address && typeof w.kind === "string" && KINDS.has(w.kind)) {
        // A Solana pick can only be Sigma, Phantom or Backpack; an EVM pick
        // only Sigma or MetaMask. Anything else is a hand-edited value.
        if (chainType === "solana" && w.kind === "metamask") continue;
        if (chainType === "ethereum" && (w.kind === "phantom" || w.kind === "backpack")) continue;
        out[chainType] = { address: w.address, kind: w.kind as ActiveWalletKind };
      }
    }
    return out;
  } catch {
    return EMPTY;
  }
}

/** The current picks. Re-reads storage on every call, so a sweep by
 *  clearUserLocalState() (which does not notify anyone) is seen at once; the
 *  same raw string returns the same object, as useSyncExternalStore needs. */
export function getActiveWallets(): ActiveWallets {
  if (typeof window === "undefined") return EMPTY;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (raw !== lastRaw) {
    lastRaw = raw;
    lastParsed = parse(raw);
  }
  return lastParsed;
}

/** Pick the wallet `chainType` trades from. Null goes back to the Sigma wallet. */
export function setActiveWallet(chainType: WalletChainType, wallet: ActiveWallet | null): void {
  if (typeof window === "undefined") return;
  const next: ActiveWallets = { ...getActiveWallets() };
  if (wallet) next[chainType] = { address: wallet.address, kind: wallet.kind };
  else delete next[chainType];
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: the pick lasts until reload, through the cache below */
  }
  lastRaw = (() => {
    try {
      return window.localStorage.getItem(KEY);
    } catch {
      return null;
    }
  })();
  lastParsed = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab switched wallets.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useActiveWallets(): ActiveWallets {
  return useSyncExternalStore(subscribe, getActiveWallets, () => EMPTY);
}

function solanaAddresses(linkedWallets: readonly PrivyLinkedWallet[]): ReadonlySet<string> {
  return new Set(linkedWallets.filter((w) => w.chainType === "solana").map((w) => w.address));
}

/**
 * The Solana address trades are built for and signed by.
 *
 *   • nothing picked → the Sigma wallet;
 *   • a Privy wallet → itself, while Privy lists it (until then, the Sigma
 *     wallet rather than a payer nothing can sign for);
 *   • Phantom or Backpack → itself; its signer checks, at signing time, that
 *     the extension is on that account.
 */
export function resolveTradingSolana(
  active: ActiveWallet | undefined,
  sigmaAddress: string | null,
  privySolana: ReadonlySet<string>
): string | null {
  if (!active) return sigmaAddress;
  if (active.kind === "sigma") return privySolana.has(active.address) ? active.address : sigmaAddress;
  return active.address;
}

/** The trading Solana address, from inside a hook that already holds the
 *  Sigma wallet (useSigma, useSigmaDex): no second useSigmaWallet() mount. */
export function useTradingSolanaAddress(sigmaAddress: string | null): {
  address: string | null;
  /** The linked app asked to sign, or null for a Privy wallet. */
  external: ExternalWalletKind | null;
} {
  const active = useActiveWallets().solana;
  const { linkedWallets } = usePrivySnapshot();
  const privySolana = useMemo(() => solanaAddresses(linkedWallets), [linkedWallets]);
  const address = resolveTradingSolana(active, sigmaAddress, privySolana);
  const external =
    active && active.kind !== "sigma" && address === active.address ? active.kind : null;
  return { address, external };
}

/**
 * The EVM address token trades are built for and sent from: an active
 * MetaMask, else the Sigma (Privy embedded) EVM wallet.
 */
export function useTradingEvmAddress(): {
  address: string | null;
  external: ExternalWalletKind | null;
} {
  const active = useActiveWallets().ethereum;
  const { linkedWallets } = usePrivySnapshot();
  const embedded = findEmbeddedWallet(linkedWallets, "ethereum")?.address ?? null;
  if (active?.kind === "metamask") return { address: active.address, external: "metamask" };
  if (active?.kind === "sigma") {
    const live = linkedWallets.some(
      (w) => w.chainType === "ethereum" && w.address.toLowerCase() === active.address.toLowerCase()
    );
    return { address: live ? active.address : embedded, external: null };
  }
  return { address: embedded, external: null };
}

/**
 * useSigmaWallet()'s shape for the TRADE views: the same object when the Sigma
 * wallet is the one trading, otherwise the trading wallet's address and its
 * own SOL and USDC balances. A drop-in for the views that show a balance and a
 * position next to a Buy button, so the figures always belong to the wallet
 * that will sign.
 */
export function useTradingSolanaWallet(): SigmaWallet {
  const sigma = useSigmaWallet();
  const { address, external } = useTradingSolanaAddress(sigma.address);
  const differs = !!address && address !== sigma.address;

  const [balances, setBalances] = useState<{
    address: string;
    solBalance: number | null;
    usdcBalance: number | null;
  } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!differs || !address) return;
    const mine = ++seq.current;
    const { solBalance, usdcBalance } = await fetchSigmaWalletBalances(address);
    if (mine === seq.current) setBalances({ address, solBalance, usdcBalance });
  }, [differs, address]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!differs) return sigma;
  const own = balances && balances.address === address ? balances : null;
  return {
    ...sigma,
    ready: true,
    hasEmbeddedWallet: sigma.hasEmbeddedWallet,
    address,
    addressSource: sigma.addressSource,
    // A linked wallet signs in its own app; a Privy wallet through the bridge.
    canSign: external ? true : sigma.canSign,
    solBalance: own?.solBalance ?? null,
    usdcBalance: own?.usdcBalance ?? null,
    refresh: load,
  };
}
