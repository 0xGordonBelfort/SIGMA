// Which way an order runs: dollars out, or dollars in.
//
// Pure, and shared by the server, the sidecars and the screens.

import { assetFor } from "@/lib/ledger/assets";
import { chainForCaip2 } from "@/lib/wallets/chains";

/**
 * "buy" spends the user's dollars: they are reserved in the ledger before
 * anybody signs, and booked out when the trade lands.
 *
 * "sell" spends a coin the user holds in their own wallet. Nothing is reserved,
 * because the ledger never counted that coin; the dollars it brings are
 * credited when they arrive, like any other arrival.
 *
 * Moving dollars from one chain to another is a "buy": both ends are dollars,
 * and the first end is spent.
 */
export type OrderSide = "buy" | "sell";

export type OrderLegs = {
  sellCaip2: string;
  sellToken: string;
  buyCaip2: string;
  buyToken: string;
};

/** Is this token the dollar the ledger holds on that chain? */
export function isLedgerDollar(caip2: string, token: string): boolean {
  const chain = chainForCaip2(caip2);
  return !!chain && assetFor(chain).address.toLowerCase() === token.toLowerCase();
}

export function orderSide(o: OrderLegs): OrderSide {
  return isLedgerDollar(o.buyCaip2, o.buyToken) && !isLedgerDollar(o.sellCaip2, o.sellToken)
    ? "sell"
    : "buy";
}
