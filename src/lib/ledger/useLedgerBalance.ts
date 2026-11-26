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

// ── ONE FETCH, SHARED ──
// Four components call this hook (top bar, wallet panel, withdraw modal,
// portfolio page) and several can be mounted at once, so a naive per-hook
// fetch meant up to four identical round-trips on one page — each a Supabase
// pooler hop, which is exactly the sluggishness a user feels when opening the
// withdraw modal.
//
// An in-flight request is shared, and a fresh result is reused for a short
// window. Deliberately NOT a long cache: this figure gates whether money can
// leave, and a stale balance is worse than a slow one.
const FRESH_MS = 4_000;
let inflight: Promise<LedgerBalance | null> | null = null;
let cached: { at: number; value: LedgerBalance } | null = null;

async function fetchBalance(): Promise<LedgerBalance | null> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.value;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch("/api/ledger/balance", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        if (res.status === 401) return null;
        throw new Error(`BALANCE_FAILED_${res.status}`);
      }
      const j = (await res.json()) as {
        availableMicroUsd: string;
        pendingMicroUsd: string;
        lockedMicroUsd: string;
      };
      const value: LedgerBalance = {
        available: BigInt(j.availableMicroUsd),
        pending: BigInt(j.pendingMicroUsd),
        locked: BigInt(j.lockedMicroUsd),
      };
      cached = { at: Date.now(), value };
      return value;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Drop the shared cache — call after anything that MOVES the balance. */
export function invalidateLedgerBalance(): void {
  cached = null;
}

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

/**
 * `enabled: false` makes the hook inert — no fetch, `balance` null, `loading`
 * false. For a host that needs the figure only in one mode (the docking
 * station's trade ticket reads it only for a registry stock, whose buy spends
 * the USD balance), so every other mount of that host pays nothing for it.
 * Omitted, it is true: every existing caller behaves exactly as before.
 */
export function useLedgerBalance(opts?: { enabled?: boolean }): LedgerBalanceState {
  const enabled = opts?.enabled ?? true;
  const [balance, setBalance] = useState<LedgerBalance | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const value = await fetchBalance();
      setBalance(value);
      // A 401 is "signed out", not an error worth showing. Anything else must
      // NOT render a confident $0 — that is how a user concludes their money
      // is gone.
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBalance(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setBalance(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void refresh();
  }, [enabled, refresh]);

  return { balance, loading, error, refresh };
}
