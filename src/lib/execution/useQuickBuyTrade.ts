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
import type { PublicKey } from "@solana/web3.js";
import type { SigmaTxResult } from "@/lib/solana/useSigma";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { invalidateLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { invalidatePositions } from "@/lib/execution/usePositions";
import { useSignAndSubmit, type BuildResponse } from "@/lib/execution/useSignAndSubmit";
import { assetFor } from "@/lib/ledger/assets";
import type { SigmaChain } from "@/lib/wallets/chains";
import { isSpotEquityMint } from "@/lib/stocks/spotEquities";

export type QuickBuyTarget = {
  chain: SigmaChain;
  /** Solana mint, or EVM contract address. */
  address: string;
  /** Destination token decimals. Ignored for Solana. */
  decimals?: number;
  /** Solana only: "presale" | "live" | "graduated". Drives curve-vs-AMM. */
  phase?: string;
};

/** Thrown by buy() on any failure.
 *
 *  useTokenTrade.buy THROWS and returns SigmaTxResult on success, and seven
 *  components already consume it that way. Returning a result object instead
 *  would have made this hook un-substitutable — which is the entire point of
 *  it — so failures throw, and everything a caller needs rides on the error. */
export class QuickBuyError extends Error {
  constructor(
    /** Machine-readable: NO_ROUTE, INSUFFICIENT_CUSTODY_ON_CHAIN, DECLINED… */
    readonly code: string,
    /** Server-written copy. Show this to the user, not `code`. */
    readonly detail: string,
    readonly crossChain: boolean
  ) {
    super(detail || code);
    this.name = "QuickBuyError";
  }
}

/** @deprecated buy() now throws QuickBuyError and returns SigmaTxResult, so
 *  this hook is substitutable for useTokenTrade. Kept for the harness page. */
export type QuickBuyResult =
  | { ok: true; txId: string; crossChain: boolean; intentId?: string }
  | {
      ok: false;
      error: string;
      crossChain: boolean;
      /** Server-written copy for this failure. Render this, not `error`. */
      detail?: string;
    };

/** What the server priced, so a caller can DISCLOSE it before committing.
 *  Every field is server-computed; none of it is derived on the client. */
export type QuickBuyQuote = {
  notionalMicroUsd: string;
  /** Sigma's own fee, and how it reads at this size ("2.00%"). */
  sigmaFeeMicroUsd: string;
  sigmaFeeLabel: string;
  /** The rail's cost, separate from ours. */
  feesMicroUsd: string;
  estimatedOutRaw: string;
  minReceiveRaw: string;
  buyDecimals: number;
  outUsdMicro: string;
  /** Round-trip cost in bps. Large means a bad route, not a bad price. */
  costBps: number;
  provider: string;
};

/** Reasons a preview says a real order would not go through. */
export type QuickBuyBlocker = { code: string; detail: string };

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
  // ── A TOKENIZED STOCK RIDES THE RAIL TOO, SAME CHAIN ──
  // xStocks / Backpack equities are Solana mints with no Sigma curve or pool,
  // so the Solana branch below (useTokenTrade) can only fail for them. They go
  // through /api/intents/quote like a cross-chain buy — USD balance in, the
  // stock out — which the server admits by exact registry mint
  // (src/lib/stocks/spotEquities.ts). `isCrossChain` keeps its meaning (the
  // target is on another chain); `viaRail` is what the branches below read.
  const viaRail = isCrossChain || isSpotEquityMint(target.address);

  // Always called — rules of hooks. Untouched behaviour for Solana targets.
  const solanaTrade = useTokenTrade({
    mint: viaRail ? INERT_MINT : target.address,
    phase: target.phase ?? "live",
  });

  const { state: signState, signAndSubmit } = useSignAndSubmit();
  const [crossChainError, setCrossChainError] = useState<string | null>(null);

  const buy = useCallback(
    async (
      amountSol: number,
      slippagePct: number,
      opts?: {
        /** CURVE-ONLY min-out override — forwarded to the Solana path only. */
        minTokensOut?: bigint;
        /** AMM-only referral recipient — forwarded to the Solana path only. */
        referrer?: PublicKey | null;
        /** Spend an exact number of DOLLARS instead of a SOL amount.
         *  Cross-chain only; the Solana path is denominated in SOL. */
        amountMicroUsd?: bigint;
        /** Called with the server's price BEFORE anything is locked. Return
         *  false to abandon. Omit it for a true one-tap buy. Cross-chain only —
         *  the Solana path has no separate quote step. */
        onQuote?: (q: QuickBuyQuote) => boolean | Promise<boolean>;
      }
    ): Promise<SigmaTxResult> => {
      // ── SOLANA: the existing path, plus the product pre-buy gate ──
      // No intent row, no bridge, no new fee. This is the branch the
      // overwhelming majority of Quick Buys take.
      if (!viaRail) {
        // The same /api/launchpad/whitelist/check every swap surface
        // consults pre-buy (launch timer + whitelist allowlist) — the
        // one-tap bolt must not be the one surface that bypasses a
        // creator's gate. House pattern: fail OPEN on outage (the check
        // is product-layer; the program is the final arbiter) but refuse
        // on an explicit server "no", surfacing its reason via the same
        // throw path callers already handle.
        const wallet = solanaTrade.walletAddress;
        if (wallet) {
          let refusal: string | null = null;
          try {
            const res = await fetch(
              `/api/launchpad/whitelist/check?mint=${encodeURIComponent(
                target.address
              )}&wallet=${encodeURIComponent(wallet)}`
            );
            if (res.ok) {
              const gate = (await res.json()) as {
                allowed?: boolean;
                reason?: string;
              };
              if (gate.allowed === false) {
                refusal =
                  gate.reason || "This launch isn't open for buys yet.";
              }
            }
          } catch {
            /* gate outage — fail open, matching the other surfaces */
          }
          if (refusal) throw new Error(refusal);
        }
        // Same call, same throw behaviour, same result as ever.
        return solanaTrade.buy(amountSol, slippagePct, {
          minTokensOut: opts?.minTokensOut,
          referrer: opts?.referrer,
        });
      }

      // ── BASE / BNB / ROBINHOOD, AND SOLANA STOCKS: the intent rail ──
      setCrossChainError(null);
      try {
        // One key per (user-visible) tap. A double-tap of the bolt within the
        // same second must not open two orders, so the key is derived from the
        // target and a coarse time bucket rather than a random value.
        const bucket = Math.floor(Date.now() / 10_000);
        // ⚠️ THE KEY MUST NAME THE AMOUNT THAT IS ACTUALLY SENT.
        // The body below sends amountMicroUsd when the caller supplies one and
        // amountSol otherwise, but the key only ever interpolated amountSol. A
        // caller buying in DOLLARS while passing a constant positional
        // amountSol therefore produced the SAME key for two differently-sized
        // buys of the same token in one bucket — and /api/intents/quote replays
        // the FIRST intent's locked payload on a key match, so the second buy
        // would sign an order of the first buy's size. Key on whichever figure
        // is actually posted.
        const size =
          opts?.amountMicroUsd != null
            ? `u${opts.amountMicroUsd.toString()}`
            : `s${amountSol}`;
        const idempotencyKey = `qb:${target.chain}:${target.address}:${size}:${bucket}`;

        const post = (extra: Record<string, unknown>) =>
          fetch("/api/intents/quote", {
            method: "POST",
            headers: { "content-type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({
              targetChain: target.chain,
              targetToken: target.address,
              targetDecimals: target.decimals,
              // Dollars, not a SOL round-trip. The route accepts either; naming
              // dollars avoids the client dividing by one SOL price while the
              // server multiplies by another.
              ...(opts?.amountMicroUsd != null
                ? { amountMicroUsd: opts.amountMicroUsd.toString() }
                : { amountSol }),
              slippagePct,
              idempotencyKey,
              ...extra,
            }),
          });

        // ── PRICE IT BEFORE TAKING IT ──
        // A real quote LOCKS the user's balance before returning. When the
        // caller wants to show a price first, preview with dryRun — which
        // commits nothing — and only proceed if they approve. Without an
        // onQuote handler this step is skipped entirely, so a caller that
        // genuinely wants one tap still gets one round trip.
        if (opts?.onQuote) {
          const dry = await post({ dryRun: true });
          const dryBody = (await dry.json().catch(() => null)) as
            | { quote?: QuickBuyQuote; blockers?: QuickBuyBlocker[]; error?: string; detail?: string }
            | null;
          if (!dry.ok || !dryBody?.quote) {
            const err = dryBody?.error ?? `QUOTE_FAILED_${dry.status}`;
            setCrossChainError(dryBody?.detail ?? err);
            throw new QuickBuyError(err, dryBody?.detail ?? err, true);
          }
          const blockers = dryBody.blockers ?? [];
          if (blockers.length > 0) {
            const first = blockers[0];
            setCrossChainError(first.detail);
            throw new QuickBuyError(first.code, first.detail ?? first.code, true);
          }
          const approved = await opts.onQuote(dryBody.quote);
          if (!approved) {
            // Declined at the preview — nothing was ever locked.
            throw new QuickBuyError("DECLINED", "You didn't confirm, so nothing was placed.", true);
          }
        }

        const res = await post({});
        const body = (await res.json().catch(() => null)) as
          | (BuildResponse & {
              quote?: QuickBuyQuote;
              error?: string;
              detail?: string;
            })
          | null;

        if (!res.ok || !body) {
          const err = body?.error ?? `QUOTE_FAILED_${res.status}`;
          setCrossChainError(body?.detail ?? err);
          throw new QuickBuyError(err, body?.detail ?? err, true);
        }
        // The money is now LOCKED. Every path below must either submit or
        // cancel — returning without doing one of them strands the balance
        // until the 90s TTL sweeper runs.
        const intentId = body.intentId;

        // The user signs; the server only broadcasts. See useSignAndSubmit.
        const txId = await signAndSubmit(body);
        if (!txId) {
          // Dismissing the wallet prompt is the single most likely thing a user
          // does. Give the money back now rather than leaving it committed for
          // up to 90 seconds with nothing on screen able to explain it.
          //
          // THE ROUTE DOES NOT ALWAYS RELEASE. When the bytes the user already
          // signed can still land, abandonIntent refuses on purpose and the
          // route answers { cancelled: false, pending: true } with its own
          // sentence (src/app/api/intents/[id]/cancel/route.ts). Firing this
          // and discarding the answer meant announcing "your balance has been
          // released" on exactly that branch — telling the user their money is
          // free while the lock is deliberately held, which is the one wrong
          // direction here: they can re-arm a buy against funds that are still
          // committed, and the trade they were told did not happen may land.
          // So await it and let the server's sentence win when it sends one.
          //
          // The fallback is worded for the case where it is also used — a
          // failed or unparseable cancel call — so it promises no release that
          // may not have happened. The sweeper frees the lock either way.
          let detail =
            "That wasn't signed, so nothing was sent. Your balance is released " +
            "as soon as the order can no longer land.";
          if (intentId) {
            const fromServer = await fetch(`/api/intents/${intentId}/cancel`, {
              method: "POST",
              credentials: "same-origin",
            })
              .then((r) => r.json() as Promise<{ detail?: string } | null>)
              .then((b) => (typeof b?.detail === "string" ? b.detail : null))
              .catch(() => null);
            if (fromServer) {
              detail = `That wasn't signed, so nothing was sent. ${fromServer}`;
            }
          }
          const err = "SIGN_FAILED";
          setCrossChainError(detail);
          throw new QuickBuyError(err, detail, true);
        }

        // The trade moved real money: the cached balance and positions are now
        // stale, and a Quick Buy surface that keeps showing the old figure is
        // the most visible way this can look broken.
        invalidateLedgerBalance();
        invalidatePositions();
        return { signature: txId, mint: target.address };
      } catch (e) {
        if (e instanceof QuickBuyError) throw e;
        const err = e instanceof Error ? e.message : String(e);
        setCrossChainError(err);
        throw new QuickBuyError("BUY_FAILED", err, true);
      }
    },
    [viaRail, solanaTrade, signAndSubmit, target]
  );

  return useMemo(
    () => ({
      buy,
      isCrossChain,
      /** True when buy() goes through the intent rail — every cross-chain
       *  target, and a Solana tokenized stock. */
      viaRail,
      /** Mirrors useTokenTrade so existing call sites compile unchanged. */
      isAmm: solanaTrade.isAmm,
      missingEnvKeys: solanaTrade.missingEnvKeys,
      connect: solanaTrade.connect,
      // ── THESE GATES ARE REAL ON BOTH BRANCHES ──
      // They were hardcoded true when cross-chain, which skipped the wallet
      // check the Solana path performs — so a UI would render an enabled buy
      // button for a user whose wallet was not ready, and only discover it
      // after the tap.
      ready: solanaTrade.ready,
      configured: solanaTrade.configured,
      walletAddress: solanaTrade.walletAddress,
      /** Rail only: "signing" | "submitting" | … for progress UI. */
      phase: viaRail ? signState.phase : "idle",
      error: crossChainError,

      // ── SELLING A CROSS-CHAIN TOKEN IS NOT THIS HOOK'S JOB ──
      // These were forwarded unconditionally from the inner Solana trade, which
      // on a cross-chain target is bound to INERT_MINT — REAL mainnet Solana
      // USDC. A sell rendered from this hook would therefore have traded the
      // user's actual USDC balance instead of the token they were looking at.
      // Refusing loudly is the only safe behaviour; the way to sell a
      // cross-chain holding is useSellPosition, which swaps on the token's own
      // chain.
      // A rail target binds the inner Solana trade to INERT_MINT (real USDC),
      // so forwarding these would trade the user's USDC — for a Solana stock
      // exactly as for a cross-chain token. Refused on every rail target.
      sell: viaRail
        ? async () => {
            throw new Error(
              "CROSS_CHAIN_SELL_UNSUPPORTED: use useSellPosition — selling here " +
                "would trade your Solana USDC, not this token."
            );
          }
        : solanaTrade.sell,
      tokensForSol: viaRail
        ? async () => {
            throw new Error(
              "CROSS_CHAIN_QUOTE_UNSUPPORTED: this figure comes from Solana " +
                "curve/AMM reserves, which say nothing about a token Sigma has no pool for."
            );
          }
        : solanaTrade.tokensForSol,
    }),
    [buy, isCrossChain, viaRail, solanaTrade, signState.phase, crossChainError]
  );
}
