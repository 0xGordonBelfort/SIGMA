// How many NFTs an amount of dollars buys. Pure (buyMath.check.ts runs every rule).

import { QUICK_AMOUNTS, textOf } from "@/components/token/phone/phoneTradeMath";

/** The far end of the slider (founder, 2026-12-27: "a slider that reaches up to 50 NFTs
 *  before purchase"). It is this screen's alone: no contract and no route has a limit. */
export const SWEEP_MOST = 50;

/** An amount is typed to the cent, so half of one is not what it falls short by. */
const HALF_A_CENT = 0.005;

/** What `count` of them come to: at `each`, or by their own prices, the cheapest first. */
export function costOf(count: number, each: number, prices?: readonly number[]): number {
  if (!prices) return count * each;
  return Math.round(prices.slice(0, Math.max(0, count)).reduce((sum, usd) => sum + usd, 0) * 100) / 100;
}

/** As many as `usd` covers at `each`, and no more than `most`. One of what is free. With
 *  prices of their own it is the cheapest it covers, one after the other. */
export function piecesFor(usd: number, each: number, most: number, prices?: readonly number[]): number {
  if (!(usd > 0) || most < 1) return 0;
  if (prices) {
    let left = usd + HALF_A_CENT;
    const dear = prices.findIndex((one) => (left -= one) < 0);
    return Math.min(most, dear < 0 ? prices.length : dear);
  }
  return each > 0 ? Math.min(most, Math.floor((usd + HALF_A_CENT) / each)) : 1;
}

/** What a price comes to on the keypad, to the nearest cent: "24", "3090.60". */
export function typedPrice(usd: number, most: number): string {
  const text = textOf(Math.round(usd * 100) / 100, most);
  return text.includes(".") ? Number(text).toFixed(2) : text;
}

/** The amounts of the lightning drawer for an NFT. One set higher in its settings than any
 *  of the three stands in place of the last: the way out for one that costs more. */
export function quickAmounts(set: number): readonly number[] {
  const last = QUICK_AMOUNTS[QUICK_AMOUNTS.length - 1];
  return set > last ? [...QUICK_AMOUNTS.slice(0, -1), set] : QUICK_AMOUNTS;
}

/** The slider's small marks: at every ten, or closer together on a short one. */
export function marksFor(most: number): number[] {
  const step = most > 20 ? 10 : most > 8 ? 5 : 1;
  return Array.from({ length: Math.ceil(most / step) - 1 }, (_, i) => (i + 1) * step);
}
