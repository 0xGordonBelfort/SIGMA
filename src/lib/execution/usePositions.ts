"use client";

// Positions bought off Solana, and selling them back into the USD balance.
//
// The sell is TWO signatures — approve, then swap — both from the embedded EOA
// through the snapshot bridge. It touches no ledger code: the proceeds land as
// the chain's stablecoin in the user's own wallet and the deposit watcher
// credits them, which is why the UI must say the balance updates shortly
// rather than instantly.

import { useCallback, useEffect, useState } from "react";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { invalidateLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import type { SigmaChain } from "@/lib/wallets/chains";

export type Position = {
  chain: SigmaChain;
  chainLabel: string;
  token: string;
  symbol: string | null;
  decimals: number | null;
  /** null when the chain could not be read — NOT zero. */
  balanceRaw: string | null;
  firstBought: string;
  /** "gas" is the chain's own coin — a real holding that is never sellable. */
  kind: "token" | "gas";
  sellable: boolean;
  /** Why not sellable, in words meant for the user rather than a log. */
  reason?: string;
  error?: string;
};

export type SellState =
  | { phase: "idle" }
  | { phase: "quoting" }
  | { phase: "approving" }
  | { phase: "swapping" }
  | { phase: "done"; txHash: string; expectedOut: string; stableSymbol: string }
  | { phase: "error"; message: string };

export function usePositions() {
  const [positions, setPositions] = useState<Position[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/positions", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        setError(res.status === 401 ? null : `POSITIONS_FAILED_${res.status}`);
        setPositions(null);
        return;
      }
      const j = (await res.json()) as { positions: Position[] };
      setPositions(j.positions);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPositions(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { positions, loading, error, refresh };
}

export function useSellPosition() {
  const [state, setState] = useState<SellState>({ phase: "idle" });
  const { sendEvmEoaTransaction, linkedWallets } = usePrivySnapshot();

  const sell = useCallback(
    async (p: Position): Promise<boolean> => {
      try {
        setState({ phase: "quoting" });
        const res = await fetch("/api/positions/sell", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ chain: p.chain, token: p.token }),
        });
        const q = (await res.json().catch(() => null)) as
          | {
              owner: string;
              approve: { to: `0x${string}`; data: `0x${string}` } | null;
              swap: { to: `0x${string}`; data: `0x${string}` };
              quotedOutRaw: string;
              stableSymbol: string;
              stableDecimals: number;
              error?: string;
              detail?: string;
            }
          | null;

        if (!res.ok || !q?.swap) {
          const msg = q?.detail ?? q?.error ?? `SELL_QUOTE_FAILED_${res.status}`;
          setState({ phase: "error", message: msg });
          return false;
        }

        const from = linkedWallets.find((w) => w.chainType === "ethereum")?.address;
        if (!from) {
          setState({ phase: "error", message: "No EVM wallet linked yet." });
          return false;
        }
        const evmChainId =
          p.chain === "base" ? 8453 : p.chain === "bsc" ? 56 : 4663;

        // ── APPROVE FIRST, AND ONLY IF NEEDED ──
        // The server returns null when the allowance already covers it, which
        // saves the user a signature and a fee.
        if (q.approve) {
          setState({ phase: "approving" });
          await sendEvmEoaTransaction({
            evmChainId, address: from,
            to: q.approve.to, data: q.approve.data, value: 0n,
          });
        }

        setState({ phase: "swapping" });
        const txHash = await sendEvmEoaTransaction({
          evmChainId, address: from,
          to: q.swap.to, data: q.swap.data, value: 0n,
        });

        // The swap moved tokens, not the ledger — the watcher credits the
        // proceeds. Drop the cached balance so the next read is not stale.
        invalidateLedgerBalance();
        setState({
          phase: "done",
          txHash,
          expectedOut: (Number(q.quotedOutRaw) / 10 ** q.stableDecimals).toFixed(2),
          stableSymbol: q.stableSymbol,
        });
        return true;
      } catch (e) {
        setState({
          phase: "error",
          message: e instanceof Error ? e.message : String(e),
        });
        return false;
      }
    },
    [sendEvmEoaTransaction, linkedWallets]
  );

  return { state, sell, reset: () => setState({ phase: "idle" }) };
}
