// What becomes of a dollar order, from the browser that placed it: a purchase
// (stocks/useStockBuy.ts) and a sale (useDollarSale.ts) are followed alike.
//
// Nothing here decides anything. The server looks at the chain, books what it
// shows and answers; this only keeps asking until there is an answer.

import { ledgerMoved } from "@/lib/ledger/useLedgerBalance";
import { invalidatePositions } from "@/lib/execution/usePositions";
import { notifyPortfolioChanged } from "@/lib/portfolio/refresh";

/** How long an order is followed until it is one thing or the other. */
export const BACKGROUND_WINDOW_MS = 5 * 60_000;
/** One status request may not hang the loop. */
const POLL_TIMEOUT_MS = 8_000;

export type OrderStatus = {
  phase?: string;
  terminal?: boolean;
  /** False: how the trade ended is known, and the books are still open. */
  settled?: boolean;
  detail?: string;
  side?: "buy" | "sell";
  /** What the chain said of the order's own transaction. */
  onChain?: string | null;
  /** A sale once it is booked. Its dollars can be spent a few seconds later. */
  proceeds?: { spendable?: boolean } | null;
  pollAfterMs?: number | null;
  tx?: { source?: string | null };
};

/** What became of the order. A POST: the server looks at the chain, books what
 *  it shows and answers, so the order is closed by the one waiting for it.
 *
 *  `signature`: the transaction this client signed for the order, so its fate
 *  can be read from the chain even when the server never got to record it. */
export async function readStatus(intentId: string, signature?: string): Promise<OrderStatus | null> {
  try {
    const r = await fetch(`/api/intents/${intentId}${signature ? `?signature=${signature}` : ""}`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
    if (!r.ok) return null;
    return (await r.json()) as OrderStatus;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The person can be told: it went through, or it did not. A sale has gone
 *  through as soon as the chain says so, while its dollars are being booked. */
const isOver = (s: OrderStatus): boolean =>
  s.phase === "filled" || s.terminal === true || (s.side === "sell" && s.onChain === "confirmed");

/**
 * Watch an order until it is over or `untilMs` passes. Resolves with the final
 * status, or null if the window closed first.
 */
export async function watch(intentId: string, untilMs: number, signature?: string): Promise<OrderStatus | null> {
  let wait = 1_500;
  while (Date.now() < untilMs) {
    await sleep(wait);
    const s = await readStatus(intentId, signature);
    if (s && isOver(s)) return s;
    if (typeof s?.pollAfterMs === "number" && s.pollAfterMs > 0) {
      wait = Math.min(Math.max(s.pollAfterMs, 1_000), 4_000);
    } else {
      wait = Math.min(wait * 1.5, 8_000);
    }
  }
  return null;
}

export type Release = {
  cancelled?: boolean;
  alreadyResolved?: boolean;
  pending?: boolean;
  state?: string;
};

/** Give up an unsent order: a purchase's dollars come back. */
export async function askRelease(intentId: string): Promise<Release | null> {
  try {
    const r = await fetch(`/api/intents/${intentId}/cancel`, { method: "POST", credentials: "same-origin" });
    return (await r.json()) as Release | null;
  } catch {
    return null;
  }
}

/** Nothing is left to do for it: its books are closed, and what it brought can
 *  be spent. */
export const isClosed = (s: OrderStatus): boolean => s.settled !== false && s.proceeds?.spendable !== false;

/**
 * Keep asking about an order until its books are closed, so nothing it reserved
 * stays reserved and no sidecar has to come round for it. The person has their
 * answer by now: this only moves the balance.
 *
 * Three orders need it. An unsent one, whose bytes could still land for up to a
 * minute. One the chain has answered for before the server could book it. And a
 * sale, whose dollars can be spent about 13 seconds after it lands.
 */
const CLOSE_AFTER_MS = [4_000, 10_000, 20_000, 30_000, 30_000, 60_000];
export async function closeLater(intentId: string, signature?: string) {
  let booked = false;
  for (const wait of CLOSE_AFTER_MS) {
    await sleep(wait);
    const s = await readStatus(intentId, signature);
    if (!s?.settled) continue;
    if (isClosed(s)) return ledgerMoved();
    if (!booked) ledgerMoved(); // booked: in the balance, and not spendable yet
    booked = true;
  }
}

/** The books and every open portfolio, told once there is something to show. */
export function announceFill() {
  ledgerMoved();
  invalidatePositions();
  notifyPortfolioChanged();
}
