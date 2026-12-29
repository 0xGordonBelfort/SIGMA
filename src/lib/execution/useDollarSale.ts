"use client";

// useDollarSale: sell a stock or a coin on Solana for dollars into the balance.
//
// The other half of useStockBuy, over the same rail and followed the same way
// (orderWatch.ts). POST /api/intents/sell prices and builds it, the user signs,
// /submit sends it, and the chain says whether it went through.
//
// NOTHING IS RESERVED FOR A SALE. What is sold stays in the user's own wallet
// until the chain takes it. So a sale that was never signed has nothing to give
// back, and one that did not go through has sold nothing.
//
// SOLD IS SAID AS SOON AS THE CHAIN SAYS IT. The dollars are booked a moment
// later and can be spent about 13 seconds after that, once the network can no
// longer take them back. The balance is followed until then.
//
// What can be sold here is the server's to say. A coin launched on Sigma is
// sold where it is traded, on its own curve or in its own pool. The SOL that
// brings is turned back into dollars here too (`conversion`, silentSwap.ts).

import { useCallback, useMemo } from "react";
import { announceFill, BACKGROUND_WINDOW_MS, closeLater, isClosed, watch } from "@/lib/execution/orderWatch";
import { useSignAndSubmit, type BuildResponse } from "@/lib/execution/useSignAndSubmit";

/** How much of it: so many units, as the chain counts them, or this share of what
 *  is there when the sale is built. */
export type SaleSize = { raw: bigint } | { shareBps: number };

export type SaleOutcome =
  | { ok: true; txId: string }
  | {
      ok: false;
      code: string;
      /** A sentence to show. */
      detail: string;
      /** FALSE IS A PROMISE that nothing was sold. True: it is out, and how it
       *  ended is not settled. */
      mayHaveSent: boolean;
      txId?: string;
    };

/** Coins with a sale between its price and its answer. */
const IN_FLIGHT = new Set<string>();
/** Sales that have had their answer, by coin. Each makes the next one a sale of
 *  its own, even inside the same ten seconds. */
const OVER = new Map<string, number>();

/** Endings that are certain to have sold nothing (/api/intents/[id]). */
const SOLD_NOTHING = new Set(["failed", "cancelled", "refunded"]);

/** `conversion`: not a sale of its owner's, but the SOL one of theirs brought to
 *  this wallet. */
type Coin = { address: string; symbol: string; conversion?: string };

const not = (code: string, detail: string): SaleOutcome => ({ ok: false, code, detail, mayHaveSent: false });

type Quoted = Partial<BuildResponse> & { error?: unknown; detail?: unknown; replayed?: boolean };

export function useDollarSale() {
  const { signAndSubmit } = useSignAndSubmit();

  const place = useCallback(
    async (coin: Coin, size: SaleSize, slippagePct: number, key: string): Promise<SaleOutcome> => {
      const { address, symbol, conversion } = coin;
      let status = 0;
      let quoted: Quoted | null = null;
      try {
        const res = await fetch("/api/intents/sell", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            token: address,
            ...("raw" in size ? { amountRaw: size.raw.toString() } : { shareBps: size.shareBps }),
            slippagePct,
            idempotencyKey: key,
            ...(conversion ? { conversion } : {}),
          }),
        });
        status = res.status;
        quoted = (await res.json().catch(() => null)) as Quoted | null;
      } catch {
        return not("NETWORK", `Couldn't reach Sigma to sell ${symbol}. Nothing was sold.`);
      }
      if (status !== 200 || !quoted?.intentId || !quoted.kind || !quoted.payload || !quoted.expiresAt) {
        return not(
          typeof quoted?.error === "string" ? quoted.error : `HTTP_${status}`,
          typeof quoted?.detail === "string" && quoted.detail
            ? quoted.detail
            : `Couldn't price ${symbol} just now. Nothing was sold. Try again.`
        );
      }
      // The same sale, asked for a moment ago from somewhere else: it is that
      // one's to sign.
      if (quoted.replayed) return not("REPLAYED", `You're already selling this ${symbol}. Nothing else was sold.`);

      const { intentId, kind, payload, expiresAt } = quoted;
      const signing: { signed?: boolean; signature?: string } = {};
      const sent = await signAndSubmit({ intentId, chain: "solana", kind, payload, expiresAt }, signing).catch(() => null);
      if (!sent && !signing.signed) return not("NOT_SENT", `That ${symbol} sale wasn't sent. Nothing was sold.`);

      // ── WAIT FOR THE CHAIN, NOT THE BROADCAST ──
      // Signed is enough: where the answer to it was lost, the sale is looked for
      // by the signature on it.
      const signature = sent ?? signing.signature;
      const final = await watch(intentId, Date.now() + BACKGROUND_WINDOW_MS, signature);
      const txId = final?.tx?.source ?? signature;
      const out = { mayHaveSent: true, ...(txId ? { txId } : {}) };
      if (!final || !isClosed(final)) void closeLater(intentId, signature);
      if (!final) return { ok: false, code: "UNCONFIRMED", detail: `Your ${symbol} sale is still confirming.`, ...out };
      announceFill();
      if (final.phase === "filled" || final.onChain === "confirmed") return { ok: true, txId: txId ?? "" };
      const detail = final.detail || `The ${symbol} sale didn't go through.`;
      const code = String(final.phase ?? "FAILED").toUpperCase();
      return SOLD_NOTHING.has(final.phase ?? "") ? not(code, detail) : { ok: false, code, detail, ...out };
    },
    [signAndSubmit]
  );

  const sell = useCallback(
    async (coin: Coin, size: SaleSize, slippagePct: number): Promise<SaleOutcome> => {
      const { address, symbol } = coin;
      if (IN_FLIGHT.has(address)) return not("IN_FLIGHT", `You're already selling ${symbol}. Nothing else was sold.`);
      IN_FLIGHT.add(address);
      try {
        // One key a tap: the same size inside the same ten seconds is the same
        // sale, and the server hands that one back.
        const over = OVER.get(address) ?? 0;
        const what = "raw" in size ? `r${size.raw}` : `s${size.shareBps}`;
        const key = `sale:${address}:${what}:${Math.floor(Date.now() / 10_000)}${over ? `:n${over}` : ""}`;
        const told = await place(coin, size, slippagePct, key);
        if (told.ok || told.code !== "REPLAYED") OVER.set(address, over + 1);
        return told;
      } finally {
        IN_FLIGHT.delete(address);
      }
    },
    [place]
  );

  return useMemo(() => ({ sell }), [sell]);
}

export type DollarSaleEngine = ReturnType<typeof useDollarSale>;
