// Spot orders: is the money for an order there, and is there anything for it to
// sell? Asked as it is placed, off one reading of its owner's wallet (ports.ts
// `Purse`). Pure: no clock and no network. funds.check.ts runs every branch.
//
// NOTHING IS LOCKED. A wallet is its owner's: what an order was placed on can be
// spent by hand, or sent away, a minute later. So "set aside" is a count and not
// a hold. One dollar is not promised to two orders that wait, nor one token to
// two plans: an order that would do either is refused. Whether it is all still
// there is asked again when the order is filled.
//
// IN DOLLARS, AND IN A COIN. An order is in dollars, and what pays for a launch is
// its chain's own coin. So a buy's dollars are counted out in that coin as it is
// placed (`payMostRaw`), and that much is its own from then on, whatever the coin is
// worth by the day. What is there and whose it is, is counted in book.ts. Where that is
// too little, the page is asked to make what is missing of its owner's dollars, and asks
// for the order once more (dollars.ts).

import { less, lesser, type Counted, type SwappedFor } from "./book";
import { MONEY_SLACK, SWAPPED_SLACK } from "./constants";
import { FUNDS_COPY, refusal } from "./copy";
import { leftNothing } from "./exits";
import type { CoinHeld, Purse } from "./ports";
import type { OrderRecord, OrderRefusal } from "./types";
import { baseUnits, coinDecimals, inWhole } from "./units";

/** Under a hundredth of a cent, two sums of dollars are the same. */
const SAME = 1e-4;

// ── In the chain's coin ──

/** Not there: how much of the coin is missing (with that much more there, it is), and how
 *  much the order needs in all.
 *  `soon`: that may only seem so. Something has moved since the wallet was read; or what
 *  is there may have come in for another order, or be the owner's own; or one of the
 *  orders that wait seems to have been paid for already ("doubt"), or may have been, though
 *  all that they have set aside is still there ("perhaps"). */
export interface Short {
  ok: false;
  missing: bigint;
  needs: bigint;
  soon: "moved" | "others" | "doubt" | "perhaps" | null;
  message: string;
}

/** `swappedRaw`: how much of that comes out of the rest (book.ts). The network fee stays
 *  there, for whichever trades first. */
export type Paid = { ok: true; payMostRaw: bigint; swappedRaw: bigint } | Short;

const part = (units: bigint, of: number): bigint => (units * BigInt(Math.round(of * 10_000))) / 10_000n;

/**
 * Can this buy be paid for? And with how much of its chain's coin.
 *
 * It counts on what is nobody else's. What was swapped for it is its own (`its.brought`),
 * as long as no other has taken it, and whatever the others are short of: an order pays for
 * itself and never for another. (But for what their trades cost. That may lie in the rest,
 * and stays there; and where it does not, it is swapped with what is missing here.) And of
 * what else is there, what may have come in for others by now is theirs. (All of it came
 * in, or none: so where there is less than that, it has not.) What is on its way back into
 * dollars is there for nobody.
 *
 * What it takes is of dollars first, as far as any of what is there may be: of the rest, and
 * of swaps of which nobody has said yet what came of them. Then no coin is counted twice,
 * once for this order and once again when somebody does say so. (It may bring in a little
 * more than was asked for.)
 *
 * It may fall short by a little: the page works its dollars out at the coin's rate as it
 * read it, and the server at its own. (It cannot be told from here whether a wallet that
 * is short by less than that has the fee: an order for all there is can pass without. The
 * page has the one figure that its own ticket goes by, keeps the fee back from it, and is
 * the one to say so.) And what was swapped was as much of the coin as it needed then,
 * which by now may be worth less: it is for what is there. But for no less of the COIN
 * than that (`its.needed`): what came in may not be shown yet.
 */
export function canPay(held: CoinHeld, order: { chain: string; sizeUsd: number }, c: Counted, its: SwappedFor): Paid {
  const size = baseUnits(order.sizeUsd / held.usd, coinDecimals(order.chain), true);
  const needs = size + held.keep;
  const least = (its.needed >= part(needs, 1 - SWAPPED_SLACK) ? lesser(its.needed, needs) : needs) - part(size, MONEY_SLACK);
  const there = c.there - c.leaving;
  const mayBeOfDollars = (unsaid: bigint) => less(c.rest + part(unsaid, 1 + SWAPPED_SLACK), 0n);
  // (The rest is less than nothing where another order has some of what is not said yet.)
  const untold = its.others.reduce((all, units) => all + units, its.unsaid);
  const rest = lesser(c.rest < 0n ? mayBeOfDollars(untold) : c.rest, there);
  const costs = (aside: bigint) => lesser(c.fees, less(aside, there - rest));
  const ownOf = (aside: bigint, others: readonly bigint[]) => {
    const [free, brought] = [less(there, aside), lesser(its.brought, less(rest, costs(aside)))];
    const fits = (units: bigint) => brought + units <= free;
    const own = others.filter(fits).reduce((all, units) => less(all, units), free);
    return { own: own > brought ? own : brought, unsaid: others.reduce((all, units) => (fits(units) ? all : all + units), its.unsaid) };
  };
  const enough = (own: bigint) => own > held.keep && own >= least;
  const { own, unsaid } = ownOf(c.aside, its.others);
  if (enough(own)) {
    const payMostRaw = lesser(size, own - held.keep);
    return { ok: true, payMostRaw, swappedRaw: lesser(mayBeOfDollars(unsaid), payMostRaw) };
  }
  const paidAlready = enough(ownOf(c.aside - c.doubt, []).own);
  const usd = (units: bigint) => inWhole(units, coinDecimals(order.chain)) * held.usd;
  return {
    ok: false,
    missing: needs - own + less(costs(c.aside), rest),
    needs,
    soon: c.moved ? "moved" : enough(ownOf(c.aside, []).own) ? "others" : !paidAlready ? null : there < c.aside ? "doubt" : "perhaps",
    message: enough(there) ? FUNDS_COPY.beside(usd(c.aside), usd(needs), usd(there)) : FUNDS_COPY.short(usd(needs), usd(there)),
  };
}

/** Is there enough for a sell's network fee? (It may come out of what is for the buys that
 *  wait: whichever trades first has it.) */
export function canPayFee(held: CoinHeld, c: Counted): { ok: true } | Short {
  const own = c.there - c.leaving;
  if (own >= held.keep) return { ok: true };
  return { ok: false, missing: held.keep - own, needs: held.keep, soon: c.moved ? "moved" : null, message: FUNDS_COPY.noFee };
}

// ── In dollars ──

/** Why the account's balance does not pay for this stock, or null. An order's dollars are
 *  all that its buy takes, with Sigma's fee among them. `waiting`: the other buys that it
 *  is to pay for. */
export function cannotPay(
  { usd }: NonNullable<Purse["balance"]>,
  order: Pick<OrderRecord, "sizeUsd">,
  waiting: readonly Pick<OrderRecord, "sizeUsd">[]
): OrderRefusal | null {
  const [needs, ...others] = [order, ...waiting].map((o) => o.sizeUsd ?? 0);
  const aside = others.reduce((sum, n) => sum + n, 0);
  if (usd - aside + SAME >= needs) return null;
  return refusal("NOT_ENOUGH_FUNDS", { message: usd + SAME >= needs ? FUNDS_COPY.beside(aside, needs, usd) : FUNDS_COPY.short(needs, usd) });
}

// ── In tokens ──

/** Of the tokens a wallet holds, those that no other plan is to sell (`aside`,
 *  exits.ts `setAside`). What is left over by rounding is none. */
export function ownTokens(held: number, aside: number): number {
  const own = held - aside;
  return own > 0 && !leftNothing(own / held) ? own : 0;
}

/** Why there is nothing here for this sell to sell, or null. */
export function cannotSell(held: number, order: Pick<OrderRecord, "sizeUsd" | "levelUsd">, aside: number): OrderRefusal | null {
  if (!(held > 0)) return refusal("NOTHING_TO_SELL");
  const own = ownTokens(held, aside);
  if (own === 0) return refusal("NOTHING_TO_SELL", { message: FUNDS_COPY.allPlanned });
  const worth = own * order.levelUsd;
  if (order.sizeUsd === null || worth + order.sizeUsd * MONEY_SLACK + SAME >= order.sizeUsd) return null;
  return refusal("NOT_ENOUGH_FUNDS", { message: FUNDS_COPY.lessThanAsked(worth, own < held) });
}
