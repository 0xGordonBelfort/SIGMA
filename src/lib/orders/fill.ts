// Spot orders: what a fill hands the engine, and how a reported trade is
// named. Pure. fill.check.ts runs both.
//
// ── WHAT A FILL IS ──
// When an order's level is reached, the fill is a MARKET trade through the
// same engine the ticket uses (the bonding curve, the pool, the stock rail),
// for the order's size, with Sigma's slippage limit, signed in the owner's
// browser. So an order here is a watched price that prepares a trade,
// not a resting order at an exact price: a curve and a pool have no order
// book to rest one in. What it pays and earns is exactly what that market
// trade pays and earns, because it IS that trade; this folder adds no fee and
// no reward of its own.

import { FOUND_TRADE_ALL_OF_IT } from "./constants";
import type { EvidenceResult, MetTrade } from "./ports";
import { ORDER_SIDE, type FillPlan, type FillSizing, type OrderAssetKind, type OrderRecord } from "./types";
import { coinDecimals, inWhole } from "./units";

/** So many whole tokens, where that is what a sell's slide sells: what the server
 *  counted out for that slide, or its order's own size. Null where it is sized
 *  another way. */
export const tokensOf = (order: Pick<OrderRecord, "sizeTokens" | "fillTokens">): number | null => order.fillTokens ?? order.sizeTokens;

/** What a limit buy pays, in dollars: its own, or what was set aside for it in its
 *  chain's coin, where that is worth less by now (types.ts `payMostRaw`). `coinUsd`:
 *  what one of that coin is worth; left out, nobody can say. */
export function paysUsd(order: Pick<OrderRecord, "chain" | "sizeUsd" | "payMostRaw">, coinUsd: number | undefined): number {
  const usd = order.sizeUsd ?? 0;
  if (order.payMostRaw === null || coinUsd === undefined) return usd;
  return Math.min(usd, inWhole(order.payMostRaw, coinDecimals(order.chain)) * coinUsd);
}

/** The trade to prepare for an order whose level was reached. `priceUsd`: what
 *  the asset trades at NOW, by the server's own reading, and `coinUsd` its chain's
 *  coin in the same one (a launch's). */
export function planFill(
  order: Pick<OrderRecord, "kind" | "chain" | "levelUsd" | "sizeUsd" | "payMostRaw" | "sizePct" | "sizeTokens" | "fillTokens" | "slippageBps">,
  priceUsd: number,
  coinUsd?: number
): FillPlan {
  const side = ORDER_SIDE[order.kind];
  const tokens = tokensOf(order);
  let sizing: FillSizing;
  if (side === "buy") {
    // A buy is always dollars (rules.ts refuses any other).
    if (order.sizeUsd === null) throw new Error("a buy order with no dollar size");
    sizing = { usd: paysUsd(order, coinUsd) };
  } else if (tokens !== null) {
    // What one buy brought in, or what there is beside another plan's, in
    // tokens: in dollars it would be more of them, or fewer, by the time the
    // engine has turned it back.
    sizing = { tokens };
  } else if (order.sizeUsd !== null) {
    // Dollars' worth when the trade is made.
    sizing = { usd: order.sizeUsd };
  } else {
    // A share of whatever is held when the trade is made.
    sizing = { pct: order.sizePct ?? 100 };
  }
  return {
    side,
    sizing,
    slippagePct: order.slippageBps / 100,
    levelUsd: order.levelUsd,
    priceUsd,
  };
}

/**
 * How many a sell of `tokens` takes from a holding of `held`, for the engine
 * that makes it: `held` is read AS IT TRADES, never what a page read a while
 * ago. Never more than is held. And all of it where what would be left is a
 * crumb: that buy is the whole position then (the usual case), and a token that
 * keeps a part of each transfer is still sold out. Where the answer IS `held` the
 * engine sells its whole raw balance, and never this number turned back into
 * base units: that can come out a hair over what is there, and the sale fails.
 */
export function tokensToSell(tokens: number, held: number): number {
  if (!(tokens > 0) || !(held > 0)) return 0;
  return tokens >= held * FOUND_TRADE_ALL_OF_IT ? held : tokens;
}

// ── Naming the trade a browser reports ──
//
// A Solana trade is its signature, an EVM trade its hash. Kept as `sig:…` or
// `tx:…` so that one column holds either and the same trade can never prove
// two orders. A stock buy the server found by itself, where the rail gave no
// signature, is named by its own record: `intent:…` (never made from what a
// browser reports).

const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const EVM_HASH = /^0x[0-9a-fA-F]{64}$/;
const INTENT_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The kept name of a stock buy's own record. */
export function intentFillRef(intentId: string): string | null {
  return INTENT_ID.test(intentId) ? `intent:${intentId}` : null;
}

/**
 * The kept name of a reported trade on this chain, or null when what was
 * reported is not a signature or a hash at all.
 *
 * A STOCK is bought on a rail that pays from Solana whatever chain the stock
 * lives on, so the id its buy gives may be a Solana signature on a Base stock.
 * For a stock either shape is taken for what it is. (Proof of it is looked up
 * in the buy's own record, which knows both of its transactions.)
 */
export function makeFillRef(chain: string, reported: string, assetKind?: OrderAssetKind): string | null {
  const raw = reported.trim();
  const solana = SOLANA_SIGNATURE.test(raw) ? `sig:${raw}` : null;
  const evm = EVM_HASH.test(raw) ? `tx:${raw.toLowerCase()}` : null;
  if (assetKind === "stock") return solana ?? evm;
  return chain === "solana" ? solana : evm;
}

export function parseFillRef(ref: string): { kind: "sig" | "tx" | "intent"; value: string } | null {
  if (ref.startsWith("intent:")) {
    const value = ref.slice(7);
    return INTENT_ID.test(value) ? { kind: "intent", value } : null;
  }
  if (ref.startsWith("sig:")) {
    const value = ref.slice(4);
    return SOLANA_SIGNATURE.test(value) ? { kind: "sig", value } : null;
  }
  if (ref.startsWith("tx:")) {
    const value = ref.slice(3);
    return EVM_HASH.test(value) ? { kind: "tx", value } : null;
  }
  return null;
}

/** A trade that proves, as the service is asked whose it is (ports.ts). */
export function metOf(r: Extract<EvidenceResult, { state: "confirmed" }>): MetTrade {
  return { ref: r.ref, ...(r.names ? { names: r.names } : {}), madeAt: r.madeAt ?? r.at, size: r.size ?? null, wallet: r.wallet ?? null };
}
