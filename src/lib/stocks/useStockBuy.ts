"use client";

// useStockBuy — spot-buy a tokenized stock from the USD balance.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE EXISTING RAIL, NOTHING NEW UNDERNEATH
// ══════════════════════════════════════════════════════════════════════════
// Every step here is the intent rail the cross-chain buys already use:
// POST /api/intents/quote prices, builds and LOCKS; useSignAndSubmit has the
// user sign and the server broadcast; POST /api/intents/[id] books what the
// chain shows and says it. What makes a stock different is only on the server: a Solana
// stock (xStocks / Backpack, by exact registry mint) is a same-chain swap —
// USDC in, the stock out, one transaction — and an EVM stock token is an
// ordinary cross-chain buy. Either way the token lands in the user's OWN
// wallet; nothing is custodied.
//
// ── WHO CALLS IT ──
// The docking station, and nothing else: its $ drawer's trade ticket
// (TradePanel's dock-only `stock` prop) and its bolt. A board row never buys
// (founder, 2026-11-25: "the buy action lives inside the docking station").
// Restored from 3fbfec03, where it drove the reverted row chip; the rail
// behaviour is unchanged.
//
// ── TWO CALLS, TWO DIFFERENT PROMISES ──
//   preview() is a dryRun quote: it prices the order — including Sigma's
//             fee, which is charged ON TOP of the amount — and reports the
//             blockers a real quote would hit (no route, thin liquidity, not
//             enough balance, no SOL for the token account). It locks
//             NOTHING. It is what the first tap of the ticket or the bolt
//             runs, so a per-token refusal, and the all-in figure, are said
//             before anything is committed.
//   buy()     is the real quote: the dollars move to USER_LOCKED the moment
//             it answers, so it always ends in a broadcast, a cancel request,
//             or the server's own sentence about why it could not.
//
// ── ONE ORDER PER STOCK AT A TIME ──
// The ticket and the bolt are two triggers on one surface. A module-level
// in-flight set means they can never hold two locks on the same stock at
// once (a double tap inside the same 10 s bucket is already the SAME order —
// the server replays the idempotency key — but two triggers sizing two
// different amounts would not be).
//
// ── "IMMEDIATELY AFTER FILL", AND NOT BEFORE ──
// /submit answers at BROADCAST. buy() then polls the intent until the chain
// confirms the swap (the status route asks the chain itself and closes the
// order, so neither waits on the settlement sidecar), and only THEN
// invalidates the balance/positions caches and tells every open portfolio to
// re-read. If the fill takes longer than the trigger should stay busy, buy()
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
import { promptAfterTrade } from "@/lib/thesis/postTradePrompt";
import { stockBuyTrade } from "@/lib/thesis/postTradeAssets";
import {
  stockBridgeRefusal,
  stockInFlightRefusal,
  stockNotSignedSentence,
  stockReplayRefusal,
  stockUnconfirmedSentence,
} from "@/lib/stocks/stockBuyCopy";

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
  // A dry run never locks, so every preview refusal is before any charge.
  | { ok: false; code: string; detail: string };

export type StockBuyOutcome =
  | {
      ok: true;
      /** "filled": the chain confirmed the swap. "pending": broadcast, not yet
       *  confirmed when the trigger stopped waiting — watching continues and
       *  the result arrives through `onLate`. */
      state: "filled" | "pending";
      txId: string;
    }
  | {
      ok: false;
      code: string;
      detail: string;
      /** True when the refusal came before anything was locked or sent, so
       *  "Nothing was charged" is true. False once the order went out. */
      prelock: boolean;
      /** FALSE IS A PROMISE that this order bought nothing: never signed, or
       *  settled as failed, cancelled or refunded. True: it may have, so
       *  nothing may be bought again on the strength of this. */
      mayHaveSent: boolean;
      /** The order's own transaction, when it is known and mayHaveSent. */
      txId?: string;
    };

/** What a background watch reports once a "pending" order resolves. */
export type StockLateOutcome =
  | { ok: true }
  | { ok: false; detail: string };

/** How long a trigger waits for the chain before answering "pending". */
const CONFIRM_WINDOW_MS = 45_000;
/** How long a background watch keeps asking after that. */
const BACKGROUND_WINDOW_MS = 5 * 60_000;
/** One status request may not hang the loop. */
const POLL_TIMEOUT_MS = 8_000;

/** Stocks with a real order between its quote and its answer (by address). */
const IN_FLIGHT = new Set<string>();

/** Orders that ended unsent, by address. Each makes the next one for that stock
 *  an order of its own, even inside the same 10 s. */
const UNSENT = new Map<string, number>();
const countUnsent = (address: string) => UNSENT.set(address, (UNSENT.get(address) ?? 0) + 1);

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
  /** False: how the trade ended is known, and the books are still open. */
  settled?: boolean;
  detail?: string;
  pollAfterMs?: number | null;
  tx?: { source?: string | null };
};

/** What became of the order. A POST: the server looks at the chain, books what
 *  it shows and answers, so the order is closed by the one waiting for it.
 *
 *  `signature`: the transaction this client signed for the order, so its fate
 *  can be read from the chain even when the server never got to record it. */
async function readStatus(intentId: string, signature?: string): Promise<IntentStatus | null> {
  try {
    const r = await fetch(`/api/intents/${intentId}${signature ? `?signature=${signature}` : ""}`, {
      method: "POST",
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

/** Final phases that are certain to have bought nothing (/api/intents/[id]).
 *  "stuck" left the user holding something else and "under_review" is not
 *  settled: neither is here, nor is any phase this file has not heard of. */
const BOUGHT_NOTHING = new Set(["failed", "cancelled", "refunded"]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fired whenever a stock order moved (or may have moved) the USD balance,
 *  so a MOUNTED ticket re-reads it: invalidateLedgerBalance() only clears the
 *  shared cache and notifies no mounted reader (a bolt buy would otherwise
 *  leave the $ drawer's Balance and MAX on the pre-buy figure). */
export const STOCK_LEDGER_MOVED = "sigma:stock-ledger-moved";
function ledgerMoved() {
  invalidateLedgerBalance();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(STOCK_LEDGER_MOVED));
}

type Release = {
  cancelled?: boolean;
  alreadyResolved?: boolean;
  pending?: boolean;
  state?: string;
};

/** Ask for an unsent order's dollars back. */
async function askRelease(intentId: string): Promise<Release | null> {
  try {
    const r = await fetch(`/api/intents/${intentId}/cancel`, { method: "POST", credentials: "same-origin" });
    return (await r.json()) as Release | null;
  } catch {
    return null;
  }
}

/**
 * Keep asking about an order until its books are closed, so nothing it reserved
 * stays reserved and no sidecar has to come round for it. The person has their
 * answer by now: this only moves the balance.
 *
 * Two orders need it. An unsent one, whose bytes could still land for up to a
 * minute. And one the chain has answered for before the server could book it.
 */
const CLOSE_AFTER_MS = [4_000, 10_000, 20_000, 30_000, 30_000, 60_000];
async function closeLater(intentId: string, signature?: string) {
  for (const wait of CLOSE_AFTER_MS) {
    await sleep(wait);
    if ((await readStatus(intentId, signature))?.settled) return ledgerMoved();
  }
}

/** The books and every open portfolio, told once there is something to show. */
function announceFill() {
  ledgerMoved();
  invalidatePositions();
  notifyPortfolioChanged();
}

/**
 * Watch an intent until it is terminal or `untilMs` passes. Resolves with the
 * final status, or null if the window closed first.
 */
async function watch(intentId: string, untilMs: number, signature?: string): Promise<IntentStatus | null> {
  let wait = 1_500;
  while (Date.now() < untilMs) {
    await sleep(wait);
    const s = await readStatus(intentId, signature);
    if (s?.phase === "filled" || s?.terminal) return s;
    if (typeof s?.pollAfterMs === "number" && s.pollAfterMs > 0) {
      wait = Math.min(Math.max(s.pollAfterMs, 1_000), 4_000);
    } else {
      wait = Math.min(wait * 1.5, 8_000);
    }
  }
  return null;
}

/** Keep watching an order the trigger stopped waiting on, and report its
 *  outcome once — the portfolio is told only when there is something to show.
 *  A late fill offers the post-trade prompt then. */
function watchLate(
  intentId: string,
  stock: StockToken,
  onLate?: (outcome: StockLateOutcome) => void,
  signature?: string
) {
  const symbol = stock.symbol;
  void watch(intentId, Date.now() + BACKGROUND_WINDOW_MS, signature).then((late) => {
    if (!late) return; // still unresolved after 5 minutes — say nothing new
    if (late.settled === false) void closeLater(intentId, signature);
    announceFill();
    if (late.phase === "filled") promptAfterTrade(stockBuyTrade(stock, intentId));
    onLate?.(
      late.phase === "filled"
        ? { ok: true }
        : {
            ok: false,
            detail:
              typeof late.detail === "string" && late.detail
                ? late.detail
                : `The ${symbol} order didn't go through.`,
          }
    );
  });
}

const asBigStr = (v: unknown) =>
  typeof v === "string" && /^[0-9]+$/.test(v) ? BigInt(v) : null;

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
                provider?: string;
              };
              blockers?: Array<{ code: string; detail: string }>;
            }
          | null;
        if (!res.ok || !j?.quote) return { ok: false, ...refusal(stock, res.status, j) };
        const first = (j.blockers ?? [])[0];
        if (first) return { ok: false, code: first.code, detail: first.detail };
        // ── NO HONEST TOTAL THROUGH A BRIDGE THAT PREPENDS ITS COST ──
        // deBridge quotes with prependOperatingExpenses: the order SPENDS the
        // notional plus the bridge's operating cost, and this dry run does not
        // return that input. Arming on notional + fee would state a total the
        // order then exceeds — so it fails closed, by name, before any arm.
        if (j.quote.provider === "DEBRIDGE_DLN") {
          return { ok: false, code: "BRIDGE_TOTAL_UNKNOWN", detail: stockBridgeRefusal(stock.symbol) };
        }
        const notional = asBigStr(j.quote.notionalMicroUsd);
        const fee = asBigStr(j.quote.sigmaFeeMicroUsd);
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
        /** The all-in total (notional + Sigma's fee, micro-USD) the user was
         *  shown and confirmed. A real quote above it is never signed. */
        expectTotalMicroUsd?: bigint;
        /** Answer once the order is bought or not, however long the chain
         *  takes (a minute or two at most), not "pending" after 45 s. */
        untilFinal?: boolean;
      }
    ): Promise<StockBuyOutcome> => {
      if (IN_FLIGHT.has(stock.address)) {
        return {
          ok: false,
          code: "IN_FLIGHT",
          detail: stockInFlightRefusal(stock.symbol),
          prelock: true,
          mayHaveSent: false,
        };
      }
      IN_FLIGHT.add(stock.address);
      try {
        // One key per tap. A second tap inside the same 10s bucket for the same
        // size is the SAME order (the server replays it), never a second lock —
        // unless the first was never sent (the prompt was closed, say): then
        // there is nothing to repeat, and this is a new order.
        const bucket = Math.floor(Date.now() / 10_000);
        const unsent = UNSENT.get(stock.address) ?? 0;
        const key = `stock:${stock.chain}:${stock.address}:u${Math.floor(amountUsd * 1_000_000)}:${bucket}${unsent ? `:n${unsent}` : ""}`;

        type Quoted = BuildResponse & {
          error?: string;
          detail?: string;
          replayed?: boolean;
          quote?: { provider?: string; notionalMicroUsd?: string; sigmaFeeMicroUsd?: string };
        };
        let quoted: Quoted | null = null;
        try {
          const res = await fetch("/api/intents/quote", {
            method: "POST",
            headers: { "content-type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify(bodyFor(stock, amountUsd, slippagePct, key, false)),
          });
          const j = (await res.json().catch(() => null)) as Quoted | null;
          if (!res.ok || !j?.intentId || !j?.payload) {
            return { ok: false, ...refusal(stock, res.status, j), prelock: true, mayHaveSent: false };
          }
          quoted = j;
        } catch {
          return {
            ok: false,
            code: "NETWORK",
            detail: `Couldn't reach Sigma to place the ${stock.symbol} order. Nothing was charged.`,
            prelock: true,
            mayHaveSent: false,
          };
        }
        const intentId = quoted.intentId;

        // ── A REPLAY IS SOMEONE ELSE'S ORDER ──
        // The same size inside the same 10 s bucket replays the order placed
        // moments ago (the idempotency key). That order is not the one this
        // tap confirmed, and it may already be landing: never sign it again.
        if (quoted.replayed) {
          return { ok: false, code: "REPLAYED", detail: stockReplayRefusal(stock.symbol), prelock: false, mayHaveSent: true };
        }

        // ── NEVER SIGN AN ORDER THAT IS NOT THE ONE CONFIRMED ──
        // The real quote must route the way the dry run did (never through
        // a bridge that prepends its cost) and total no more than the figure
        // the user confirmed. Otherwise it is cancelled unsigned: an unsigned
        // order cannot land, and its reservation frees itself once the built
        // transaction's blockhash dies.
        const qNotional = asBigStr(quoted.quote?.notionalMicroUsd);
        const qFee = asBigStr(quoted.quote?.sigmaFeeMicroUsd);
        const bridged = quoted.quote?.provider === "DEBRIDGE_DLN";
        const moved =
          qNotional === null ||
          qFee === null ||
          (opts?.expectTotalMicroUsd != null && qNotional + qFee > opts.expectTotalMicroUsd);
        if (bridged || moved) {
          const release = await askRelease(intentId);
          if (!release || release.pending) void closeLater(intentId);
          ledgerMoved();
          countUnsent(stock.address);
          return {
            ok: false,
            code: bridged ? "BRIDGE_TOTAL_UNKNOWN" : "TOTAL_CHANGED",
            detail: stockNotSignedSentence(stock.symbol, bridged ? "bridge" : "moved"),
            prelock: false,
            mayHaveSent: false,
          };
        }

        // ── THE MONEY IS NOW LOCKED ──
        // Every path below ends in the order's own ending, read from the chain,
        // or in a cancel request for one that was never signed.
        const signing: { signed?: boolean; signature?: string } = {};
        let txId = await signAndSubmit(
          {
            intentId,
            chain: quoted.chain,
            kind: quoted.kind,
            payload: quoted.payload,
            expiresAt: quoted.expiresAt,
          },
          signing
        ).catch(() => null);

        /** What a settled order is answered with; null while it is open. */
        const ended = (final: IntentStatus | null): StockBuyOutcome | null => {
          const settledTx = txId || final?.tx?.source || signing.signature || "";
          if (final?.terminal && final.settled === false) void closeLater(intentId, settledTx);
          if (final?.phase === "filled") {
            announceFill();
            // A filled order offers the post-trade prompt
            // (src/lib/thesis/postTradePrompt.ts); a stuck, refunded or failed
            // one, or one still unconfirmed, offers nothing here.
            promptAfterTrade(stockBuyTrade(stock, intentId));
            return { ok: true, state: "filled", txId: settledTx };
          }
          if (!final?.terminal) return null;
          // Stuck / refunded / failed: the books moved, and a "stuck" order
          // left the user holding something else — both readers must re-read.
          announceFill();
          const mayHaveSent = !BOUGHT_NOTHING.has(final.phase ?? "");
          return {
            ok: false,
            code: String(final.phase ?? "FAILED").toUpperCase(),
            detail:
              typeof final.detail === "string" && final.detail
                ? final.detail
                : `The ${stock.symbol} order didn't go through.`,
            prelock: false,
            mayHaveSent,
            ...(mayHaveSent && settledTx ? { txId: settledTx } : {}),
          };
        };

        if (!txId && signing.signed) {
          // ── SIGNED, THEN NO ANSWER ──
          // The server could not be reached, or could not say. The order is on
          // chain or it is not, all the same, and its transaction's id is in
          // the bytes that were signed: follow it by that until it is one or
          // the other. Never "nothing was sent" on the strength of silence.
          const told = ended(await watch(intentId, Date.now() + BACKGROUND_WINDOW_MS, signing.signature));
          if (told) return told;
          watchLate(intentId, stock, opts?.onLate, signing.signature);
          ledgerMoved();
          return {
            ok: false,
            code: "UNCONFIRMED",
            detail: stockUnconfirmedSentence(stock.symbol),
            prelock: false,
            mayHaveSent: true,
          };
        }

        if (!txId) {
          // ── NEVER SIGNED ──
          // Nothing this client holds can land (the user closed the prompt,
          // or signing failed before a signature existed). The order itself
          // is still asked first, in case another tab signed a replay of it.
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
            const cancel = await askRelease(intentId);
            if (!cancel || cancel.pending) void closeLater(intentId);
            ledgerMoved();
            // The server saying the order was SUBMITTED (not released) wins
            // over this client's view: it went out — watch it like any other.
            const released = ["EXPIRED", "FAILED", "REFUNDED"];
            if (
              cancel?.alreadyResolved &&
              typeof cancel.state === "string" &&
              !released.includes(cancel.state)
            ) {
              txId = "";
            } else {
              countUnsent(stock.address);
              return {
                ok: false,
                code: "NOT_SENT",
                detail: cancel?.cancelled
                  ? `That ${stock.symbol} order wasn't sent, so nothing was charged. The money held for it is released.`
                  : `That ${stock.symbol} order wasn't sent, so nothing was charged. The money held for it is released automatically once the order can no longer go through — usually within a minute.`,
                prelock: true,
                mayHaveSent: false,
              };
            }
          }
        }

        // ── WAIT FOR THE CHAIN, NOT THE BROADCAST ──
        const told = ended(
          await watch(intentId, Date.now() + (opts?.untilFinal ? BACKGROUND_WINDOW_MS : CONFIRM_WINDOW_MS))
        );
        if (told) return told;

        // Broadcast, not confirmed inside the trigger's window. Release the
        // trigger, keep watching in the background, and tell the portfolio only
        // once there is a fill (or a final answer) to show.
        watchLate(intentId, stock, opts?.onLate);
        ledgerMoved();
        return { ok: true, state: "pending", txId };
      } finally {
        IN_FLIGHT.delete(stock.address);
      }
    },
    [signAndSubmit]
  );

  // Stable identity, so one engine can serve both triggers without
  // re-rendering the host on each parent render.
  return useMemo(() => ({ preview, buy }), [preview, buy]);
}

export type StockBuyEngine = ReturnType<typeof useStockBuy>;
