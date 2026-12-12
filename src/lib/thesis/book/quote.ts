// The quote library's entry points for the app: a placement previewed on
// copies, and the keys it books besides the taker's. Not
// ported from book.rs (the chain needs none of them); built on the engine.

import type { Book } from "./book";
import { apply, cloneMarket, plan, type Market, type Position } from "./engine";
import type { Key, NewOrder, Placed } from "./types";

/** What the app knows when it previews an order: the accounts it read. */
export interface QuoteRequest {
  /** The market's terms and state, `halted` set from its feed's registry entry. */
  market: Market;
  book: Book;
  /** The key placing the order (on Solana, its base58 address). */
  taker: Key;
  /** The taker's position: its free shares and R12 window (`new Position()`
   *  before the key's first accepted order, which creates its account). */
  position: Position;
  order: NewOrder;
  /** The clock, whole seconds (on Solana, the cluster's unix_timestamp). */
  now: bigint;
  /** The market's closes_at: trading runs while now < closesAt, as thesis.rs
   *  reads it. */
  closesAt: bigint;
}

/** A placement as the chain would book it, from the accounts as read. */
export interface Quote {
  /** The fills, the money, the outcome and any eviction: the preview. */
  placed: Placed;
  /** Each fill's maker once, in fill order, then an eviction victim that is
   *  not the taker: the owners whose positions the placement books besides
   *  the taker's (on Solana, place_order's remaining accounts). */
  parties: Key[];
}

/**
 * R3–R7 on copies of the market and the book: the preview and the parties
 * come from one placement, so neither can drift from the other, and nothing
 * passed in changes. A refusal throws its BookError, as `plan` does.
 */
export function quote(r: QuoteRequest): Quote {
  const m = cloneMarket(r.market);
  const book = r.book.clone();
  const placed = apply(m, book, plan(m, book, r.taker, r.position, r.order, r.now < r.closesAt, r.now));
  return { placed, parties: partiesOf(placed, r.taker) };
}

/** The keys a placement booked besides the taker's, read from its result as
 *  thesis.rs's `book_parties` books them: each fill's maker once, in fill
 *  order, then the evicted order's owner unless it is the taker (whose own
 *  position takes it) or is already named. */
export function partiesOf(placed: Placed, taker: Key): Key[] {
  const out: Key[] = [];
  for (const f of placed.fills) if (!out.includes(f.maker)) out.push(f.maker);
  const v = placed.evicted;
  if (v !== null && v.owner !== taker && !out.includes(v.owner)) out.push(v.owner);
  return out;
}

