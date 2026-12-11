"use client";

// Which engine buys a registry stock, and from which balance.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE TRADING WALLET DECIDES
// ══════════════════════════════════════════════════════════════════════════
// The person picks the wallet that trades (lib/wallet/activeWallet.ts). For a
// stock that means:
//   • a Sigma wallet (any Privy wallet) — the USD balance, through the intent
//     rail (src/lib/stocks/useStockBuy.ts), unchanged;
//   • a linked Phantom or Backpack — that wallet's OWN USDC: it signs its own
//     buy, pays its own SOL, the stock lands in it, and Sigma's fee rides in
//     the same transaction (lib/wallet/linkedStockOrder.ts →
//     /api/wallets/linked-buy; founder 2026-12-11: "own funds, external wallet
//     pays its own USDC and gas, fee collected on-chain in the same
//     transaction").
// The engine and the balance beside it follow the same rule, so the ticket's
// Balance and MAX always belong to the wallet that pays.
//
// The ledger rail itself never learns about linked wallets (verify-wallet-link
// pins src/lib/stocks, src/lib/execution and the intents routes free of
// activeWallet / externalWallets): this module chooses between two engines
// that share one shape (StockBuyEngine), so the dock and the ticket swap one
// hook each and nothing else.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  STOCK_LEDGER_MOVED,
  useStockBuy,
  type StockBuyEngine,
  type StockBuyOutcome,
  type StockLateOutcome,
  type StockPreview,
} from "@/lib/stocks/useStockBuy";
import {
  useLedgerBalance,
  type LedgerBalance,
  type LedgerBalanceState,
} from "@/lib/ledger/useLedgerBalance";
import { notifyPortfolioChanged } from "@/lib/portfolio/refresh";
import type { StockToken } from "@/lib/stocks/spotEquities";
import { getActiveWallets, useActiveWallets } from "@/lib/wallet/activeWallet";
import {
  buyLinkedStock,
  linkedSolana,
  previewLinkedStock,
  readLinkedUsdc,
} from "@/lib/wallet/linkedStockOrder";

/** The ticket's balance (whichever one it shows) and every open portfolio. */
function moved() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(STOCK_LEDGER_MOVED));
  notifyPortfolioChanged();
}

function walletChanged(stock: StockToken) {
  return {
    code: "WALLET_CHANGED",
    detail: `The trading wallet changed. Nothing was charged — tap again to buy ${stock.symbol}.`,
  };
}

/** A linked wallet's own stock buy, in the intent rail engine's shape. The
 *  wallet is read when the order is placed, never from an earlier render. */
export function useLinkedStockBuy(): StockBuyEngine {
  const preview = useCallback(
    async (stock: StockToken, amountUsd: number, slippagePct: number): Promise<StockPreview> => {
      const linked = linkedSolana(getActiveWallets().solana);
      if (!linked) return { ok: false, ...walletChanged(stock) };
      return previewLinkedStock(linked, stock, amountUsd, slippagePct);
    },
    []
  );
  const buy = useCallback(
    async (
      stock: StockToken,
      amountUsd: number,
      slippagePct: number,
      opts?: { onLate?: (outcome: StockLateOutcome) => void; expectTotalMicroUsd?: bigint }
    ): Promise<StockBuyOutcome> => {
      const linked = linkedSolana(getActiveWallets().solana);
      if (!linked) return { ok: false, ...walletChanged(stock), prelock: true };
      return buyLinkedStock(linked, stock, amountUsd, slippagePct, opts, { moved });
    },
    []
  );
  return useMemo(() => ({ preview, buy }), [preview, buy]);
}

/** The linked wallet's own mainnet USDC, in the USD balance's shape (nothing
 *  pending or locked: Sigma holds none of it). Inert for a null address. */
function useLinkedUsdcBalance(address: string | null): LedgerBalanceState {
  const [balance, setBalance] = useState<LedgerBalance | null>(null);
  const [loading, setLoading] = useState(!!address);
  const [error, setError] = useState<string | null>(null);
  // A reply for a wallet the person has since switched away from is dropped.
  const current = useRef(address);
  current.current = address;

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      const micro = await readLinkedUsdc(address);
      if (current.current !== address) return;
      setBalance({ available: micro, pending: 0n, locked: 0n });
      setError(null);
    } catch (e) {
      if (current.current !== address) return;
      // Never a confident $0 for an unknown.
      setBalance(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current.current === address) setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    if (!address) {
      setBalance(null);
      setError(null);
      setLoading(false);
      return;
    }
    setBalance(null);
    setLoading(true);
    void refresh();
  }, [address, refresh]);

  return { balance, loading, error, refresh };
}

/** The engine that buys a stock for the current trading wallet. */
export function useStockBuyEngine(): StockBuyEngine {
  const ledger = useStockBuy();
  const own = useLinkedStockBuy();
  const linked = linkedSolana(useActiveWallets().solana);
  return linked ? own : ledger;
}

/** The balance that pays for a stock: the USD balance, or the linked wallet's
 *  own USDC. `enabled: false` keeps both reads inert. */
export function useStockBalance(opts: { enabled: boolean }): LedgerBalanceState {
  const linked = linkedSolana(useActiveWallets().solana);
  const ledger = useLedgerBalance({ enabled: opts.enabled && !linked });
  const own = useLinkedUsdcBalance(opts.enabled && linked ? linked.address : null);
  return linked ? own : ledger;
}
