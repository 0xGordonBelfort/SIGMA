// The words for an order that nothing was built for.
//
// Nothing here decides anything. It reads what the rails and the trial run said,
// and tells the person which of a few things it was: a coin nobody can route is
// not a coin at a bad price, and neither of them is a service that did not
// answer. One copy for both directions, so a coin is refused in the same terms
// whether it is bought or sold.

import { MAX_COST_BPS } from "@/lib/execution/debridge";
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
  side === "sell"
    ? { doing: "Selling", done: "sold", under: "what it's worth", nothing: "Nothing was sold." }
    : { doing: "Buying", done: "bought", under: "what you'd pay", nothing: "Nothing was charged." };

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
 *   • A rail that answered "no route" gives its own reason, in plain words where
 *     we know it, and word for word where we do not.
 *   • Nobody answered: timeouts, a rate limit, an open breaker. Then it is the
 *     routing that is unavailable, and nobody knows a thing about the coin.
 */
export function noRoute(considered: RouteDecision["considered"], order: Ordered): Refused {
  const { done, under, nothing } = wordsFor(order.side);
  const name = order.symbol ?? "This coin";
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
      detail:
        `${name} can't be ${done} at this size right now — the only route's quote comes in ` +
        `more than ${Math.round(MAX_COST_BPS / 100)}% below ${under}, so it was refused. ${nothing}`,
    };
  }
  const said = voices.find((v) => WRAPPER.test(v))?.replace(WRAPPER, "");
  if (!said) {
    return {
      status: 422,
      code: "ROUTING_UNAVAILABLE",
      detail:
        `Routing for ${order.symbol ?? "this coin"} is unavailable right now — try again in a moment. ` +
        nothing,
    };
  }
  if (/unsupported currency|not tradable|invalid (in|out)putmint/i.test(said)) {
    return {
      status: 422,
      code: "NO_ROUTE",
      detail:
        `${name} isn't supported by the routing service yet, so it can't be ${done} from Sigma ` +
        `right now. ${nothing}`,
    };
  }
  if (/impact/i.test(said)) {
    return {
      status: 422,
      code: "ROUTE_TOO_COSTLY",
      detail:
        `${name} can't be filled at this size right now — the router says the price impact is ` +
        `too high. Try a smaller amount. ${nothing}`,
    };
  }
  if (/liquidity|no (routes?|quotes?) (found|available)/i.test(said)) {
    return {
      status: 422,
      code: "THIN_LIQUIDITY",
      detail:
        `${name} doesn't have enough liquidity for an order this size right now. Try a smaller ` +
        `amount. ${nothing}`,
    };
  }
  return {
    status: 422,
    code: "NO_ROUTE",
    detail:
      `${name} can't be ${done} right now — the routing service refused it ` +
      `("${said.slice(0, 120)}"). ${nothing}`,
  };
}

/**
 * There was a way, and the transaction that came back is not one to sign.
 *
 * It is run against the user's own wallet before it is handed over
 * (spendBound.ts), so the likeliest reason is not a malformed route. It is a
 * wallet that cannot pay the network, or a price that moved past the order's
 * floor in the second it took to ask, and then that is what it says. A run that
 * failed for anything else is not given a cause: a paused coin called "a price
 * that moved" would be tried again for ever.
 */
export function notBuilt(e: UnsafeRouteError, order: Ordered): Refused {
  const { doing, done, nothing } = wordsFor(order.side);
  const what = order.symbol ?? "this coin";
  const why = e instanceof RouteWouldFailError ? e.why : null;
  if (why === "sol") {
    return {
      status: 402,
      code: "INSUFFICIENT_SOL_FOR_RENT",
      detail: `${doing} ${what} needs a little more SOL in your Solana wallet to pay the network. ${nothing}`,
    };
  }
  if (why === "price") {
    return {
      status: 409,
      code: "PRICE_MOVED",
      detail: `The price of ${what} moved before this could be ${done}. ${nothing} Try again.`,
    };
  }
  if (why === "other") {
    return {
      status: 422,
      code: "WOULD_FAIL",
      detail:
        `${order.symbol ?? "This coin"} can't be ${done} right now. The trade was tried out first, ` +
        `and the network turned it down. ${nothing}`,
    };
  }
  return {
    status: 502,
    code: "ROUTE_REFUSED",
    detail:
      `The ${order.sameChain ? `route for ${what}` : "cross-chain route"} came back in a shape we ` +
      `won't ask you to sign. ${nothing} Try again shortly.`,
  };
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
        detail: `That isn't a coin on Solana that can be ${wordsFor(side).done}. ${wordsFor(side).nothing}`,
      };
}
