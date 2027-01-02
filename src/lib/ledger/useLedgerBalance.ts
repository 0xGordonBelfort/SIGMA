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

import { useCallback, useEffect, useRef, useState } from "react";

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
/** How often the balance has moved. A read begun before a move tells what it
 *  was: it is nobody's answer any more, and it is not kept. */
let moves = 0;

async function fetchBalance(): Promise<LedgerBalance | null> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.value;
  if (inflight) return inflight;
  const begun = moves;
  const reading = (async () => {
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
      if (begun === moves) cached = { at: Date.now(), value };
      if (value.locked > 0n) lookAfterHeld();
      return value;
    } finally {
      if (begun === moves) inflight = null;
    }
  })();
  inflight = reading;
  return reading;
}

/** How often a page asks at the most what has become of what is held. */
const LOOK_MS = 60_000;
let lookedAt = -Infinity;

/**
 * Something is held. That may be for a cash-out which nobody sees to any more, because the
 * page that it was slid on has been closed. So the server looks at what they have open, and
 * what ends by that changes every figure. A POST of its own, because that writes and reading
 * the balance never does.
 */
function lookAfterHeld(): void {
  // A developer's page can be signed in as somebody else, on the real database.
  if (process.env.NODE_ENV === "development" || Date.now() - lookedAt < LOOK_MS) return;
  lookedAt = Date.now();
  void fetch("/api/withdrawals/open", { method: "POST", credentials: "same-origin", cache: "no-store" })
    .then(async (res) => {
      if (res.ok && ((await res.json()) as { ended: number }).ended > 0) ledgerMoved();
    })
    .catch(() => {
      // Nobody has asked for it, and the next read of the balance does it again.
    });
}

/** Drop the shared cache — call after anything that MOVES the balance. */
export function invalidateLedgerBalance(): void {
  cached = null;
  inflight = null;
  moves += 1;
}

/** Heard by every figure of the balance on screen: each reads it again. A
 *  dropped cache alone tells nobody. */
export const LEDGER_MOVED = "sigma:stock-ledger-moved";

/** The balance has moved, or may have: every figure of it is read again. */
export function ledgerMoved(): void {
  invalidateLedgerBalance();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LEDGER_MOVED));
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

/** After a move that could not be read: how long until the next try. */
const AGAIN_MS = [4_000, 12_000];

/** micro-USD → a display number. Lossy ON PURPOSE, and only for rendering. */
export function microUsdToDisplay(micro: bigint): number {
  return Number(micro) / 1_000_000;
}

/** The cash of an account: what it can spend, and what has come in and is not
 *  final yet, a sale's dollars for its first seconds. Never what a buy may take. */
export const cashOf = (b: LedgerBalance): number => microUsdToDisplay(b.available + b.pending);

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

  // The last one asked is the one that counts, in whatever order they answer.
  const asked = useRef(0);
  /** False: it could not be read. */
  const read = useCallback(async (): Promise<boolean> => {
    const mine = ++asked.current;
    try {
      const value = await fetchBalance();
      if (mine !== asked.current) return true;
      setBalance(value);
      // A 401 is "signed out", not an error worth showing. Anything else must
      // NOT render a confident $0 — that is how a user concludes their money
      // is gone.
      setError(null);
      return true;
    } catch (e) {
      if (mine !== asked.current) return true;
      setError(e instanceof Error ? e.message : String(e));
      setBalance(null);
      return false;
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, []);
  const refresh = useCallback(async () => void (await read()), [read]);

  useEffect(() => {
    if (!enabled) {
      asked.current += 1;
      setBalance(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void read();
    // A phone loses requests on a weak signal, and this one follows a trade.
    let live = true;
    let timer = 0;
    const again = async (tries: number) => {
      window.clearTimeout(timer);
      if ((await read()) || !live || tries >= AGAIN_MS.length) return;
      timer = window.setTimeout(() => void again(tries + 1), AGAIN_MS[tries]);
    };
    const moved = () => void again(0);
    window.addEventListener(LEDGER_MOVED, moved);
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.removeEventListener(LEDGER_MOVED, moved);
    };
  }, [enabled, read]);

  return { balance, loading, error, refresh };
}
