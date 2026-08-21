"use client";

// The client's view of the USD ledger balance.
//
// Every other balance surface in this app reads a token balance on-chain via
// solanaConfig.ts, which defaults to DEVNET while the ledger is MAINNET — so
// those reads report $0 for a user with real money. See /api/ledger/balance.
//
// Values are micro-USD as STRINGS on the wire and bigint here. Never numbers:
// JSON numbers are doubles, and a rounded balance is precisely what an integer
// ledger exists to prevent.

import { useCallback, useEffect, useState } from "react";

export type LedgerBalance = {
  available: bigint;
  pending: bigint;
  locked: bigint;
};

export type LedgerBalanceState = {
  balance: LedgerBalance | null;
  /** True until the first response lands. Distinguish from a zero balance. */
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

/** micro-USD → a display number. Lossy ON PURPOSE, and only for rendering. */
export function microUsdToDisplay(micro: bigint): number {
  return Number(micro) / 1_000_000;
}

export function useLedgerBalance(): LedgerBalanceState {
  const [balance, setBalance] = useState<LedgerBalance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/ledger/balance", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        // A signed-out user is not an error worth showing; it just means no
        // balance. Anything else is worth surfacing rather than rendering a
        // confident $0 over a failed read — that is how a user concludes their
        // money is gone.
        setError(res.status === 401 ? null : `BALANCE_FAILED_${res.status}`);
        setBalance(null);
        return;
      }
      const j = (await res.json()) as {
        availableMicroUsd: string;
        pendingMicroUsd: string;
        lockedMicroUsd: string;
      };
      setBalance({
        available: BigInt(j.availableMicroUsd),
        pending: BigInt(j.pendingMicroUsd),
        locked: BigInt(j.lockedMicroUsd),
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBalance(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { balance, loading, error, refresh };
}
