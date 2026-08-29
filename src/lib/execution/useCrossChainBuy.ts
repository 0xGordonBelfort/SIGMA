"use client";

// Buying a token on another chain, from the unified USD balance.
//
// ══════════════════════════════════════════════════════════════════════════
//  ASKING FOR A PRICE ALREADY RESERVES THE MONEY.
// ══════════════════════════════════════════════════════════════════════════
// POST /api/intents/quote does not just price the trade — it builds the
// transaction and calls lockForIntent(), moving the dollars from USER_AVAILABLE
// to USER_LOCKED before the user has seen a number, let alone agreed to it.
//
// That is a deliberate design (it stops two overlapping trades spending the same
// dollars), but it makes one thing mandatory here: the UI must say so BEFORE the
// user asks for a price, and must never offer a "cancel" that implies it can
// take the money back on demand. It cannot. The reservation is released when the
// quote expires, and the honest phrasing is "released automatically in 90
// seconds", which is exactly what the three EXPIRED intents on this branch did.
//
// ── WHY NOT useQuickBuyTrade ──
// That hook exists and works, but it consumes the quote and returns only a
// signature — the price, the fees, the minimum received and the route's cost in
// basis points are all discarded. You cannot disclose what you have thrown away,
// and this trade is not one a user should confirm blind: MAX_COST_BPS defaults
// to 2500, so a route may still cost a quarter of the trade and be accepted.
// (This said 5000 — "half the value" — long after the ceiling was tightened to
// 2500. The number in a comment is as capable of going stale as a docblock.)
//
// It also carries a live footgun for this surface: on a cross-chain target it
// builds an inner Solana trade against the real mainnet USDC mint, and forwards
// `sell` unconditionally — so a "sell" rendered from it would trade the user's
// actual Solana USDC. Selling is useSellPosition's job.

import { useCallback, useRef, useState } from "react";
import {
  useSignAndSubmit,
  type BuildResponse,
} from "@/lib/execution/useSignAndSubmit";
import { invalidateLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { invalidatePositions } from "@/lib/execution/usePositions";
import type { SigmaChain } from "@/lib/wallets/chains";

/** Everything the server decided, so the UI can show it rather than guess. */
export type BuyQuote = {
  intentId: string;
  expiresAt: string;
  build: BuildResponse;
  notionalMicroUsd: string;
  /** Sigma's own fee, charged ON TOP of the notional — not the rail's, which
   *  is `feesMicroUsd`. lockForIntent reserves notional + fee and a settled
   *  order books the fee to the platform account (settlement.ts), so it is
   *  part of what the order costs and has to appear on the panel.
   *  `sigmaFeeLabel` is the EFFECTIVE rate at this size ("2.00%"), already
   *  computed server-side by crossChainFeeLabel — do not re-derive it. */
  sigmaFeeMicroUsd: string;
  sigmaFeeLabel: string;
  feesMicroUsd: string;
  minReceiveRaw: string;
  estimatedOutRaw: string;
  buyDecimals: number;
  outUsdMicro: string;
  /** Round-trip cost in basis points. Large means a bad route, not a bad price. */
  costBps: number;
  provider: string;
};

export type BuyState =
  | { phase: "idle" }
  | { phase: "quoting" }
  | { phase: "quoted"; quote: BuyQuote }
  | { phase: "signing"; quote: BuyQuote }
  | { phase: "done"; txId: string }
  | { phase: "error"; message: string; detail?: string };

export function useCrossChainBuy() {
  const [state, setState] = useState<BuyState>({ phase: "idle" });
  const { signAndSubmit } = useSignAndSubmit();
  // One key per quote attempt: a double-click must be ONE order, not two locks.
  const keyRef = useRef<string>("");

  const getQuote = useCallback(
    async (args: {
      chain: SigmaChain;
      token: string;
      amountMicroUsd: bigint;
      slippagePct: number;
    }) => {
      setState({ phase: "quoting" });
      keyRef.current = `xcb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      try {
        const res = await fetch("/api/intents/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            targetChain: args.chain,
            targetToken: args.token,
            amountMicroUsd: args.amountMicroUsd.toString(),
            slippagePct: args.slippagePct,
            idempotencyKey: keyRef.current,
          }),
        });
        const j = (await res.json().catch(() => null)) as
          | (Record<string, unknown> & {
              error?: string;
              detail?: string;
              quote?: Record<string, unknown>;
            })
          | null;

        if (!res.ok || !j?.quote) {
          setState({
            phase: "error",
            message: String(j?.error ?? `QUOTE_FAILED_${res.status}`),
            detail: typeof j?.detail === "string" ? j.detail : undefined,
          });
          return null;
        }

        const q = j.quote as Record<string, string | number>;
        const quote: BuyQuote = {
          intentId: String(j.intentId),
          expiresAt: String(j.expiresAt),
          build: {
            intentId: String(j.intentId),
            chain: j.chain as SigmaChain,
            kind: j.kind as BuildResponse["kind"],
            payload: String(j.payload),
            // `to` / `value` were read here and were ALWAYS undefined: the
            // quote route sends neither, because BuiltRoute has no such
            // fields. Reading a key the server never writes and casting it to
            // a hex-address type is a phantom that typechecks perfectly.
            expiresAt: String(j.expiresAt),
          },
          notionalMicroUsd: String(q.notionalMicroUsd),
          // Defaulted rather than asserted: a response that predates these
          // fields must not put "undefined" into the panel's BigInt().
          sigmaFeeMicroUsd: String(q.sigmaFeeMicroUsd ?? "0"),
          sigmaFeeLabel: String(q.sigmaFeeLabel ?? "—"),
          feesMicroUsd: String(q.feesMicroUsd),
          minReceiveRaw: String(q.minReceiveRaw),
          estimatedOutRaw: String(q.estimatedOutRaw),
          buyDecimals: Number(q.buyDecimals),
          outUsdMicro: String(q.outUsdMicro),
          costBps: Number(q.costBps),
          provider: String(q.provider),
        };
        setState({ phase: "quoted", quote });
        // The dollars are already reserved — the displayed balance is stale from
        // this moment, not from the moment they confirm.
        invalidateLedgerBalance();
        return quote;
      } catch (e) {
        setState({
          phase: "error",
          message: e instanceof Error ? e.message : String(e),
        });
        return null;
      }
    },
    []
  );

  const confirm = useCallback(
    async (quote: BuyQuote): Promise<boolean> => {
      setState({ phase: "signing", quote });
      try {
        const txId = await signAndSubmit(quote.build);
        if (!txId) {
          setState({
            phase: "error",
            message: "SIGN_FAILED",
            detail:
              "The transaction was not signed or not accepted. Your reserved balance is released when the quote expires.",
          });
          return false;
        }
        invalidateLedgerBalance();
        invalidatePositions();
        setState({ phase: "done", txId });
        return true;
      } catch (e) {
        setState({
          phase: "error",
          message: e instanceof Error ? e.message : String(e),
        });
        return false;
      }
    },
    [signAndSubmit]
  );

  return { state, getQuote, confirm, reset: () => setState({ phase: "idle" }) };
}
