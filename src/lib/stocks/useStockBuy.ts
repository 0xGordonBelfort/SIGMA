"use client";

// useStockBuy — spot-buy a tokenized stock from the USD balance.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE EXISTING RAIL, NOTHING NEW UNDERNEATH
// ══════════════════════════════════════════════════════════════════════════
// Every step here is the intent rail the cross-chain buys already use:
// POST /api/intents/quote prices, builds and LOCKS; useSignAndSubmit has the
// user sign and the server broadcast; GET /api/intents/[id] says what
// happened. What makes a stock different is only on the server: a Solana
// stock (xStocks / Backpack, by exact registry mint) is a same-chain swap —
// USDC in, the stock out, one transaction — and an EVM stock token is an
// ordinary cross-chain buy. Either way the token lands in the user's OWN
// wallet; nothing is custodied.
//
// ── TWO CALLS, TWO DIFFERENT PROMISES ──
//   preview() is a dryRun quote: it prices the order — including Sigma's
//             fee, which is charged ON TOP of the amount — and reports the
//             blockers a real quote would hit (no route, thin liquidity, not
//             enough balance, no SOL for the token account). It locks
//             NOTHING. It is what the first tap of a Buy chip runs, so a
//             per-token refusal, and the all-in figure, are said before
//             anything is committed.
//   buy()     is the real quote: the dollars move to USER_LOCKED the moment
//             it answers, so it always ends in a broadcast, a cancel request,
//             or the server's own sentence about why it could not.
//
// ── "IMMEDIATELY AFTER FILL", AND NOT BEFORE ──
// /submit answers at BROADCAST. buy() then polls the intent until the chain
// confirms the swap (the status route asks the chain itself for a same-chain
// swap, so this does not wait on the settlement sidecar), and only THEN
// invalidates the balance/positions caches and tells every open portfolio to
// re-read. If the fill takes longer than the chip should stay busy, buy()
// answers "pending" and keeps watching in the background; the late outcome
// is reported through `onLate`, and the portfolio is told only once there is
// a fill to show.

import { useCallback, useMemo } from "react";
import {
  useSignAndSubmit,
  type BuildResponse,
} from "@/lib/execution/useSignAndSubmit";
import { invalidateLedgerBalance } from "@/lib/ledger/useLedgerBalance";
import { invalidatePositions } from "@/lib/execution/usePositions";
import { notifyPortfolioChanged } from "@/lib/portfolio/refresh";
import type { StockToken } from "@/lib/stocks/spotEquities";

export type StockPreview =
  | {
      ok: true;
      /** The order's notional, micro-USD (what buys the stock). */
      notionalMicroUsd: bigint;
      /** Sigma's fee, micro-USD — reserved and charged ON TOP of the notional. */
      sigmaFeeMicroUsd: bigint;
      /** Sigma's fee at this size, as the server labels it ("0.70%"). */
      sigmaFeeLabel: string;
      /** Round-trip cost of the route in bps — large means thin liquidity. */
      costBps: number;
    }
  | { ok: false; code: string; detail: string };

export type StockBuyOutcome =
  | {
      ok: true;
      /** "filled": the chain confirmed the swap. "pending": broadcast, not yet
       *  confirmed when the chip stopped waiting — watching continues and the
       *  result arrives through `onLate`. */
      state: "filled" | "pending";
      txId: string;
    }
  | { ok: false; code: string; detail: string };

/** What a background watch reports once a "pending" order resolves. */
export type StockLateOutcome =
  | { ok: true }
  | { ok: false; detail: string };

/** How long the chip waits for the chain before answering "pending". */
const CONFIRM_WINDOW_MS = 45_000;
/** How long a background watch keeps asking after that. */
const BACKGROUND_WINDOW_MS = 5 * 60_000;
/** One status request may not hang the loop. */
const POLL_TIMEOUT_MS = 8_000;

type QuoteBody = {
  targetChain: StockToken["chain"];
  targetToken: string;
  targetDecimals: number;
  amountMicroUsd: string;
  slippagePct: number;
  idempotencyKey: string;
  dryRun?: boolean;
};

function bodyFor(
  stock: StockToken,
  amountUsd: number,
  slippagePct: number,
  key: string,
  dryRun: boolean
): QuoteBody {
  return {
    targetChain: stock.chain,
    targetToken: stock.address,
    targetDecimals: stock.decimals,
    // Dollars to micro-dollars, rounded DOWN: never size an order larger than
    // the amount the user chose.
    amountMicroUsd: String(Math.floor(amountUsd * 1_000_000)),
    slippagePct,
    idempotencyKey: key,
    ...(dryRun ? { dryRun: true } : {}),
  };
}

/** The server's sentence when there is one; otherwise one that names the
 *  stock and promises nothing that may not be true. */
function refusal(
  stock: StockToken,
  status: number,
  j: { error?: unknown; detail?: unknown } | null
): { code: string; detail: string } {
  const code = typeof j?.error === "string" ? j.error : `HTTP_${status}`;
  if (typeof j?.detail === "string" && j.detail) return { code, detail: j.detail };
  if (status === 401) return { code, detail: `Sign in to buy ${stock.symbol}.` };
  return {
    code,
    detail: `Couldn't price ${stock.symbol} just now. Nothing was charged — try again.`,
  };
}

type IntentStatus = {
  phase?: string;
  terminal?: boolean;
  detail?: string;
  pollAfterMs?: number | null;
  tx?: { source?: string | null };
};

async function readStatus(intentId: string): Promise<IntentStatus | null> {
  try {
    const r = await fetch(`/api/intents/${intentId}`, {
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
    if (!r.ok) return null;
    return (await r.json()) as IntentStatus;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The books and every open portfolio, told once there is something to show. */
function announceFill() {
  invalidateLedgerBalance();
  invalidatePositions();
  notifyPortfolioChanged();
}

/**
 * Watch an intent until it is terminal or `untilMs` passes. Resolves with the
 * final status, or null if the window closed first.
 */
async function watch(intentId: string, untilMs: number): Promise<IntentStatus | null> {
  let wait = 1_500;
  while (Date.now() < untilMs) {
    await sleep(wait);
    const s = await readStatus(intentId);
    if (s?.phase === "filled" || s?.terminal) return s;
    if (typeof s?.pollAfterMs === "number" && s.pollAfterMs > 0) {
      wait = Math.min(Math.max(s.pollAfterMs, 1_000), 4_000);
    } else {
      wait = Math.min(wait * 1.5, 8_000);
    }
  }
  return null;
}

export function useStockBuy() {
  const { signAndSubmit } = useSignAndSubmit();

  const preview = useCallback(
    async (
      stock: StockToken,
      amountUsd: number,
      slippagePct: number
    ): Promise<StockPreview> => {
      try {
        const res = await fetch("/api/intents/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(
            bodyFor(stock, amountUsd, slippagePct, `sp-${stock.address}-${Date.now()}`, true)
          ),
        });
        const j = (await res.json().catch(() => null)) as
          | {
              error?: string;
              detail?: string;
              quote?: {
                notionalMicroUsd?: string;
                sigmaFeeMicroUsd?: string;
                sigmaFeeLabel?: string;
                costBps?: number;
              };
              blockers?: Array<{ code: string; detail: string }>;
            }
          | null;
        if (!res.ok || !j?.quote) return { ok: false, ...refusal(stock, res.status, j) };
        const first = (j.blockers ?? [])[0];
        if (first) return { ok: false, code: first.code, detail: first.detail };
        const asBig = (v: unknown) =>
          typeof v === "string" && /^[0-9]+$/.test(v) ? BigInt(v) : null;
        const notional = asBig(j.quote.notionalMicroUsd);
        const fee = asBig(j.quote.sigmaFeeMicroUsd);
        if (notional === null || fee === null) {
          // Without the fee there is no honest all-in figure to confirm.
          return {
            ok: false,
            code: "QUOTE_INCOMPLETE",
            detail: `Couldn't price ${stock.symbol} fully just now. Nothing was charged — try again.`,
          };
        }
        return {
          ok: true,
          notionalMicroUsd: notional,
          sigmaFeeMicroUsd: fee,
          sigmaFeeLabel: String(j.quote.sigmaFeeLabel ?? "—"),
          costBps: Number(j.quote.costBps ?? 0),
        };
      } catch {
        return {
          ok: false,
          code: "NETWORK",
          detail: `Couldn't reach Sigma to price ${stock.symbol}. Nothing was charged.`,
        };
      }
    },
    []
  );

  const buy = useCallback(
    async (
      stock: StockToken,
      amountUsd: number,
      slippagePct: number,
      opts?: {
        /** A "pending" order's final outcome, once the background watch
         *  resolves it (never called for an order already answered). */
        onLate?: (outcome: StockLateOutcome) => void;
      }
    ): Promise<StockBuyOutcome> => {
      // One key per tap. A second tap inside the same 10s bucket for the same
      // size is the SAME order (the server replays it), never a second lock.
      const bucket = Math.floor(Date.now() / 10_000);
      const key = `stock:${stock.chain}:${stock.address}:u${Math.floor(amountUsd * 1_000_000)}:${bucket}`;

      let quoted: (BuildResponse & { error?: string; detail?: string }) | null = null;
      try {
        const res = await fetch("/api/intents/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(bodyFor(stock, amountUsd, slippagePct, key, false)),
        });
        const j = (await res.json().catch(() => null)) as
          | (BuildResponse & { error?: string; detail?: string })
          | null;
        if (!res.ok || !j?.intentId || !j?.payload) {
          return { ok: false, ...refusal(stock, res.status, j) };
        }
        quoted = j;
      } catch {
        return {
          ok: false,
          code: "NETWORK",
          detail: `Couldn't reach Sigma to place the ${stock.symbol} order. Nothing was charged.`,
        };
      }
      const intentId = quoted.intentId;

      // ── THE MONEY IS NOW LOCKED ──
      // Every path below ends in a broadcast or a cancel request.
      let txId = await signAndSubmit({
        intentId,
        chain: quoted.chain,
        kind: quoted.kind,
        payload: quoted.payload,
        expiresAt: quoted.expiresAt,
      }).catch(() => null);

      if (!txId) {
        // ── NULL IS NOT PROOF NOTHING WAS SENT ──
        // signAndSubmit answers null for a closed wallet prompt — the likely
        // case — but ALSO when /submit broadcast the signed bytes and its
        // answer was then lost, or the row resolved concurrently. Telling
        // that user "nothing was sent" invites a second buy while the first
        // is landing. So ask the order itself before saying anything.
        const st = await readStatus(intentId);
        const wentOut =
          !!st?.tx?.source ||
          (typeof st?.phase === "string" &&
            st.phase !== "awaiting_signature" &&
            st.phase !== "cancelled");
        if (wentOut) {
          txId = st?.tx?.source ?? "";
        } else {
          // Genuinely unsent. Ask for the reservation back; a built Solana
          // order is held until its blockhash dies (the server refuses an
          // early release on purpose), so say what actually happens to it.
          const cancel = await fetch(`/api/intents/${intentId}/cancel`, {
            method: "POST",
            credentials: "same-origin",
          })
            .then((r) => r.json() as Promise<{ cancelled?: boolean } | null>)
            .catch(() => null);
          invalidateLedgerBalance();
          return {
            ok: false,
            code: "NOT_SENT",
            detail: cancel?.cancelled
              ? `That ${stock.symbol} order wasn't sent, so nothing was charged. The money held for it is released.`
              : `That ${stock.symbol} order wasn't sent, so nothing was charged. The money held for it is released automatically once the order can no longer go through — usually within a minute.`,
          };
        }
      }

      // ── WAIT FOR THE CHAIN, NOT THE BROADCAST ──
      const final = await watch(intentId, Date.now() + CONFIRM_WINDOW_MS);
      if (final?.phase === "filled") {
        announceFill();
        return { ok: true, state: "filled", txId };
      }
      if (final?.terminal) {
        // Stuck / refunded / failed: the books moved, and a "stuck" order
        // left the user holding something else — both readers must re-read.
        announceFill();
        return {
          ok: false,
          code: String(final.phase ?? "FAILED").toUpperCase(),
          detail:
            typeof final.detail === "string" && final.detail
              ? final.detail
              : `The ${stock.symbol} order didn't go through.`,
        };
      }

      // Broadcast, not confirmed inside the chip's window. Release the chip,
      // keep watching in the background, and tell the portfolio only once
      // there is a fill (or a final answer) to show.
      void watch(intentId, Date.now() + BACKGROUND_WINDOW_MS).then((late) => {
        if (!late) return; // still unresolved after 5 minutes — say nothing new
        announceFill();
        opts?.onLate?.(
          late.phase === "filled"
            ? { ok: true }
            : {
                ok: false,
                detail:
                  typeof late.detail === "string" && late.detail
                    ? late.detail
                    : `The ${stock.symbol} order didn't go through.`,
              }
        );
      });
      invalidateLedgerBalance();
      return { ok: true, state: "pending", txId };
    },
    [signAndSubmit]
  );

  // Stable identity, so a board can hand one engine to every row without
  // re-rendering them all on each parent render.
  return useMemo(() => ({ preview, buy }), [preview, buy]);
}
