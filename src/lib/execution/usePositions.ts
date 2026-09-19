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
import { CHAINS, type SigmaChain } from "@/lib/wallets/chains";

export type ValueUnavailable = {
  /** BALANCE_UNREADABLE — we could not even read how much you hold.
   *  NO_DEX     — no exchange on that chain (permanent; Robinhood).
   *  NO_POOL    — exchange exists, this token has no liquidity.
   *  RPC_FAILED — transient. NOT a valuation of zero. */
  reason:
    | "BALANCE_UNREADABLE"
    | "NO_WALLET"
    | "NO_DEX"
    | "NO_POOL"
    | "RPC_FAILED"
    /** The order failed and where the money went is not yet known. */
    | "UNDER_REVIEW";
  detail: string;
};

export type PositionTotals = {
  /** Micro-USD as a string. The sum of positions we COULD value. */
  valuedMicroUsd: string;
  /** The part of that sum the user could actually realise. Excludes the gas
   *  token, which is real net worth but is never sellable. */
  sellableMicroUsd: string;
  valuedCount: number;
  /** Real holdings NOT in that sum. Any UI showing the sum must show this. */
  unvaluedCount: number;
};

export type Position = {
  chain: SigmaChain;
  chainLabel: string;
  token: string;
  symbol: string | null;
  decimals: number | null;
  /** null when the chain could not be read — NOT zero. */
  balanceRaw: string | null;
  /** Micro-USD ESTIMATE as a string, or null when it could not be valued.
   *  Never 0 as a stand-in for unknown. */
  valueMicroUsd: string | null;
  /** Present exactly when valueMicroUsd is null. */
  valueUnavailable?: ValueUnavailable;
  firstBought: string;
  /** "gas"      — the chain's own coin; a real holding, never sellable.
   *  "stranded" — a PARTIAL order left the user holding this instead of what
   *               they ordered. Real, sellable, and needs saying out loud.
   *  "review"   — the order failed and the funds' whereabouts are unknown. */
  kind: "token" | "gas" | "stranded" | "review";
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

// ── ONE FETCH, SHARED ──
// Same reasoning as useLedgerBalance, and more pressing here: this call does
// live RPC work (a Uniswap quote per position), so a per-mount fetch would
// multiply real chain load. It is read by BOTH the Portfolio headline — which
// renders on every tab — and the "Other chains" section inside the Tokens tab,
// so two copies are mounted simultaneously whenever that tab is open.
const FRESH_MS = 10_000;
type PositionsPayload = { positions: Position[]; totals: PositionTotals };
let inflight: Promise<PositionsPayload | null> | null = null;
let cached: { at: number; value: PositionsPayload } | null = null;

async function fetchPositions(): Promise<PositionsPayload | null> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.value;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch("/api/positions", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        // 401 is "signed out", not a failure to report.
        if (res.status === 401) return null;
        throw new Error(`POSITIONS_FAILED_${res.status}`);
      }
      const value = (await res.json()) as PositionsPayload;
      cached = { at: Date.now(), value };
      return value;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Drop the shared cache — call after anything that CHANGES a position. */
export function invalidatePositions(): void {
  cached = null;
}

export function usePositions() {
  const [positions, setPositions] = useState<Position[] | null>(null);
  const [totals, setTotals] = useState<PositionTotals | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const payload = await fetchPositions();
      setPositions(payload?.positions ?? null);
      setTotals(payload?.totals ?? null);
      setError(null);
    } catch (e) {
      // Keep whatever we last showed rather than blanking a real number, but
      // record the error so the caller can caveat it.
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { positions, totals, loading, error, refresh };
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
              /** The wallet the server built this calldata FOR (the primary on
               *  that chain). Optional because error bodies carry no owner. */
              owner?: string;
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

        // ── SIGN FROM THE WALLET THE SERVER BUILT FOR, NOT "the first EVM one" ──
        // This used to take the first linked EVM wallet, which is not
        // necessarily the one the calldata belongs to: api/positions/sell
        // selects `isPrimary: true`, and buildSellToStable encodes that address
        // as the swap's recipient while the approve grants the router an
        // allowance for msg.sender. exactInputSingle pulls tokenIn from
        // msg.sender, and the position's tokens sit on the primary (api/positions
        // values the holding at that same owner) — so a user whose first-linked
        // EVM wallet is not the primary signed an approve and a swap that could
        // only revert. The two genuinely diverge: wallet rows are created
        // isPrimary:false and only promoted when the slot is free
        // (api/wallets/link/route.ts), and api/positions/route.ts records that
        // an isPrimary=false row exists in production data today.
        //
        // The route returns `owner` for exactly this reason and it was being
        // ignored. Failure direction: refusing before any signature costs a
        // retry and no gas; signing from the wrong EOA costs a real fee for a
        // certain revert.
        const builtFor = q.owner?.toLowerCase();
        const from = linkedWallets.find(
          (w) => w.chainType === "ethereum" && w.address.toLowerCase() === builtFor
        )?.address;
        if (!from) {
          setState({
            phase: "error",
            message: q.owner
              ? `This sell was built for ${q.owner}, which is not linked in ` +
                `this session. Nothing was signed.`
              : "No EVM wallet linked yet.",
          });
          return false;
        }
        // ⚠️ THIS WAS A TERNARY WITH ROBINHOOD AS ITS ELSE BRANCH:
        //     p.chain === "base" ? 8453 : p.chain === "bsc" ? 56 : 4663
        // Every chain that was not base or bsc silently became 4663, so the
        // MOMENT a fifth EVM chain enters SIGMA_CHAINS the user signs a real
        // sell on Robinhood Chain instead of the chain they are holding on.
        // It was already wrong for any future chain and already disagreed
        // with useSignAndSubmit.ts, which has read the registry all along.
        // The registry is the only source of truth for this number.
        const evmChainId = CHAINS[p.chain].evmChainId;
        if (evmChainId === null) {
          setState({
            phase: "error",
            message: `NOT_AN_EVM_CHAIN:${p.chain}`,
          });
          return false;
        }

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
        invalidatePositions();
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
