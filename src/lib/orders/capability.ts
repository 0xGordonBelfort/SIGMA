// Spot orders: what can be placed on what. Pure. capability.check.ts runs the
// whole table.
//
// The founder asked for orders on everything in the app that has a chart: a
// stock, a meme, another coin, an NFT's token (2026-12-23). An order is only
// worth keeping where a fill can follow it, so this file says, per kind of
// asset and per kind of order, what is real TODAY and refuses the rest by name
// instead of keeping an order that could never act:
//
//   a Sigma launch on Solana or Robinhood   all four kinds. Its curve or its
//                                           pool can be bought and sold from
//                                           Sigma, and its reserves are read
//                                           straight from the chain.
//   ... paired against another token        none yet: the server has no
//                                           dollar price for the other side.
//   ... not open (never went live, failed)  none.
//   ... selling only to a list of buyers    no limit buy, for an account that
//                                           is not on the list.
//   a registry stock                        a LIMIT BUY only, and only where
//                                           Sigma can deliver it: on a chain
//                                           this deployment moves money on (not
//                                           a Robinhood stock while the app is
//                                           on Robinhood's test network). An
//                                           order cannot sell one: what a wallet
//                                           holds of a stock is not read here,
//                                           and nothing proves its sale. So a
//                                           limit sell, a take profit and a stop
//                                           loss are refused: an armed stop that
//                                           cannot sell is the worst thing this
//                                           could show.
//   a token launched outside Sigma          none. By hand Sigma trades those on
//                                           Solana. An order on one would need
//                                           a price of its own, a proof of its
//                                           trade, and a place on the list that
//                                           an owner signs.
//
// When one of these becomes real, it changes here and in the gate together.

import { EXIT_COPY, refusal } from "./copy";
import type { ResolvedAsset } from "./ports";
import { ORDER_SIDE, type OrderKind, type OrderRefusal, type PriceGap } from "./types";

/** Why this kind of order cannot be placed on this asset, or null when it can. */
export function assetRefusal(asset: ResolvedAsset, kind: OrderKind): OrderRefusal | null {
  switch (asset.kind) {
    case "outside":
      return refusal("OUTSIDE_TOKEN");
    case "wrong-network":
      return refusal("WRONG_NETWORK");
    case "stock": {
      if (ORDER_SIDE[kind] === "sell") {
        return refusal("STOCK_SELL_NOT_AVAILABLE", {
          message: `A sell order can't be placed on ${asset.label}.`,
        });
      }
      if (!asset.mayBuy) {
        return refusal("STOCK_BUY_NOT_AVAILABLE", {
          message: `An order can't be placed on ${asset.label} right now.`,
        });
      }
      return null;
    }
    case "launch": {
      if (asset.paired) return refusal("PAIRED_MARKET");
      if (asset.state !== "live" && asset.state !== "graduated") return refusal("MARKET_NOT_OPEN");
      if (!asset.mayBuy && ORDER_SIDE[kind] === "buy") return refusal("BUYERS_LIST");
      return null;
    }
  }
}

/** Why a limit buy of this asset cannot carry its own take profit and stop,
 *  or null when it can: they sell, so they are only taken where a sell order
 *  is. A stock's buy carries none, or it would show a stop that cannot sell. */
export function exitsRefusal(asset: ResolvedAsset): OrderRefusal | null {
  if (asset.kind === "stock") return refusal("STOCK_SELL_NOT_AVAILABLE", { message: EXIT_COPY.notOnStock(asset.label) });
  return assetRefusal(asset, "stop-loss");
}

/**
 * Why an order cannot be placed when the asset has no price right now. Some
 * gaps are the asset's own state and refuse by name; the rest are a moment's
 * trouble and say "try again".
 */
export function gapRefusal(gap: PriceGap): OrderRefusal {
  switch (gap.gap) {
    case "presale":
      return refusal("PRESALE");
    case "paired-market":
      return refusal("PAIRED_MARKET");
    case "no-market":
    case "not-open-yet":
      return refusal("MARKET_NOT_OPEN");
    case "wrong-network":
      return refusal("WRONG_NETWORK");
    case "not-listed":
      return refusal("UNKNOWN_ASSET");
    case "between-venues":
      return refusal("PRICE_UNAVAILABLE", {
        message: "This market is moving to its pool. Try again when it's live.",
      });
    case "unreachable":
    case "no-rate":
      return refusal("PRICE_UNAVAILABLE");
  }
}

/** The table above, as data: for the design note and the gate. "ready" means
 *  the order can be placed and one slide fills it when its level is reached. */
export type Capability = "ready" | "refused";

export const CAPABILITY_TABLE: Record<
  "sigma-launch" | "paired-launch" | "stock" | "outside-token",
  Record<OrderKind, Capability>
> = {
  "sigma-launch": { "limit-buy": "ready", "limit-sell": "ready", "take-profit": "ready", "stop-loss": "ready" },
  "paired-launch": { "limit-buy": "refused", "limit-sell": "refused", "take-profit": "refused", "stop-loss": "refused" },
  stock: { "limit-buy": "ready", "limit-sell": "refused", "take-profit": "refused", "stop-loss": "refused" },
  "outside-token": { "limit-buy": "refused", "limit-sell": "refused", "take-profit": "refused", "stop-loss": "refused" },
};
