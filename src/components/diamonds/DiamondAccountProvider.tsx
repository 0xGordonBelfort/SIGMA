"use client";

// Shared "diamond account" state for the Marketplace surfaces — the viewer's SOL
// balance and the set of listings they own this session. It lives in the diamonds
// route LAYOUT so the state persists across navigation between the grid (/diamonds)
// and a listing detail (/diamonds/[id]): buying on either surface debits the SAME
// SOL balance and marks the SAME piece owned, so the buy experience is consistent
// everywhere.
//
// Two balance sources, picked by `onchainLive` (true only when the grid is the REAL
// on-chain market, so a buy settles in real SOL — see getDiamondMarketData):
//   • Demo (onchainLive=false): a local play-money balance seeded from demo data,
//     debited per purchase. A full reload reseeds.
//   • On-chain (onchainLive=true): the CONNECTED WALLET'S REAL SOL balance, read
//     straight from the chain (getBalance) and refreshed after every real
//     settlement — so the buy modal shows actual spendable SOL against the actual
//     listing price.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import type { DiamondBundleVM } from "@/lib/diamonds/types";
import { DIAMONDS_TREASURY } from "@/lib/diamonds/onchain/config";
import { fetchBuyArgs } from "@/lib/diamonds/onchain/buyArgs";
import { useDiamondSettlement } from "@/lib/diamonds/onchain/useDiamondSettlement";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";

// Same RPC the settlement actions sign+send against, so the balance we DISPLAY and
// the balance the buy actually debits come from the one cluster/endpoint. The
// network-aware SOLANA_RPC_URL (env override, else the active cluster), never a
// pinned devnet URL — a mainnet build without the env var read devnet balances.
const BALANCE_RPC_URL = SOLANA_RPC_URL;

// A small SOL cushion above the listing price so we only OFFER a real buy the wallet
// can also cover the network (signature + compute) fees for — the buyer is the fee
// payer, so a wallet funded to EXACTLY the price would pass the gate yet fail
// preflight. Negligible against real listing prices; never applied in demo mode.
const FEE_HEADROOM_SOL = 0.001;

/** The balance a SPECIFIC purchase will draw on — keyed on how that bundle settles,
 *  so display, the affordability gate, and the actual debit are always the same
 *  quantity (a real cNFT under a live market → wallet SOL; anything else → demo). */
export type DiamondSpend = {
  /** Balance the buy will debit. 0 while a real balance is loading / no wallet. */
  solBalance: number;
  /** A wallet is connected (real settlement) — always true for a demo bundle. */
  walletConnected: boolean;
  /** The real balance is still loading — show "checking…", not a misleading 0. */
  balanceLoading: boolean;
  /** Extra SOL above the price for network fees (real buys); 0 for a demo bundle. */
  feeBufferSol: number;
};

type DiamondAccount = {
  /** The connected wallet's spendable SOL for the header chip — the real on-chain
   *  balance when the market is live, else the demo play-money balance. 0 while an
   *  on-chain balance is still loading / no wallet (read `balanceLoading` /
   *  `walletConnected` to tell those apart). For a specific purchase, use
   *  `spendFor(bundle)` instead — a demo bundle can still appear under a live grid. */
  solBalance: number;
  /** Wallet-level: a wallet is connected (address published by the bridge). Always
   *  true in demo mode. */
  walletConnected: boolean;
  /** Wallet-level: a wallet is connected but its real balance hasn't loaded yet. */
  balanceLoading: boolean;
  /** True when the viewer holds this piece: bought or won this session, OR it is
   *  their OWN on-chain listing (pass the bundle's seller wallet). The settlement
   *  program refuses a buyer who is the seller, so an own listing must never be
   *  offered as a Buy. */
  isOwned: (id: string, sellerWallet?: string | null) => boolean;
  /** Mark an asset owned by this viewer — e.g. a diamond just WON in the Vault and
   *  delivered to their wallet — so it reads as theirs across the Marketplace surfaces
   *  immediately (before DAS re-indexes the transfer). */
  addOwned: (id: string) => void;
  /** The balance + states a buy of THIS bundle will use (see DiamondSpend). */
  spendFor: (bundle: DiamondBundleVM) => DiamondSpend;
  /** Settle a purchase. On-chain (real SOL + cNFT transfer) when the market is live
   *  and the bundle is a real cNFT; otherwise the demo debit. RESOLVING MEANS THE
   *  PIECE IS OWNED — every other outcome rejects (already owned, unaffordable when
   *  the balance is known, or an on-chain failure) so the caller/modal surfaces it
   *  instead of showing a purchase that never happened. */
  buy: (bundle: DiamondBundleVM) => Promise<void>;
};

/** A real on-chain bundle carries the cNFT asset id as its `id` (a base58 pubkey);
 *  demo bundles use ids like "d1". */
function isLikelyAssetPubkey(id: string): boolean {
  try {
    return new PublicKey(id).toBytes().length === 32;
  } catch {
    return false;
  }
}

/** The connected wallet's address, published imperatively by <SigmaWalletBridge/>
 *  onto the runtime global. Read it (don't import Privy/useSigma) to keep the
 *  diamonds layer self-contained. */
function readWalletAddress(): string | null {
  if (typeof globalThis === "undefined") return null;
  return (
    (globalThis as { __sigmaWalletSigner__?: { address?: string } | null })
      .__sigmaWalletSigner__?.address ?? null
  );
}

const DiamondAccountContext = createContext<DiamondAccount | null>(null);

export function DiamondAccountProvider({
  initialSolBalance,
  onchainLive,
  children,
}: {
  initialSolBalance: number;
  /** The grid is the real on-chain market → settle in real wallet SOL. */
  onchainLive: boolean;
  children: ReactNode;
}) {
  const settlement = useDiamondSettlement();

  // ── Demo balance (onchainLive=false): local play money, debited per purchase. ──
  const [demoBalance, setDemoBalance] = useState(initialSolBalance);

  // ── Real balance (onchainLive=true): the connected wallet's on-chain SOL. null until
  //    the first fetch resolves (or when no wallet is connected). ──
  const connection = useMemo(
    () => (onchainLive ? new Connection(BALANCE_RPC_URL, "confirmed") : null),
    [onchainLive]
  );
  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [realBalance, setRealBalance] = useState<number | null>(null);
  const [owned, setOwned] = useState<Set<string>>(() => new Set());

  // Re-read the wallet's real SOL from chain. Reads the live address each call so
  // it stays correct across reconnects; a transient RPC error keeps the last known
  // value rather than blanking it.
  const refreshBalance = useCallback(async () => {
    const addr = readWalletAddress();
    if (!connection || !addr) {
      setRealBalance(null);
      return;
    }
    try {
      const lamports = await connection.getBalance(new PublicKey(addr), "confirmed");
      setRealBalance(lamports / LAMPORTS_PER_SOL);
    } catch {
      // Transient RPC hiccup — leave the previous balance in place.
    }
  }, [connection]);

  // Poll for the connected wallet address. The bridge publishes it imperatively
  // (no event to subscribe to), so a light poll picks up connect/disconnect.
  // Hidden-tab ticks are skipped (house poller rule) — the first tick after
  // refocus catches any reconnect that happened while backgrounded.
  useEffect(() => {
    if (!onchainLive) return;
    setWalletAddr(readWalletAddress());
    const id = setInterval(() => {
      if (!document.hidden) setWalletAddr(readWalletAddress());
    }, 2000);
    return () => clearInterval(id);
  }, [onchainLive]);

  // Whenever the connected wallet changes, fetch its balance; keep it fresh on a
  // slow interval so externally-funded SOL shows up without a reload. Hidden-tab
  // ticks skip the RPC round-trip entirely.
  useEffect(() => {
    if (!onchainLive) return;
    void refreshBalance();
    if (!walletAddr) return;
    const id = setInterval(() => {
      if (!document.hidden) void refreshBalance();
    }, 30000);
    return () => clearInterval(id);
  }, [onchainLive, walletAddr, refreshBalance]);

  // Wallet-level balance for the header chip (the whole connected wallet).
  const solBalance = onchainLive ? realBalance ?? 0 : demoBalance;
  const walletConnected = onchainLive ? walletAddr !== null : true;
  const balanceLoading = onchainLive && walletAddr !== null && realBalance === null;

  // The viewer's own listing reads as owned: the program refuses buyer == seller
  // ("Buyer cannot be the seller"), so offering Buy would only surface a raw
  // on-chain error. Only meaningful for the live market — demo sellers are
  // fixture personas, never the viewer's wallet.
  const isOwnListing = useCallback(
    (sellerWallet?: string | null) =>
      onchainLive && !!walletAddr && !!sellerWallet && sellerWallet === walletAddr,
    [onchainLive, walletAddr]
  );
  const isOwned = useCallback(
    (id: string, sellerWallet?: string | null) => owned.has(id) || isOwnListing(sellerWallet),
    [owned, isOwnListing]
  );
  const addOwned = useCallback((id: string) => setOwned((prev) => new Set(prev).add(id)), []);

  // The balance + states a buy of THIS bundle draws on. Keyed on the SAME predicate
  // buy() routes by — a real cNFT under a live market settles in wallet SOL; anything
  // else (a demo bundle, incl. the detail page's demo fallback under a live grid)
  // settles in the demo balance — so display, gate, and debit can never diverge.
  const spendFor = useCallback(
    (bundle: DiamondBundleVM): DiamondSpend => {
      if (onchainLive && isLikelyAssetPubkey(bundle.id)) {
        return {
          solBalance: realBalance ?? 0,
          walletConnected: walletAddr !== null,
          balanceLoading: walletAddr !== null && realBalance === null,
          feeBufferSol: FEE_HEADROOM_SOL,
        };
      }
      return { solBalance: demoBalance, walletConnected: true, balanceLoading: false, feeBufferSol: 0 };
    },
    [onchainLive, realBalance, walletAddr, demoBalance]
  );

  const buy = useCallback(
    async (bundle: DiamondBundleVM) => {
      // Every guard below THROWS rather than returning: the buy surfaces treat a
      // resolved promise as "purchased" and flip to the success state, so a silent
      // no-op here would report a purchase that moved no SOL and granted nothing.
      // Consumers all gate their confirm button on spendFor()/isOwned(), so these
      // are unreachable in practice — they exist so a new consumer that forgets the
      // gate fails loudly instead of lying to the buyer.
      if (owned.has(bundle.id)) throw new Error("This collectible is already in your collection.");
      if (onchainLive && bundle.seller.wallet && bundle.seller.wallet === readWalletAddress())
        throw new Error("This is your own listing — cancel it from My Listings instead.");

      // On-chain settlement: real SOL 90/10 split + cNFT transferV2, only when the
      // market is live AND this is a real cNFT bundle. We block on affordability only
      // when the real balance is known (price + fee headroom) — otherwise the program
      // is the source of truth. Throws (caught by the modal) on wallet/RPC/program
      // errors; nothing is marked owned unless it confirms. The post-trade balance is
      // then re-read from chain.
      if (onchainLive && isLikelyAssetPubkey(bundle.id)) {
        if (!DIAMONDS_TREASURY) throw new Error("Diamonds treasury is not configured");
        if (realBalance !== null && realBalance < bundle.priceSol + FEE_HEADROOM_SOL)
          throw new Error("Not enough funds to cover this purchase and the network fee.");
        const { seller, cnft, transferArgs } = await fetchBuyArgs(bundle.id);
        await settlement.buyDiamond({
          assetId: new PublicKey(bundle.id),
          maxPriceLamports: BigInt(Math.round(bundle.priceSol * LAMPORTS_PER_SOL)),
          seller,
          treasury: new PublicKey(DIAMONDS_TREASURY),
          cnft,
          transferArgs,
        });
        setOwned((prev) => new Set(prev).add(bundle.id));
        void refreshBalance();
        return;
      }

      // Demo path — local debit + mark owned (gated on the play-money balance).
      if (demoBalance < bundle.priceSol) throw new Error("Not enough funds to cover this purchase.");
      setDemoBalance((s) => s - bundle.priceSol);
      setOwned((prev) => new Set(prev).add(bundle.id));
    },
    [owned, onchainLive, realBalance, demoBalance, settlement, refreshBalance]
  );

  const value = useMemo<DiamondAccount>(
    () => ({ solBalance, walletConnected, balanceLoading, isOwned, addOwned, spendFor, buy }),
    [solBalance, walletConnected, balanceLoading, isOwned, addOwned, spendFor, buy]
  );

  return <DiamondAccountContext.Provider value={value}>{children}</DiamondAccountContext.Provider>;
}

export function useDiamondAccount(): DiamondAccount {
  const ctx = useContext(DiamondAccountContext);
  if (!ctx) throw new Error("useDiamondAccount must be used within a DiamondAccountProvider");
  return ctx;
}
