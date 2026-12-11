// useSigmaWallet — the canonical hook the rest of the app calls to
// read the user's embedded wallet snapshot + invoke wallet actions
// (fund, import, refresh).
//
// This wraps the underlying Privy SDK so:
//   1. UI components don't have to know about Privy specifics.
//   2. We can swap providers later without touching the call sites.
//   3. The hook still works (returning a "not ready" snapshot) when
//      Privy isn't configured yet — keeps the demo build green.
//
// The SDK itself is NOT imported here: `PrivySdkHost` (lazily imported by
// `PrivyAppProvider` on mount) mirrors Privy state into a context this
// hook reads via `usePrivySnapshot()`, so importing this module costs no
// bundle weight beyond the snapshot plumbing.
//
// Address resolution order (why there are two sources)
// ----------------------------------------------------
// Sigma authenticates with Supabase; nothing ever calls Privy's login(),
// so `usePrivy().authenticated` never flips and Privy's own wallet list
// stays empty for a normal signed-in user. See the long comment in
// PrivyAppProvider.tsx. Consequently:
//
//   1. A live Privy wallet, when one exists — the only source that can
//      SIGN (`canSign: true`).
//   2. Otherwise the address stored on the user's row (embedded first,
//      then the legacy external wallet), read once per page load by
//      PrivyAppProvider. This resolves on mount with no user action —
//      which is the whole point — but it is display-only.
//
// Why "Sigma Wallet" + "Privy wallet" are the same thing
// ------------------------------------------------------
// The user-facing label is "Sigma Wallet" (or "Primary Wallet"). The
// underlying implementation is a Privy embedded wallet on Solana.
// Calling it Sigma Wallet in the UI keeps the experience consistent
// with Pump.fun's framing — "invisible crypto" — and means we can
// swap Privy out later without breaking anyone's mental model.

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchSigmaWalletBalances,
} from "@/lib/privy/balances";
import {
  noteEmbeddedWalletBackfilled,
  usePrivyMounted,
  usePrivySdkStatus,
  usePrivySnapshot,
  useSigmaSessionWallet,
  type PrivyWalletEntry,
} from "@/lib/privy/PrivyAppProvider";
import type { SigmaWallet } from "@/lib/privy/types";
import { isValidSolana } from "@/lib/wallets";
import type { PrivyChainType, SigmaChain } from "@/lib/wallets/chains";
import { isValidAddressFor } from "@/lib/wallets/chains";
import { findDisplayWallet } from "@/lib/privy/selectWallet";
import { toast } from "@/lib/ui/toast";
import { openWalletConnect } from "@/components/wallet/walletConnect";

/**
 * Addresses the PATCH /api/me embedded-wallet backfill has already been sent
 * for, this page load. Shared by every useSigmaWallet() instance on purpose
 * (see the backfill effect).
 */
const backfillAttempted = new Set<string>();
/**
 * Addresses whose backfill already hit one 5xx/network failure. The first
 * such failure releases the guard for exactly one more try; a second keeps
 * it, so a persistent 5xx cannot turn into a storm across instances.
 */
const backfillRetried = new Set<string>();
function releaseBackfillOnce(address: string) {
  if (backfillRetried.has(address)) return;
  backfillRetried.add(address);
  backfillAttempted.delete(address);
}

/**
 * A fundWallet that cannot open anything: the SDK chunk is not loaded (or
 * failed), or Privy is not ready, so the snapshot's fundWallet is a no-op
 * stub. tryFundWallet checks membership so Deposit falls back to the
 * funding sheet's address instead of "succeeding" silently.
 */
const INERT_FUND_WALLET = async () => {};

/**
 * Both "connect" actions open Sigma's wallet modal (Phantom, Backpack,
 * MetaMask, and the account's own wallets). They used to call Privy's
 * importWallet() with no key and its bare connectWallet(): the first threw
 * inside Privy once the SDK had loaded (e2e F5) and resolved as a stub before
 * it had, and the second connected a wallet nothing recorded. Linking in the
 * modal needs no Privy chunk, so these work before Privy is ready too.
 */
const OPEN_WALLET_MODAL = async () => {
  await openWalletConnect();
};

const NOT_READY: SigmaWallet = {
  ready: false,
  hasEmbeddedWallet: false,
  address: null,
  addressSource: null,
  canSign: false,
  usdcBalance: null,
  solBalance: null,
  fundWallet: INERT_FUND_WALLET,
  importExternalWallet: OPEN_WALLET_MODAL,
  connectViaWalletConnect: OPEN_WALLET_MODAL,
  refresh: async () => {},
};

/**
 * Read the user's Sigma Wallet snapshot. Always safe to call from any
 * client component; returns `{ ready: false, ... }` when:
 *   - NEXT_PUBLIC_PRIVY_APP_ID isn't set
 *   - the user isn't signed in yet
 *   - Privy is still bootstrapping (or its lazy chunk is still loading)
 */
/**
 * The signed-in user's Sigma wallet for a given chain.
 *
 * The `chain` argument is OPTIONAL and defaults to "solana", so every existing
 * call site — ~127 references across 58 files — keeps compiling and keeps its
 * exact previous behaviour. Only new multi-chain code passes an argument.
 *
 * The balance fields (`usdcBalance`, `solBalance`) and the /api/me fallback are
 * Solana-only and stay that way: they read Solana RPC directly. For a non-Solana
 * chain they are null, and `addressSource` is "privy" or null but never
 * "profile". Widening them is the balance layer's job, not this hook's.
 */
export function useSigmaWallet(chain: SigmaChain = "solana"): SigmaWallet {
  const mounted = usePrivyMounted();
  const sdkStatus = usePrivySdkStatus();
  const session = useSigmaSessionWallet();
  const {
    ready: privyReady,
    user,
    wallets,
    linkedWallets,
    fundWallet: privyFundWallet,
  } = usePrivySnapshot();

  // Resolve the live Privy wallet for THIS chain.
  //
  // ── WHY THIS IS CHAIN-SCOPED NOW ──
  // The previous predicate was:
  //     wallets.find(w => w.walletClientType === "privy" && (w.type === "solana" || !w.type))
  // against the root `useWallets()` list. That list is EVM-ONLY in v3, and
  // `ConnectedWallet` has no `type` field at all — so `!w.type` was always
  // true. It was harmless only because EVM provisioning was switched off and
  // the list was permanently empty. The moment `embeddedWallets.ethereum` is
  // enabled (it now is), that predicate selects the 0x wallet as "the embedded
  // Solana wallet". The isValidSolana guard downstream stops it corrupting the
  // column, but the user's real Solana address would never be linked at all.
  //
  // So: addresses come from `linkedWallets`, which carries an explicit
  // chainType per wallet, and we filter on it. Embedded wins over connected,
  // matching the old precedence.
  const privyWallet = useMemo<PrivyWalletEntry | null>(() => {
    if (!mounted || !privyReady) return null;

    const wantSolana = chain === "solana";
    const wantChainType: PrivyChainType = wantSolana ? "solana" : "ethereum";
    // ONE selector, shared with the launch path — see selectWallet.ts. This
    // precedence was right here and inline, and the EVM launch path had its own
    // `find(chainType === "ethereum")` that got it wrong.
    //
    // The display fallback stays: showing the user their connected MetaMask is
    // not a lie. Choosing it as a SIGNER for an immutable on-chain identity is,
    // which is why findEmbeddedWallet has no fallback of its own.
    const embedded = findDisplayWallet(linkedWallets, wantChainType);
    if (!embedded) return null;

    // Attach a signer object if the SDK is holding one for this address.
    // Today `wallets` is EVM-only, so this resolves for EVM and is null for
    // Solana — Solana signing arrives with the execution layer, which needs
    // the `/solana` subpath and therefore `npm i @solana-program/memo`.
    const signer = wallets.find(
      (w) => w.address.toLowerCase() === embedded.address.toLowerCase()
    );
    return {
      ...(signer ?? {}),
      address: embedded.address,
      walletClientType: embedded.walletClientType,
      chainType: embedded.chainType,
    };
  }, [mounted, privyReady, linkedWallets, wallets, chain]);

  const privyAddress = privyWallet?.address ?? null;
  // The /api/me fallback mirrors User.embeddedWalletAddress, which is a SOLANA
  // column. Never let it answer for an EVM chain — that would hand a Base
  // caller a base58 address.
  const sessionAddress = chain === "solana" ? session.address : null;
  const address = privyAddress ?? sessionAddress;
  const addressSource: "privy" | "profile" | null = privyAddress
    ? "privy"
    : sessionAddress
      ? "profile"
      : null;
  const canSign =
    !!privyWallet && typeof privyWallet.signTransaction === "function";

  // Balances — null while loading, refreshed via the `refresh` action.
  const [usdcBalance, setUsdcBalance] = useState<number | null>(null);
  const [solBalance, setSolBalance] = useState<number | null>(null);

  // Guards against a slow RPC for a stale address landing after a newer
  // one (address changes exactly when Privy hands us the real wallet, so
  // the two fetches genuinely overlap).
  const balanceSeqRef = useRef(0);

  const loadBalances = useCallback(async () => {
    const seq = ++balanceSeqRef.current;
    if (!address) {
      setUsdcBalance(null);
      setSolBalance(null);
      return;
    }
    const { usdcBalance: u, solBalance: s } =
      await fetchSigmaWalletBalances(address);
    if (seq !== balanceSeqRef.current) return;
    setUsdcBalance(u);
    setSolBalance(s);
  }, [address]);

  // Initial fetch + refetch when the address changes (which happens
  // exactly once for most users — at the moment the stored address, or
  // Privy's own wallet, first resolves).
  useEffect(() => {
    void loadBalances();
  }, [loadBalances]);

  /**
   * BACK-FILL: Privy has an embedded wallet but the profile row does not.
   *
   * `embeddedWalletAddress` had exactly one writer — the signup bootstrap
   * call — and no repair anywhere. When Privy provisions the wallet more
   * slowly than that call, the column stays null permanently, and nothing
   * ever notices: `points.ts` builds `tradeWallets` from
   * [embeddedWalletAddress, walletAddress], so an empty pair means the
   * account earns ZERO trading diamonds forever, silently, and it drops out
   * of every wallet-to-user lookup (bounty payouts, super chats, whitelist
   * checks, referral attribution).
   *
   * Deliberately narrow — this repairs, it never reassigns:
   *   • only when the server ANSWERED and reported no address
   *     (`status === "resolved" && !session.address`), never on
   *     idle/loading/no-session/error, so a failed lookup cannot be
   *     mistaken for an empty column;
   *   • only when Privy actually has an address;
   *   • one attempt per address per page load, plus at most one retry
   *     after a 5xx or network failure (shared across all instances).
   * PATCH /api/me re-validates the address server-side and answers 409 on a
   * unique collision, so the worst case is a no-op.
   */
  // Separate from backfillAttempted so a rejected address is warned about once,
  // not once per render, and never blocks a later valid one.
  const rejectedAddrRef = useRef<string | null>(null);
  useEffect(() => {
    // Solana only: this PATCH writes User.embeddedWalletAddress. Multi-chain
    // addresses are persisted by POST /api/wallets/link instead.
    if (chain !== "solana") return;
    if (!privyAddress) return;
    if (session.status !== "resolved" || session.address) return;
    // MODULE-level, not a ref: useSigmaWallet is mounted by dozens of
    // components, and a per-instance ref let every one of them PATCH the same
    // address — 414 400s (WALLET_NOT_ATTESTED) in one /streams load (e2e F6).
    if (backfillAttempted.has(privyAddress)) return;
    // embeddedWalletAddress is validated as Solana base58 server-side, so
    // posting anything else is a guaranteed 400. Privy hands out EVM
    // wallets too, and when its Solana config was mis-nested it handed out
    // ONLY an EVM wallet — every backfill then failed as
    // 400 INVALID_BODY and was swallowed by the catch below, so accounts
    // stayed walletless with nothing in any log to say why. Refuse the
    // write here and say so, rather than retry a request that cannot work.
    if (!isValidSolana(privyAddress)) {
      if (rejectedAddrRef.current !== privyAddress) {
        rejectedAddrRef.current = privyAddress;
        console.warn(
          "[sigma-wallet] Privy returned a non-Solana address; not linking it. " +
            "Check embeddedWallets.solana.createOnLogin in PrivySdkHost.",
          { length: privyAddress.length, prefix: privyAddress.slice(0, 4) }
        );
      }
      return;
    }
    backfillAttempted.add(privyAddress);
    void fetch("/api/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ embeddedWalletAddress: privyAddress }),
    })
      .then(async (res) => {
        // No unmount bail-out: only one instance ever sends this, so the
        // success note must land even if that component has gone.
        if (!res.ok) {
          // Previously a silent `return`. A rejected link is the difference
          // between an account that earns diamonds and one that silently
          // does not, so it belongs in the console.
          const body = await res.text().catch(() => "");
          console.warn(
            `[sigma-wallet] linking the embedded wallet failed (${res.status})`,
            body.slice(0, 200)
          );
          // A 4xx (WALLET_NOT_ATTESTED until /api/wallets/link succeeds,
          // 409 on a collision) is NOT retried this page load — retrying is
          // exactly the storm. A 5xx may be transient: allow ONE later try
          // (releaseBackfillOnce), never more.
          if (res.status >= 500) releaseBackfillOnce(privyAddress);
          return;
        }
        noteEmbeddedWalletBackfilled(privyAddress);
      })
      .catch(() => {
        // Never block a wallet surface on the repair; one more try is
        // allowed this load (releaseBackfillOnce), then the next page load
        // retries, and the address is still usable from Privy meanwhile.
        releaseBackfillOnce(privyAddress);
      });
  }, [chain, privyAddress, session.status, session.address]);

  // Privy not configured at all. The stored profile address is still the
  // user's wallet, so keep serving it (display-only, no actions) rather
  // than blanking every wallet surface in the app.
  if (!mounted) {
    return {
      ...NOT_READY,
      ready: session.status !== "idle" && session.status !== "loading",
      hasEmbeddedWallet: !!session.address,
      address: session.address,
      addressSource: session.address ? "profile" : null,
      usdcBalance,
      solBalance,
      refresh: loadBalances,
    };
  }

  // "Settled", not "Privy booted". Privy staying un-ready forever (chunk
  // dead, or simply never logged in) must not leave every wallet surface
  // spinning — once we have an answer, say so.
  const ready =
    privyReady ||
    sdkStatus === "failed" ||
    !!address ||
    session.status === "no-session" ||
    session.status === "resolved" ||
    session.status === "error";

  return {
    ready,
    hasEmbeddedWallet: !!address,
    address,
    addressSource,
    canSign,
    usdcBalance,
    solBalance,
    // Until the SDK has loaded and Privy is ready, the snapshot's fundWallet
    // is the provider's no-op stub; hand out the marked inert one instead.
    fundWallet: !privyReady || sdkStatus !== "loaded" ? INERT_FUND_WALLET : async () => {
      if (!address) {
        // Privy's on-ramp needs a destination, so there is genuinely nothing
        // to open here — but the bare `return` used to make this the quietest
        // failure in the app: every Deposit tile (SigmaTopBar, PortfolioView,
        // PortfolioPanel, PrimaryWalletCard, SuperChatModal, TradeViewV2)
        // fires `void wallet.fundWallet()`, so a walletless viewer clicked
        // Deposit and got no modal, no toast, no console line — sometimes with
        // the wallet panel closing itself on the way out.
        //
        // NOTE: this warn only makes the dead click TRACEABLE. The user-facing
        // repair belongs at the call sites (gate the tile on `wallet.address`
        // and show the "Wallet not connected" affordance the Withdraw tile
        // already has); the `Promise<void>` contract in privy/types.ts gives
        // this function no way to report the refusal back to them.
        console.warn(
          "[sigma-wallet] fundWallet: no wallet address resolved — nothing to fund. " +
            "Gate the Deposit control on `wallet.address` instead of calling this."
        );
        return;
      }
      await privyFundWallet(address);
      await loadBalances();
    },
    importExternalWallet: OPEN_WALLET_MODAL,
    connectViaWalletConnect: OPEN_WALLET_MODAL,
    refresh: loadBalances,
  };
}

/**
 * Open Privy's Solana on-ramp for this wallet, never throwing.
 *
 * Every Deposit / Fund control used to fire `void wallet.fundWallet()`, and
 * when the on-ramp refused ("Wallet funding is not enabled", or no address)
 * the rejection was uncaught and the click did nothing visible (e2e F2/F4).
 * Returns true when the on-ramp opened; false after toasting, so the caller
 * can fall back to the funding sheet's address (features/perps/FundsSheet).
 */
export async function tryFundWallet(wallet: SigmaWallet): Promise<boolean> {
  if (!wallet.address) return false;
  // SDK not loaded / Privy not ready: nothing can open, so fall back quietly.
  if (wallet.fundWallet === INERT_FUND_WALLET) return false;
  try {
    await wallet.fundWallet();
    return true;
  } catch (err) {
    console.warn("[sigma-wallet] fundWallet failed", err);
    toast("Card top-up isn't available right now. Send SOL or USDC to your address instead.");
    return false;
  }
}
