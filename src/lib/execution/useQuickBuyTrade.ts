"use client";

// useQuickBuyTrade — the Quick Buy seam.
//
// ══════════════════════════════════════════════════════════════════════════
//  DROP-IN FOR useTokenTrade(). SAME buy() SIGNATURE, SAME UNITS (SOL).
//  A Solana target goes down the EXISTING path, untouched. Only Base, BNB
//  and Robinhood targets use the cross-chain intent system.
// ══════════════════════════════════════════════════════════════════════════
//
// WHY A WRAPPER AND NOT A NEW BUTTON
// ----------------------------------
// Quick Buy already works, is armed from a store every surface reads
// (src/lib/quickbuy.ts), and is wired into ~9 components — the terminal rows,
// the dock module, the live-room content slot, the decks drawer, the top bar.
// Replacing that flow would mean touching all of them and re-testing a feature
// that is not broken. Instead this hook presents the SAME contract
// `useTokenTrade` presents:
//
//     const trade = useQuickBuyTrade(target);
//     await trade.buy(amountSol, slippagePct);
//
// so a call site changes by one identifier, or not at all if the target is
// Solana. The bolt, the armed colours, the presets, the slippage and the
// auto-approve toggle all keep working with no knowledge of chains.
//
// THE UNIT PROBLEM, AND WHERE IT IS SOLVED
// ----------------------------------------
// Quick Buy is denominated in SOL (`amountSol`) because it was built for a
// Solana-only app. A cross-chain buy is funded from the USD balance. Rather
// than change the store — which would touch every surface and every stored
// user preference — the SOL amount is passed through as-is and converted to
// USD ON THE SERVER, against one cached oracle. The client never proposes an
// exchange rate; if it could, it could spend more of the ledger than the UI
// showed.

import { useCallback, useMemo, useState } from "react";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { useSignAndSubmit, type BuildResponse } from "@/lib/execution/useSignAndSubmit";
import { assetFor } from "@/lib/ledger/assets";
import type { SigmaChain } from "@/lib/wallets/chains";

export type QuickBuyTarget = {
  chain: SigmaChain;
  /** Solana mint, or EVM contract address. */
  address: string;
  /** Destination token decimals. Ignored for Solana. */
  decimals?: number;
  /** Solana only: "presale" | "live" | "graduated". Drives curve-vs-AMM. */
  phase?: string;
};

export type QuickBuyResult =
  | { ok: true; txId: string; crossChain: boolean }
  | { ok: false; error: string; crossChain: boolean };

/**
 * A placeholder Solana mint for `useTokenTrade` when the target is NOT Solana.
 *
 * Hooks must be called unconditionally, so `useTokenTrade` runs on every
 * render regardless of destination. It is lazy (everything is behind
 * useCallback/useMemo) and nothing calls its `buy` on a cross-chain path, so
 * this value is never used for anything — but it must PARSE as base58, since
 * the hook builds a PublicKey from it. USDC is a safe, real, inert choice.
 */
const INERT_MINT = assetFor("solana").address;

export function useQuickBuyTrade(target: QuickBuyTarget) {
  const isCrossChain = target.chain !== "solana";

  // Always called — rules of hooks. Untouched behaviour for Solana targets.
  const solanaTrade = useTokenTrade({
    mint: isCrossChain ? INERT_MINT : target.address,
    phase: target.phase ?? "live",
  });

  const { state: signState, signAndSubmit } = useSignAndSubmit();
  const [crossChainError, setCrossChainError] = useState<string | null>(null);

  const buy = useCallback(
    async (amountSol: number, slippagePct: number): Promise<QuickBuyResult> => {
      // ── SOLANA: the existing path, verbatim ──
      // No intent row, no bridge, no new fee, no behaviour change. This is the
      // branch the overwhelming majority of Quick Buys take.
      if (!isCrossChain) {
        try {
          // SigmaTxResult is { signature: string; mint: string } — no cast needed.
          const res = await solanaTrade.buy(amountSol, slippagePct);
          return { ok: true, txId: res.signature, crossChain: false };
        } catch (e) {
          return {
            ok: false,
            error: e instanceof Error ? e.message : String(e),
            crossChain: false,
          };
        }
      }

      // ── BASE / BNB / ROBINHOOD: cross-chain intent ──
      setCrossChainError(null);
      try {
        // One key per (user-visible) tap. A double-tap of the bolt within the
        // same second must not open two orders, so the key is derived from the
        // target and a coarse time bucket rather than a random value.
        const bucket = Math.floor(Date.now() / 10_000);
        const idempotencyKey = `qb:${target.chain}:${target.address}:${amountSol}:${bucket}`;

        const res = await fetch("/api/intents/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            targetChain: target.chain,
            targetToken: target.address,
            targetDecimals: target.decimals ?? 18,
            amountSol,
            slippagePct,
            idempotencyKey,
          }),
        });

        const body = (await res.json().catch(() => null)) as
          | (BuildResponse & { error?: string; detail?: string })
          | null;

        if (!res.ok || !body) {
          const err = body?.error ?? `QUOTE_FAILED_${res.status}`;
          setCrossChainError(err);
          return { ok: false, error: err, crossChain: true };
        }

        // The user signs; the server only broadcasts. See useSignAndSubmit.
        const txId = await signAndSubmit(body);
        if (!txId) {
          const err =
            signState.phase === "error" ? signState.message : "SIGN_FAILED";
          setCrossChainError(err);
          return { ok: false, error: err, crossChain: true };
        }
        return { ok: true, txId, crossChain: true };
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        setCrossChainError(err);
        return { ok: false, error: err, crossChain: true };
      }
    },
    [isCrossChain, solanaTrade, signAndSubmit, signState, target]
  );

  return useMemo(
    () => ({
      buy,
      isCrossChain,
      /** Mirrors useTokenTrade's gate so existing UI checks keep working. */
      ready: isCrossChain ? true : solanaTrade.ready,
      configured: isCrossChain ? true : solanaTrade.configured,
      walletAddress: solanaTrade.walletAddress,
      /** Cross-chain only: "signing" | "submitting" | … for progress UI. */
      phase: isCrossChain ? signState.phase : "idle",
      error: crossChainError,
      /** Sell is Solana-only for now — the existing path, untouched. */
      sell: solanaTrade.sell,
      tokensForSol: solanaTrade.tokensForSol,
    }),
    [buy, isCrossChain, solanaTrade, signState.phase, crossChainError]
  );
}
