// The one way a trade opens Create Thesis (founder, 2026-12-11):
//
//   "When a user executes a trade, a toast appears — top of screen on mobile,
//    corner on desktop, fades after about six seconds. Clicking it opens the
//    Create Thesis flow pre-filled from that trade."
//   "The code must detect the trade source and route accordingly."
//
// Every trade path calls promptThesisFromTrade(prefill) once its trade has
// FILLED. The post-trade prompt (src/components/thesis/ThesisPromptHost.tsx)
// shows it, and a click opens Create Thesis pre-filled. Routing is by
// `source`, never guessed from the asset:
//
//   perp   Long / Short, pre-selected from the position side and locked to it;
//          leverage as read-only text; the exit price pre-filled from the
//          take-profit, else the stop-loss (the author can change it).
//   spot   a Sigma token bought on the curve or the DEX: Bullish / Bearish,
//          no default, the author picks.
//   stock  a registry stock token: the same as spot.
//
// The entry price always comes from the triggering trade, and is read-only.
// Every figure here is for DISPLAY: POST /api/theses re-reads the trade from
// `trade` (the venue's fill by order id, the indexed buy by signature, the
// stock intent by id) and never takes a price from the client.
//
// Pure: no React, no server import. The one side effect is the browser event
// promptThesisFromTrade dispatches.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { ThesisAssetClass, ThesisStance } from "./types";

export type ThesisTradeSource = "spot" | "stock" | "perp";

/** How the server re-reads the trade. One shape per source. */
export type ThesisTradeRef =
  /** perp: the order id on the test network (lib/thesis/perpsFill.ts). */
  | { venue: "hl-testnet"; oid: number }
  /** spot: the buy's Solana transaction (the indexed TokenTrade / DexSwap). */
  | { chain: "solana"; signature: string }
  /** stock: the buy's intent (CrossChainIntent). */
  | { intentId: string };

/** A filled trade, as its trade path hands it to the prompt. */
export interface ThesisTradePrefill {
  source: ThesisTradeSource;
  /** The traded asset by identity: PERP the venue coin ("BTC"), MEME the
   *  Sigma launch's mint, STOCK "<chain>:<address>". The display fields are
   *  optional: the prompt fills in what it is not given. */
  asset: {
    assetClass: ThesisAssetClass;
    key: string;
    chain?: DexChain | null;
    ticker?: string | null;
    name?: string | null;
    imageUrl?: string | null;
  };
  /** The fill's price in USD, per unit. Display only. */
  entryUsd?: number | null;
  /** The trade's size in USD (the bubble's Position). Display only. */
  sizeUsd?: number | null;
  /** perp only: the position's side. Pre-selected and locked. */
  side?: ThesisStance | null;
  /** perp only: the position's leverage, shown as read-only text. */
  leverage?: number | null;
  /** perp only: the order's take-profit, in USD. Pre-fills the exit price. */
  takeProfitUsd?: number | null;
  /** perp only: the order's stop-loss, in USD. Pre-fills the exit price when
   *  there is no take-profit. */
  stopLossUsd?: number | null;
  trade: ThesisTradeRef;
}

/** The browser event the prompt listens for. */
export const THESIS_PROMPT_EVENT = "sigma:thesis-prompt";

const positive = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;

const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() !== "" && v.trim().length <= max ? v.trim() : null;

/**
 * A prefill as the prompt may trust its SHAPE (its figures are display only),
 * or null. Each source has one asset class and one trade reference: a perp is
 * a PERP fill with a side, a spot buy a MEME bought on Solana, a stock buy a
 * STOCK intent. Anything else is dropped rather than guessed at.
 */
export function sanitizeTradePrefill(raw: unknown): ThesisTradePrefill | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const a = (r.asset ?? null) as Record<string, unknown> | null;
  const t = (r.trade ?? null) as Record<string, unknown> | null;
  const key = a ? str(a.key, 120) : null;
  if (!a || !t || !key) return null;
  const display = {
    chain: (str(a.chain, 20) as DexChain | null) ?? null,
    ticker: str(a.ticker, 40),
    name: str(a.name, 80),
    imageUrl: str(a.imageUrl, 2048),
  };
  const figures = { entryUsd: positive(r.entryUsd), sizeUsd: positive(r.sizeUsd) };
  switch (r.source) {
    case "perp": {
      const side = r.side === "LONG" || r.side === "SHORT" ? r.side : null;
      const oid = typeof t.oid === "number" && Number.isInteger(t.oid) && t.oid > 0 ? t.oid : null;
      if (a.assetClass !== "PERP" || !side || t.venue !== "hl-testnet" || oid == null) return null;
      return {
        source: "perp",
        asset: { assetClass: "PERP", key, ...display },
        ...figures,
        side,
        leverage: positive(r.leverage),
        takeProfitUsd: positive(r.takeProfitUsd),
        stopLossUsd: positive(r.stopLossUsd),
        trade: { venue: "hl-testnet", oid },
      };
    }
    case "spot": {
      const signature = str(t.signature, 128);
      if (a.assetClass !== "MEME" || t.chain !== "solana" || !signature) return null;
      return { source: "spot", asset: { assetClass: "MEME", key, ...display, chain: "solana" }, ...figures, trade: { chain: "solana", signature } };
    }
    case "stock": {
      const intentId = str(t.intentId, 64);
      if (a.assetClass !== "STOCK" || !intentId) return null;
      return { source: "stock", asset: { assetClass: "STOCK", key, ...display }, ...figures, trade: { intentId } };
    }
    default:
      return null;
  }
}

/** A perp prefill's exit price: the take-profit, else the stop-loss, else none.
 *  The side stays the position's, so a long settles YES above whichever it
 *  is, a short below. */
export function exitFromPrefill(p: ThesisTradePrefill): number | null {
  if (p.source !== "perp") return null;
  return p.takeProfitUsd ?? p.stopLossUsd ?? null;
}

/** Hand a filled trade to the post-trade prompt. Safe to call anywhere: a
 *  server render, or a page without the prompt, is a no-op. */
export function promptThesisFromTrade(prefill: ThesisTradePrefill): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ThesisTradePrefill>(THESIS_PROMPT_EVENT, { detail: prefill }));
}
