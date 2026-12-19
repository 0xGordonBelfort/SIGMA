// R10: settlement. Resolved: one USDC unit per share of the winning side. Voided:
// each key's paid_value while any_transfer is false, else half its YES + NO.
// Unwithdrawn credit is added in every case. The legs are paid out on every
// ending, voids too, so no payout ever includes rake.

import { cloneMarket, legsTotal, type Market, type Position } from "./engine";
import { add } from "./math";
import { BookError, type Legs } from "./types";

export type Ending = "YES" | "NO" | "VOID";
export const ENDINGS: readonly Ending[] = Object.freeze(["YES", "NO", "VOID"] as const);

/** R10: resolve an open market for a winner. */
export function resolve(m: Market, yesWins: boolean): void {
  if (m.status !== "open") throw new BookError("MarketNotOpen");
  m.status = yesWins ? "resolved_yes" : "resolved_no";
}

/** R10: void an open market (the override). */
export function voidMarket(m: Market): void {
  if (m.status !== "open") throw new BookError("MarketNotOpen");
  m.status = "voided";
}

/** R10: what a settled market pays a key now; NotSettled while it is open.
 *  The caller empties the position once paid, and whatever the crank gives
 *  back later is paid by a second call. */
export function payout(m: Market, p: Position): bigint {
  let base: bigint;
  switch (m.status) {
    case "open":
      throw new BookError("NotSettled");
    case "resolved_yes":
      base = p.yes;
      break;
    case "resolved_no":
      base = p.no;
      break;
    case "voided":
      base = m.anyTransfer ? add(p.yes, p.no) / 2n : p.paidValue;
      break;
  }
  return add(base, p.credit);
}

export interface Settlement {
  ending: Ending;
  /** For a void: "refund" (no share changed hands) or "half"; else "". */
  rule: "" | "refund" | "half";
  /** Per position, in the order given. */
  payouts: bigint[];
  /** The legs paid to their payees, on every ending. */
  legs: Legs;
  /** The payouts and the legs: the vault, to the unit (R11.6). */
  total: bigint;
}

/**
 * R10 on a copy of the market: what each position is paid and the legs, for
 * one ending. A market already voided (cancel_market) settles VOID only; YES
 * and NO on it are MarketNotOpen.
 */
export function settlement(m: Market, positions: readonly Position[], ending: Ending): Settlement {
  const s = cloneMarket(m);
  if (ending === "YES") resolve(s, true);
  else if (ending === "NO") resolve(s, false);
  else if (s.status !== "voided") voidMarket(s);
  const payouts = positions.map((p) => payout(s, p));
  const legs = { ...s.legs };
  let total = 0n;
  for (const x of payouts) total = add(total, x);
  total = add(total, legsTotal(legs));
  const rule = ending !== "VOID" ? "" : s.anyTransfer ? "half" : "refund";
  return { ending, rule, payouts, legs, total };
}
