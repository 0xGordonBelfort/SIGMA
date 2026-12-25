// The five percent a buy in a thesis market pays, and who it goes to.
//
// Founder, 2026-12-11: "Thesis rake is five percent total. Sigma takes three
// percent. The remaining two percent splits one to the author and one to the
// market creator. If the author creates their own market in the same creation
// flow before executing, they collect both one-percent shares". And 2026-12-24,
// of the markets a phone opens: "You can put a thesis market on any trade or
// any token on any chain we service. Make sure the fee split is piped in."
//
// THE SUM AND THE SPLIT ARE THE ORDER BOOK'S (lib/thesis/book, the engine both
// escrows run), so a buy comes to the same shares and the same three legs in
// the app's ledger as it does on chain. The fee is five percent of what the
// shares cost and comes out of the dollars put in: of $105, $100 buys shares
// and $5 is the fee. A seed is a buy like any other. A sale pays nothing.
//
// Thesis markets only: the app's other markets keep their own terms.
//
// Pure and client-safe. fee.check.ts runs it.

import { split } from "./book/math";
import { BPS, CREATOR_IS_AUTHOR, THREE_ONE_ONE, type Legs } from "./book/types";

const MICRO = 1_000_000;

/** The fee, in percent of what the shares cost. */
export const THESIS_FEE_PCT = THREE_ONE_ONE.rakeBps / 100;

/** The rates a thesis market's row keeps: Sigma's leg, and the two people's
 *  together, the thesis's author and whoever opened the market. */
export const THESIS_FEE_ROW = {
  platformFeeBps: THREE_ONE_ONE.rakeBps - THREE_ONE_ONE.authorBps - THREE_ONE_ONE.creatorBps,
  creatorFeeBps: THREE_ONE_ONE.authorBps + THREE_ONE_ONE.creatorBps,
} as const;

/** What `usd` dollars put on a side come to, in millionths of a dollar: how
 *  much of them buys shares, and the fee. */
export function feeOf(usd: number): { value: bigint; fee: bigint } {
  const paid = BigInt(Math.round(usd * MICRO));
  const value = (paid * BPS) / (BPS + BigInt(THREE_ONE_ONE.rakeBps));
  return { value, fee: paid - value };
}

/** Who a fee goes to. Somebody who opens the market on their own thesis has
 *  both people's legs, in one. */
export const feeLegs = (fee: bigint, authorOpened: boolean): Legs => split(fee, authorOpened ? CREATOR_IS_AUTHOR : THREE_ONE_ONE);

/** The shares `usd` dollars buy of a side at `price`, the fee paid. Each pays
 *  $1 if that side is right. */
export function thesisShares(usd: number, price: number): number {
  return usd > 0 && price > 0 && price < 1 ? Number(feeOf(usd).value) / MICRO / price : 0;
}
