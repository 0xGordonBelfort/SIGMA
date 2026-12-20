// The quote library's entry points for the app: a placement previewed on
// copies, the keys it books besides the taker's, and the headline price. Not
// ported from book.rs (the chain needs none of them); built on the engine.

import type { Book } from "./book";
import { apply, assertMarket, assertPosition, cloneMarket, plan, type Market, type Position } from "./engine";
import { assertI64, assertUint, PRICE_MAX, PRICE_MIN, type Key, type NewOrder, type Placed } from "./types";

/** What the app knows when it previews an order: the accounts it read.
 *
 *  ThesisConfig's pause switch is not part of it, and `quote` never looks
 *  for one: on chain, place_order turns a paused config away (Paused) before
 *  its book is read, so a quote made while the config is paused still shows
 *  a placement the program would refuse. The app reads ThesisConfig.paused
 *  on its own and stops there. */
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
 * passed in changes. A refusal throws its BookError, as `plan` does. Before
 * any rule, the request itself is checked: the market (`assertMarket`), the
 * book its own (its side_cap the market's), the position (`assertPosition`),
 * and now and closesAt as i64 figures. One that fails is the caller's bug, a
 * RangeError, so a misread account never comes back as a market refusal.
 */
export function quote(r: QuoteRequest): Quote {
  assertMarket(r.market);
  if (r.book.sideCap !== r.market.sideCap) throw new RangeError(`book: side_cap ${String(r.book.sideCap)}, the market's ${r.market.sideCap}; it is another market's book`);
  assertPosition(r.position);
  assertI64(r.now, "now");
  assertI64(r.closesAt, "closes_at");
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

/* ── the headline price, as the app shows it (off chain) ── */

/** The widest spread, in cents, at which the book's midpoint is the headline. */
export const HEADLINE_SPREAD_MAX = 10;

export interface Headline {
  /** The YES price in cents; a midpoint can end in a half cent. */
  cents: number;
  source: "midpoint" | "last_trade" | "seed";
}

function assertPrice(p: number, what: string): void {
  assertUint(p, 0xff, what);
  if (p < PRICE_MIN || p > PRICE_MAX) throw new RangeError(`${what}: ${p} is not a price from ${PRICE_MIN} to ${PRICE_MAX} cents`);
}

/**
 * The headline YES price: the midpoint of the best bid and the best ask when
 * both sides hold an order and the spread is at most 10¢; otherwise the last
 * trade; and before the first trade, the price the market opened at, even
 * once the seed has left the book. `lastTrade` is the most recent fill's axis
 * price x (its YES price), or null before the market's first fill;
 * `seedPrice` is the price the market was created with.
 *
 * Both are the app's to supply, and no account keeps either: once the seed
 * has been cancelled, evicted or filled, nothing on chain remembers its
 * price. Read `seedPrice` from the market's ThesisMarketCreated event and
 * `lastTrade` from its newest fill event, or take both from the app's
 * indexer; never fill one in with a guess such as 50¢, since a market made
 * by calling the program directly may open anywhere from 1¢ to 99¢.
 */
export function headlinePrice(book: Book, lastTrade: number | null, seedPrice: number): Headline {
  if (lastTrade !== null) assertPrice(lastTrade, "last trade");
  assertPrice(seedPrice, "seed price");
  const bid = book.best("bid");
  const ask = book.best("ask");
  if (bid !== null && ask !== null) {
    const b = book.x(bid);
    const a = book.x(ask);
    if (a - b <= HEADLINE_SPREAD_MAX) return { cents: (a + b) / 2, source: "midpoint" };
  }
  if (lastTrade !== null) return { cents: lastTrade, source: "last_trade" };
  return { cents: seedPrice, source: "seed" };
}
