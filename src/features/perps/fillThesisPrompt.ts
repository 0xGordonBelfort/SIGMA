// WHAT THE ORDER TICKET HANDS THE POST-TRADE PROMPT AFTER A FILL (founder,
// 2026-12-11: "When a user executes a trade, a toast appears … Clicking it
// opens the Create Thesis flow pre-filled from that trade." Of a perp: "A
// perp trade toast auto-fills entry price, leverage, and pre-selects long or
// short based on the position side — the author only sets the exit." The
// exit pre-fills from the take-profit, else the stop-loss, attached to the
// trade.)
//
// PerpsTicket's trade() runs this on the venue's answer to an order and hands
// what it returns to promptThesisFromTrade (src/lib/thesis/prefill.ts). Three
// things are decided here, and all three are the ticket's to know.
//
// WHETHER A FILL PROMPTS AT ALL. The rules the ticket has had since the popup
// this replaces (2026-12-07), unchanged:
//   • the venue FILLED the order, wholly or in part, at a price it reported
//     (a resting order prompts nothing);
//   • it was sent by the action button (an instant-buy chip never prompts);
//   • on the signed-in tester's own account (never the shared test wallet);
//   • and it OPENED a position or ADDED to one: never one that reduced,
//     closed or flipped a position, and never when the account had not been
//     read before the send (not known is not "opened").
//
// WHICH TAKE-PROFIT AND STOP-LOSS. The levels an order is SENT with are not
// always levels the position HAS: the venue can fill the order and refuse a
// level, and the ticket's result line then says "Take Profit not set". Only a
// level the venue accepted goes to the prompt, at the trigger price in the
// venue's answer (the typed level rounded to the market's step), so the exit
// price it pre-fills is one the position really carries.
//
// WHAT THE LEVERAGE IS (fillLeverage). The venue's own figure or nothing:
// the open position's when the order added to one, else the account's
// setting for the market, asked for then. Never the slider's remembered
// number, which is what this browser last chose and not what the account
// holds.
//
// Every figure is for display. POST /api/theses re-reads the fill by its
// order id and takes no price from the browser.
//
// Pure, apart from the read fillLeverage is handed. fillThesisPrompt.check.ts
// runs both. Nothing here sends, signs or holds a key.
import type { ThesisTradePrefill } from "@/lib/thesis/prefill";

/** The venue's answer to an order, as much of it as this reads (hl/exec.ts
 *  OrderResult). */
export interface FillAnswer {
  status: string;
  oid: number;
  /** The size SENT, in coin. */
  size: string;
  /** Set only when the venue filled less than `size`: what it did fill, or
   *  null when it did not say. */
  partFilled?: string | null;
  avgPx?: string;
  /** One entry per Take Profit / Stop Loss sent with the order: whether the
   *  venue accepted it, and the trigger price it was sent at. */
  attached?: readonly { kind: "tp" | "sl"; ok: boolean; triggerPx?: string }[];
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The prefill for the post-trade prompt, without its leverage (fillLeverage
 *  below), or null when this order prompts nothing. Never throws, whatever
 *  shape the answer has. */
export function fillThesisPrompt(i: {
  /** The order's request was answered "ok". */
  ok: boolean;
  order: FillAnswer | null | undefined;
  coin: string;
  /** The side the order was sent with. */
  buy: boolean;
  /** Sent by the action button, not by an instant-buy chip. */
  fromActionButton: boolean;
  /** The signed-in tester's own account, not the shared test wallet. */
  ownAccount: boolean;
  /** The position in this market before the send, in coin (negative for a
   *  short, 0 for none); null when the account had not been read. */
  priorSize: number | null;
  /** The levels the order was SENT with, in USD; null for none. */
  takeProfit: number | null;
  stopLoss: number | null;
}): ThesisTradePrefill | null {
  const o = i.order;
  if (!i.ok || !o || o.status !== "filled" || !o.avgPx) return null;
  if (!i.fromActionButton || !i.ownAccount) return null;
  // Opened or added to: flat before, or already on the order's side.
  if (i.priorSize == null) return null;
  if (!(i.priorSize === 0 || (i.buy ? i.priorSize > 0 : i.priorSize < 0))) return null;
  // What filled, in coin: all of it, or the part the venue reported.
  const filled = o.partFilled === undefined ? Number(o.size) : o.partFilled == null ? null : Number(o.partFilled);
  const entryUsd = Number(o.avgPx);
  if (!positive(filled) || !positive(entryUsd)) return null;
  if (!Number.isSafeInteger(o.oid) || o.oid <= 0) return null;
  // A level counts only when the venue ACCEPTED it, and at the price the
  // venue was sent: the trigger price in its answer, which is the typed level
  // rounded to the market's own step (the level as typed stands in only if
  // the answer carries no price). (The answer is read defensively: this runs
  // inside the ticket's send, where anything thrown would be reported as "no
  // reply" about a filled order.)
  const legs: readonly unknown[] = Array.isArray(o.attached) ? o.attached : [];
  const carried = (kind: "tp" | "sl", sent: number | null): number | null => {
    for (const a of legs) {
      const leg = a as { kind?: unknown; ok?: unknown; triggerPx?: unknown } | null;
      if (leg == null || leg.kind !== kind || leg.ok !== true) continue;
      const px = typeof leg.triggerPx === "string" && leg.triggerPx.trim() !== "" ? Number(leg.triggerPx) : null;
      return positive(px) ? px : positive(sent) ? sent : null;
    }
    return null;
  };
  return {
    source: "perp",
    asset: { assetClass: "PERP", key: i.coin },
    entryUsd,
    sizeUsd: entryUsd * filled,
    side: i.buy ? "LONG" : "SHORT",
    leverage: null,
    takeProfitUsd: carried("tp", i.takeProfit),
    stopLossUsd: carried("sl", i.stopLoss),
    trade: { venue: "hl-testnet", oid: o.oid },
  };
}

/** The position's leverage for the prompt: `held` (the open position's own,
 *  from the account as read before the send) when there is one, else what
 *  `read` answers (the account's setting for the market). Null when neither
 *  is a real figure. Never rejects: the prompt goes out without a leverage
 *  rather than not at all. */
export async function fillLeverage(
  held: number | null | undefined,
  read: () => Promise<number | null>
): Promise<number | null> {
  if (positive(held)) return held;
  try {
    const v = await read();
    return positive(v) ? v : null;
  } catch {
    return null;
  }
}
