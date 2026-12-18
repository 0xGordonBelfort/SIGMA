// R11 on a whole market: its engine state, its book, every key's position and
// the vault. R11.6 is about settlements, so the caller checks it: a
// `settlement`'s total must equal the vault.

import type { Book } from "./book";
import { legsTotal, type Market, type Position } from "./engine";
import { lockFor } from "./math";
import { axis, better, LOT, type Side } from "./types";

/** The rule a finding breaks: R11.1–R11.5 or R11.7; or the book's own shape
 *  ("priority": a side out of price-then-time order; "listed": a used slot on
 *  no list; "lots": a resting quantity not a whole positive number of lots);
 *  "money": Sim.check's USDC pulled less paid against the vault; "unreadable":
 *  the market could not be read at all. A finding's message is for people;
 *  callers that act on findings read this id. */
export type InvariantRule = "R11.1" | "R11.2" | "R11.3" | "R11.4" | "R11.5" | "R11.7" | "priority" | "listed" | "lots" | "money" | "unreadable";

export interface Violation {
  rule: InvariantRule;
  message: string;
}

export interface MarketView {
  m: Market;
  book: Book;
  /** Every key's position in the market. */
  positions: readonly Position[];
  /** The market's USDC: what the escrow holds for it. */
  vault: bigint;
}

/**
 * R11.1–R11.5 and R11.7, plus the book's own shape: each side in strict
 * priority order, every used slot on a list, every resting quantity a whole
 * positive number of lots. Returns every violation found, each with the rule
 * it breaks (empty: all hold).
 */
export function invariantViolations(v: MarketView): Violation[] {
  const { m, book, positions, vault } = v;
  const out: Violation[] = [];
  const flag = (rule: InvariantRule, message: string) => out.push({ rule, message });
  try {
    let yes = 0n;
    let no = 0n;
    for (const p of positions) {
      yes += p.yes;
      no += p.no;
    }
    let locks = 0n;
    let listed = 0;
    for (const side of ["bid", "ask"] as Side[]) {
      const orders = book.orders(side);
      if (orders.length !== book.countOf(side) || orders.length > m.sideCap) {
        flag("R11.5", `R11.5: the ${side}s list ${orders.length} orders with count ${book.countOf(side)} and side_cap ${m.sideCap}`);
      }
      listed += orders.length;
      let prev: { x: number; id: bigint } | null = null;
      for (const i of orders) {
        const s = book.slot(i);
        const kind = book.kind(i);
        const x = axis(kind, s.price);
        if (prev !== null && !(better(side, prev.x, x) || (prev.x === x && prev.id < s.id))) {
          flag("priority", `the ${side}s' priority is broken at order ${s.id}`);
        }
        prev = { x, id: s.id };
        if (kind === "SELL_YES") yes += s.left;
        else if (kind === "SELL_NO") no += s.left;
        else {
          const want = lockFor(s.left, s.price, s.valueFilled, m.rates);
          if (s.lock !== want) flag("R11.4", `R11.4: order ${s.id} locks ${s.lock}, not ${want}`);
          locks += s.lock;
        }
        if (s.left === 0n || s.left % LOT !== 0n) flag("lots", `order ${s.id} rests with ${s.left}`);
      }
    }
    const used = book.slots.filter((s) => s.kind !== 0).length;
    if (listed !== used) flag("listed", `${used} slots are used but ${listed} orders are listed`);
    if (yes !== m.sets || no !== m.sets) flag("R11.1", `R11.1: YES held ${yes}, NO held ${no}, sets ${m.sets}`);
    let credits = 0n;
    for (const p of positions) credits += p.credit;
    const want = m.sets + legsTotal(m.legs) + locks + credits;
    if (vault !== want) flag("R11.2", `R11.2: the vault holds ${vault}, not ${want} (sets + legs + locks + credits)`);
    const bb = book.best("bid");
    const ba = book.best("ask");
    if (bb !== null && ba !== null && book.x(bb) >= book.x(ba)) flag("R11.3", `R11.3: the book crosses (${book.x(bb)} ≥ ${book.x(ba)})`);
    positions.forEach((p, k) => {
      if (p.window.count > m.rateMax) flag("R11.7", `R11.7: position ${k} counts ${p.window.count} in its window, over ${m.rateMax}`);
    });
  } catch (e) {
    flag("unreadable", `the market could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

/** The same findings as messages only. */
export function checkInvariants(v: MarketView): string[] {
  return invariantViolations(v).map((x) => x.message);
}
