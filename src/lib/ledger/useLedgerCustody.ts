"use client";

// Where the USD balance actually sits, per chain.
//
// Only the WITHDRAWAL needs this. Everywhere else the balance is deliberately
// one chain-free number — that is the product. But a withdrawal spends the
// stablecoin on ONE chain and there is no automatic rebalancing, so the picker
// has to show what is really available on each rather than let the user guess
// and be refused.

import { useCallback, useEffect, useState } from "react";
import type { SigmaChain } from "@/lib/wallets/chains";

export type ChainCustody = {
  chain: SigmaChain;
  label: string;
  caip2: string;
  /** NOT always "USDC": Robinhood is USDG, BNB is Binance-Peg. */
  assetSymbol: string;
  /** NOT always 6: BNB's Binance-Peg USDC is 18. */
  assetDecimals: number;
  /** False for Binance-Peg and USDG — independent depeg risk. */
  canonical: boolean;
  walletCount: number;
  /** null when unknown — NO_WALLET or an unreadable RPC. Never treat as 0. */
  available: bigint | null;
  error: string | null;
};

export type LedgerCustodyState = {
  chains: ChainCustody[] | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

export function useLedgerCustody(enabled = true): LedgerCustodyState {
  const [chains, setChains] = useState<ChainCustody[] | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/ledger/custody", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        setError(res.status === 401 ? null : `CUSTODY_FAILED_${res.status}`);
        setChains(null);
        return;
      }
      const j = (await res.json()) as {
        chains: Array<Omit<ChainCustody, "available"> & { availableMicroUsd: string | null }>;
      };
      setChains(
        j.chains.map((c) => ({
          ...c,
          available: c.availableMicroUsd === null ? null : BigInt(c.availableMicroUsd),
        }))
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setChains(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Four RPC round-trips — only fetch when something actually needs it (i.e.
    // the withdraw modal is open), never on every page that mounts a wallet UI.
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  return { chains, loading, error, refresh };
}
