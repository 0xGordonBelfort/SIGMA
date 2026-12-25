// WHAT A PERPS ORDER HANDS THE POST-TRADE PROMPT (src/lib/thesis/
// postTradePrompt.ts), decided from the venue's own answer to the order.
//
// PerpsTicket's trade() runs this on every answer and hands what it returns
// to promptAfterTrade. A fill prompts when:
//   • the request was answered "ok" and the venue FILLED the order, wholly or
//     in part, at a price it reported (a resting order prompts nothing; a
//     refusal or an error prompts nothing);
//   • on the signed-in tester's own account (never the shared test wallet);
//   • and it OPENED a position or ADDED to one: never one that reduced,
//     closed or flipped a position (the server refuses a thesis from those),
//     and never when the account had not been read before the send.
// Both of the ticket's buttons send through trade(): the action button and
// an instant-buy chip alike, so any such execution prompts.
//
// The figures are the venue's answer and only draw Create Thesis's bubble:
// POST /api/theses re-reads the fill by its order id. Pure; never throws.
import type { PostTrade } from "../../lib/thesis/postTradePrompt";
import { describeCoin, tickerOf, venueIconUrl } from "./marketNames";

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
  /** What became of the Take Profit and the Stop Loss sent with it. */
  attached?: readonly { kind: "tp" | "sl"; ok: boolean; triggerPx: string }[];
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

export function fillPostTrade(i: {
  /** The order's request was answered "ok". */
  ok: boolean;
  order: FillAnswer | null | undefined;
  coin: string;
  /** The side the order was sent with. */
  buy: boolean;
  /** The signed-in tester's own account, not the shared test wallet. */
  ownAccount: boolean;
  /** The position in this market before the send, in coin (negative for a
   *  short, 0 for none); null when the account had not been read. */
  priorSize: number | null;
  /** The multiple the ticket showed as the order went out; null when none. */
  leverage: number | null;
}): PostTrade | null {
  try {
    const o = i.order;
    if (!i.ok || !o || o.status !== "filled" || !o.avgPx) return null;
    if (!i.ownAccount || i.priorSize == null) return null;
    // Opened or added to: flat before, or already on the order's side.
    if (!(i.priorSize === 0 || (i.buy ? i.priorSize > 0 : i.priorSize < 0))) return null;
    const filled = o.partFilled === undefined ? Number(o.size) : o.partFilled == null ? null : Number(o.partFilled);
    const entryUsd = Number(o.avgPx);
    if (!positive(filled) || !positive(entryUsd)) return null;
    if (!Number.isSafeInteger(o.oid) || o.oid <= 0) return null;
    const side = i.buy ? "LONG" : "SHORT";
    // A level the venue refused is no exit.
    const takeProfitUsd = Number(o.attached?.find((a) => a.kind === "tp" && a.ok)?.triggerPx);
    return {
      kind: "perp",
      id: `hl-testnet:${o.oid}`,
      side,
      asset: {
        assetClass: "PERP",
        key: i.coin,
        name: describeCoin(i.coin, null).name ?? tickerOf(i.coin),
        ticker: `${tickerOf(i.coin)}-PERP`,
        imageUrl: venueIconUrl(i.coin),
        chain: "hyperevm",
      },
      fill: {
        venue: "hl-testnet",
        oid: o.oid,
        coin: i.coin,
        side,
        entryUsd,
        sizeUsd: entryUsd * filled,
        leverage: positive(i.leverage) ? i.leverage : null,
        takeProfitUsd: positive(takeProfitUsd) ? takeProfitUsd : null,
      },
    };
  } catch {
    return null;
  }
}
