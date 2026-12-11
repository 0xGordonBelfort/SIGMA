"use client";

// useTokenTrade — one trade surface that routes a token's buy/sell to the
// bonding curve (useSigma) or the post-graduation AMM (useSigmaDex) based on
// its phase. Collapses the curve-vs-AMM routing — previously duplicated across
// DexPageRightRail / SimpleSwapPanel / TokenTradingView — into a single source
// of truth. The swap UIs keep their own input parsing, slippage source, and
// submit/banner state; this hook owns the gate surface + quote/min-out + the
// venue-correct SOL→tokens conversion + execution.

import { useCallback, useMemo } from "react";
import { PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useSigma, type SigmaTxResult } from "./useSigma";
import { useSigmaDex } from "./useSigmaDex";
import { applySlippage } from "./dexPoolDecode";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { promptThesisFromTrade } from "@/lib/thesis/prefill";

export interface TokenTradeInput {
  mint: string;
  /** "presale" | "live" | "graduated" — graduated routes to the AMM. */
  phase: string;
  /** Names the token in the chain guard's refusal. Optional: a caller holding
   *  only a mint still gets a sentence, never a parser's error text. */
  ticker?: string | null;
}

export interface TokenTrade {
  /** True when the token has graduated → trades on the AMM, not the curve. */
  isAmm: boolean;
  configured: boolean;
  ready: boolean;
  missingEnvKeys: string[];
  walletAddress: string | null;
  connect: () => Promise<void>;
  /** Buy `amountSol` SOL worth (quotes + derives min-out + routes). `opts.
   *  minTokensOut` is a CURVE-ONLY override that skips the quote — a
   *  PRESALE_FIXED contribution has no tokens-out leg, so the caller passes 0n.
   *  AMM swaps are always slippage-protected and reject this override (a 0n
   *  min-out there would be an unprotected swap; a presale token is never
   *  graduated anyway). `opts.referrer` is an AMM-only referral SOL recipient
   *  (the curve has no referrer account, so it's ignored there). */
  buy: (
    amountSol: number,
    slippagePct: number,
    opts?: { minTokensOut?: bigint; referrer?: PublicKey | null }
  ) => Promise<SigmaTxResult>;
  /** Sell `tokensRaw` raw tokens (quotes + derives min-out + routes).
   *  `opts.referrer` is an AMM-only referral SOL recipient (curve ignores it). */
  sell: (
    tokensRaw: bigint,
    slippagePct: number,
    opts?: { referrer?: PublicKey | null }
  ) => Promise<SigmaTxResult>;
  /** SOL-worth → raw tokens at the ACTIVE venue's spot price — AMM pool
   *  reserves for graduated tokens, bonding-curve virtual reserves otherwise.
   *  (Using the frozen curve reserves for a graduated token would mis-size the
   *  sell — this routes it correctly.) */
  tokensForSol: (amountSol: number) => Promise<bigint>;
}

export function useTokenTrade(token: TokenTradeInput): TokenTrade {
  const sigma = useSigma();
  const dex = useSigmaDex();
  const isAmm = token.phase === "graduated";
  const mintStr = token.mint;
  const ticker = token.ticker ?? null;

  // ⚠️ CHAIN FIRST, BY NAME — NOT BY WHETHER A BASE58 PARSER THROWS.
  // This parsed the mint with `new PublicKey` and read a throw as "no mint", so
  // a live Robinhood market (0x…) reached buy() and sell() as `mint === null`,
  // and the swap panels routed through this hook surfaced "Invalid token mint"
  // — a parser's verdict, said about a real market on another chain. That is
  // the defect tradeChainGuard.ts exists to abolish, left standing in the one
  // shared router, and invisible to verify-indexer §6c, whose walk stopped at
  // src/components. The guard now gates the parse itself, so no trade below
  // can be handed a mint it blocked, and the refusal is the guard's sentence.
  const chainBlock = useMemo(() => solanaTradeBlock(mintStr, ticker), [mintStr, ticker]);

  const mint = useMemo(() => {
    if (chainBlock) return null;
    try {
      return new PublicKey(mintStr);
    } catch {
      return null;
    }
  }, [chainBlock, mintStr]);

  const buy = useCallback(
    async (
      amountSol: number,
      slippagePct: number,
      opts?: { minTokensOut?: bigint; referrer?: PublicKey | null }
    ): Promise<SigmaTxResult> => {
      if (!mint) throw new Error(chainBlock?.message ?? "Invalid token mint");
      const lamports = BigInt(Math.round(amountSol * LAMPORTS_PER_SOL));
      // A filled buy offers a thesis (the post-trade prompt, lib/thesis/
      // prefill.ts). Only the trade's name travels: the server reads its
      // price from the indexed buy. A presale contribution (an explicit
      // minTokensOut) is not a trade with a fill, so it offers none.
      const promptBuy = (res: SigmaTxResult) => {
        if (opts?.minTokensOut !== undefined || !res.signature) return;
        const t = token.ticker?.trim();
        promptThesisFromTrade({
          source: "spot",
          asset: { assetClass: "MEME", key: mint.toBase58(), chain: "solana", ticker: t ? (t.startsWith("$") ? t : `$${t}`) : null },
          trade: { chain: "solana", signature: res.signature },
        });
      };

      if (isAmm) {
        // A graduated token is always a real AMM swap, always slippage-
        // protected. The minTokensOut override is a CURVE-ONLY (PRESALE_FIXED)
        // concept and must never reach here: a 0n min-out would be an
        // unprotected swap, and a presale token is never graduated anyway.
        if (opts?.minTokensOut !== undefined) {
          throw new Error(
            "minTokensOut override is curve-only; AMM swaps are guarded by slippagePct"
          );
        }
        const swapped = await dex.swap(mint, lamports, true, {
          slippagePct,
          referrer: opts?.referrer ?? null,
        });
        promptBuy(swapped);
        return swapped;
      }

      // Bonding curve. A PRESALE_FIXED contribution has no tokens-out leg, so
      // the caller passes minTokensOut: 0n; otherwise derive it from the quote.
      // (`??` keeps an explicit 0n — only `undefined` falls through to a quote.)
      const minTokensOut =
        opts?.minTokensOut ??
        applySlippage(await sigma.quoteBuy(mint, amountSol), slippagePct);
      const bought = await sigma.buy(mint, amountSol, { minTokensOut });
      promptBuy(bought);
      return bought;
    },
    [isAmm, mint, chainBlock, dex, sigma, token.ticker]
  );

  const sell = useCallback(
    async (
      tokensRaw: bigint,
      slippagePct: number,
      opts?: { referrer?: PublicKey | null }
    ): Promise<SigmaTxResult> => {
      if (!mint) throw new Error(chainBlock?.message ?? "Invalid token mint");
      if (tokensRaw <= 0n) throw new Error("Amount too small to sell.");
      if (isAmm) {
        return dex.swap(mint, tokensRaw, false, {
          slippagePct,
          referrer: opts?.referrer ?? null,
        });
      }
      const quote = await sigma.quoteSell(mint, tokensRaw);
      return sigma.sell(mint, tokensRaw, {
        minSolOut: applySlippage(quote, slippagePct),
      });
    },
    [isAmm, mint, chainBlock, dex, sigma]
  );

  const tokensForSol = useCallback(
    async (amountSol: number): Promise<bigint> => {
      if (!mint || !Number.isFinite(amountSol) || amountSol <= 0) return 0n;
      const lamports = BigInt(Math.round(amountSol * LAMPORTS_PER_SOL));
      if (isAmm) {
        const pool = await dex.fetchPool(mint);
        if (!pool || pool.solReserves <= 0n) return 0n;
        return (lamports * pool.tokenReserves) / pool.solReserves;
      }
      const market = await sigma.fetchMarket(mint);
      if (!market || market.virtualSol <= 0n) return 0n;
      return (lamports * market.virtualToken) / market.virtualSol;
    },
    [isAmm, mint, dex, sigma]
  );

  return {
    isAmm,
    // Config/readiness differ per venue (different program-id env keys).
    configured: isAmm ? dex.configured : sigma.configured,
    ready: isAmm ? dex.ready : sigma.ready,
    missingEnvKeys: isAmm ? dex.missingEnvKeys : sigma.missingEnvKeys,
    // The wallet is shared across both venues.
    walletAddress: sigma.walletAddress,
    connect: sigma.connect,
    buy,
    sell,
    tokensForSol,
  };
}
