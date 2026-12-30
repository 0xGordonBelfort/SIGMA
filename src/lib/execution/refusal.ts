// The words for an order that nothing was built for.
//
// Nothing here decides anything. It reads what the rails and the trial run said,
// and tells the person what they can do about it: try again, try less, or
// nothing. HOW A TRADE GETS WHERE IT GOES IS NOT SAID (founder, 2026-12-29: "You
// buy whatever you want ... that all happens o[n] the back end and the user is
// never the wiser"): no route, no bridge, no network, no SOL that is short. Those
// are under the code and in the log. One copy for both directions, so a coin is
// refused in the same terms whether it is bought or sold.

import type { OrderSide } from "@/lib/execution/orderSide";
import type { RouteDecision } from "@/lib/execution/router";
import type { CoinMarket } from "@/lib/execution/solana/outsideCoin";
import { RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import type { UnsafeRouteError } from "@/lib/execution/types";

export type Refused = { status: number; code: string; detail: string };

/** The order, as the person who placed it would name it. */
export type Ordered = {
  side: OrderSide;
  /** Its ticker. Null where only an address is known. */
  symbol: string | null;
  /** One transaction on Solana, with dollars on one side of it. */
  sameChain: boolean;
};

const wordsFor = (side: OrderSide) =>
  side === "sell" ? { done: "sold", nothing: "Nothing was sold." } : { done: "bought", nothing: "Nothing was charged." };

/** Something of ours, or of the network's, that the next try may not meet. */
export function notNow({ side, symbol }: Pick<Ordered, "side" | "symbol">): string {
  const { done, nothing } = wordsFor(side);
  return `${symbol ?? "This coin"} can't be ${done} right now. ${nothing} Try again in a moment.`;
}

/** Not all of the balance can pay for this one. To the cent, and never a cent more
 *  than there is. */
export function onlySoMuch(microUsd: bigint): string {
  const usd = (Number(microUsd / 10_000n) / 100).toFixed(2);
  return `Only $${usd} of your balance can be used for this right now. Nothing was charged.`;
}

/** A rail's own words come wrapped in ours, "NoRouteError: no route: ", and only
 *  the rail's are for a person to read. */
const WRAPPER = /^(NoRouteError: )?no route: /;

/**
 * No rail has a way.
 *
 *   • A quote dropped at the cost ceiling: the way exists, and values the fill
 *     far below what is paid. NOT necessarily a thin market. Measured
 *     2026-11-24, SNDK's pool filled within 33 bps of the middle while the rail
 *     priced its ×8 token per share and so reported an 87% loss. So the sentence
 *     claims only what is known.
 *   • A rail that answered "no route" gives its own reason. Its own words go to
 *     support, beside these (the route's `railReason`).
 *   • Nobody answered: timeouts, a rate limit, an open breaker. Then nobody knows
 *     a thing about the coin, and the next try may be answered.
 */
export function noRoute(considered: RouteDecision["considered"], order: Ordered): Refused {
  const { done, nothing } = wordsFor(order.side);
  const name = order.symbol ?? "This coin";
  const tooMuch = `${name} can't be ${done} at this size right now. ${nothing} Try a smaller amount.`;
  // ── ON ONE CHAIN THE FIRST RAIL SPEAKS FOR THE ORDER ──
  // The second one serves only part of what it does, so its "unsupported" says
  // nothing about the coin. And when the first did not answer at all, the
  // honest answer is that nobody knows.
  const voices = (
    order.sameChain ? considered.filter((c) => c.provider === "SIGMA_SOLANA") : considered
  ).map((c) => c.rejected ?? "");

  if (voices.some((v) => v.includes("ceiling"))) {
    return {
      status: 422,
      code: "ROUTE_TOO_COSTLY",
      detail: `${name} can't be ${done} at a fair price right now. ${nothing} Try a smaller amount.`,
    };
  }
  const said = voices.find((v) => WRAPPER.test(v))?.replace(WRAPPER, "");
  if (!said) {
    return {
      status: 422,
      code: "ROUTING_UNAVAILABLE",
      detail: notNow(order),
    };
  }
  if (/unsupported currency|not tradable|invalid (in|out)putmint/i.test(said)) {
    return {
      status: 422,
      code: "NO_ROUTE",
      detail: `${name} can't be ${done} on Sigma right now. ${nothing}`,
    };
  }
  if (/impact/i.test(said)) {
    return {
      status: 422,
      code: "ROUTE_TOO_COSTLY",
      detail: tooMuch,
    };
  }
  if (/liquidity|no (routes?|quotes?) (found|available)/i.test(said)) {
    return {
      status: 422,
      code: "THIN_LIQUIDITY",
      detail: tooMuch,
    };
  }
  return {
    status: 422,
    code: "NO_ROUTE",
    detail: `${name} can't be ${done} right now. ${nothing}`,
  };
}

/**
 * There was a way, and the transaction that came back is not one to sign.
 *
 * It is run against the user's own wallet before it is handed over
 * (spendBound.ts), so the likeliest reason is not a malformed route. It is a price
 * that moved past the order's floor in the second it took to ask, and then that is
 * what it says; or a wallet that cannot pay the network, which is ours to solve and
 * not said. A run that failed for anything else is not said to be worth another try:
 * a paused coin would be tried again for ever.
 */
export function notBuilt(e: UnsafeRouteError, order: Ordered): Refused {
  const { done, nothing } = wordsFor(order.side);
  const why = e instanceof RouteWouldFailError ? e.why : null;
  if (why === "sol") return { status: 402, code: "INSUFFICIENT_SOL_FOR_RENT", detail: notNow(order) };
  if (why === "price") {
    return {
      status: 409,
      code: "PRICE_MOVED",
      detail: `The price of ${order.symbol ?? "this coin"} moved before this could be ${done}. ${nothing} Try again.`,
    };
  }
  if (why === "other") {
    return {
      status: 422,
      code: "WOULD_FAIL",
      detail: `${order.symbol ?? "This coin"} can't be ${done} right now. ${nothing}`,
    };
  }
  return { status: 502, code: "ROUTE_REFUSED", detail: notNow(order) };
}

/** The price it came back with does not hold up (priceCheck.ts). What happened, and
 *  nothing about how we know. */
export function priceRefused(tooFar: boolean, side: OrderSide): Refused {
  const end = `so nothing was ${wordsFor(side).done}.`;
  return tooFar
    ? {
        status: 422,
        code: "PRICE_TOO_FAR",
        detail: `The price for this amount is too far ${side === "sell" ? "below" : "above"} the market, ${end}`,
      }
    : { status: 503, code: "PRICE_NOT_CONFIRMED", detail: `We can't confirm this price right now, ${end}` };
}

/** A same-chain order for something that is not traded on the rail. */
export function notOutside(market: Exclude<CoinMarket, "outside">, side: OrderSide): Refused {
  return market === "sigma"
    ? {
        status: 400,
        code: "USE_EXISTING_DEX",
        detail: "This coin has its own market on Sigma and is traded there directly.",
      }
    : {
        status: 400,
        code: "NOT_A_COIN",
        detail: `That isn't a coin that can be ${wordsFor(side).done}. ${wordsFor(side).nothing}`,
      };
}
