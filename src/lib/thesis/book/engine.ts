// The engine: a market's terms and state, a key's position, the seed, R3's
// checks, R4's matching, R5's fills, R6's rest or eviction, R7's money, R8's
// cancels, R9's close crank, R12's window, the feed halt and R3.6's full exit.
// Ported from book.rs function by function; names follow it in camelCase.
//
// Matching runs in two phases, as in book.rs: `plan` reads the book and the
// owner's position and decides every fill, the outcome and any eviction, or
// refuses; `apply` then changes the book and the market. A refusal from `plan`
// changes nothing. `apply` throws only Overflow or Corrupt, and may leave the
// market and book half-changed when it does (the chain discards them with the
// transaction): a caller that must keep its state runs on copies. On chain the
// two run back to back; here `apply` first checks that the plan's slots still
// hold the orders it read, with at least the planned quantity (a RangeError
// otherwise, before anything changes), and nothing more (see Plan). An app
// previews with `quote` (quote.ts), which runs both on copies.

import { Book } from "./book";
import { add, fillRake, lockFor, sub, value } from "./math";
import {
  assertI64,
  assertKind,
  assertU64,
  assertUint,
  axis,
  better,
  BookError,
  BPS,
  FILL_CAP_MAX,
  FILL_CAP_MIN,
  fillTypeOf,
  I64_MAX,
  isBuy,
  isYes,
  kindCode,
  LOT,
  MAX_QTY,
  MIN_TRADE_FLOOR,
  otherSide,
  PRICE_MAX,
  PRICE_MIN,
  RATE_MAX_MAX,
  RATE_MAX_MIN,
  RATE_WINDOW_MAX,
  RATE_WINDOW_MIN,
  SEED_ID,
  SIDE_CAP_MAX,
  SIDE_CAP_MIN,
  sideOf,
  TIFS,
  type Fill,
  type Key,
  type Kind,
  type Legs,
  type NewOrder,
  type Outcome,
  type Placed,
  type Plan,
  type Rates,
  type Returned,
  type Seeded,
  type Status,
  type Window,
} from "./types";

/* ── rates and legs ── */

/** A market's rates from the config's three legs. Over 10,000 bps in all is
 *  BadConfig. When the author creates, the creator's leg goes to the author. */
export function ratesForMarket(sigmaBps: number, authorBps: number, creatorBps: number, authorIsCreator: boolean): Rates {
  assertUint(sigmaBps, 0xffff, "sigma_bps");
  assertUint(authorBps, 0xffff, "author_bps");
  assertUint(creatorBps, 0xffff, "creator_bps");
  const total = sigmaBps + authorBps + creatorBps;
  if (BigInt(total) > BPS) throw new BookError("BadConfig");
  return authorIsCreator
    ? { rakeBps: total, authorBps: authorBps + creatorBps, creatorBps: 0 }
    : { rakeBps: total, authorBps, creatorBps };
}

export function sigmaBps(r: Rates): number {
  return r.rakeBps - r.authorBps - r.creatorBps;
}

/** The total must be above 0 (the leg split divides by it) and at most 10,000,
 *  with the author's and creator's legs inside it. */
export function ratesValid(r: Rates): boolean {
  return r.rakeBps > 0 && BigInt(r.rakeBps) <= BPS && r.authorBps + r.creatorBps <= r.rakeBps;
}

export function zeroLegs(): Legs {
  return { sigma: 0n, author: 0n, creator: 0n };
}

/** The legs' sum, or Overflow. */
export function legsTotal(l: Legs): bigint {
  return add(add(l.sigma, l.author), l.creator);
}

/** Add o to legs in place, leg by leg (a failure leaves the earlier legs added,
 *  as book.rs's `Legs::add` does). */
export function addLegs(legs: Legs, o: Legs): void {
  legs.sigma = add(legs.sigma, o.sigma);
  legs.author = add(legs.author, o.author);
  legs.creator = add(legs.creator, o.creator);
}

/* ── the market ── */

/** What a market copies from config at creation, and its parties. */
export interface MarketTerms {
  author: Key;
  creator: Key;
  rates: Rates;
  minTrade: bigint;
  sideCap: number;
  fillCap: number;
  sells: boolean;
  /** R12: at most rateMax counted actions per key in a fixed rateWindow seconds. */
  rateMax: number;
  rateWindow: number;
}

export interface Market extends MarketTerms {
  status: Status;
  /** Complete sets outstanding: YES held = NO held = sets (R11.1). */
  sets: bigint;
  legs: Legs;
  anyFill: boolean;
  anyTransfer: boolean;
  nextId: bigint;
  /** The feed halt: the market's settlement feed is off, so every buy is
   *  refused (R3.2). The chain reads it from the feed's switch per order. */
  halted: boolean;
}

/** A new open market; BadConfig for any term outside its compiled bounds. */
export function newMarket(t: MarketTerms): Market {
  assertUint(t.sideCap, 0xffff, "side_cap");
  assertUint(t.fillCap, 0xff, "fill_cap");
  assertUint(t.rateMax, 0xffff, "rate_max");
  assertUint(t.rateWindow, 0xffff_ffff, "rate_window");
  assertU64(t.minTrade, "min_trade");
  for (const n of [t.rates.rakeBps, t.rates.authorBps, t.rates.creatorBps]) assertUint(n, 0xffff, "rates");
  if (
    t.sideCap < SIDE_CAP_MIN ||
    t.sideCap > SIDE_CAP_MAX ||
    t.fillCap < FILL_CAP_MIN ||
    t.fillCap > FILL_CAP_MAX ||
    !ratesValid(t.rates) ||
    t.minTrade < MIN_TRADE_FLOOR ||
    t.rateMax < RATE_MAX_MIN ||
    t.rateMax > RATE_MAX_MAX ||
    t.rateWindow < RATE_WINDOW_MIN ||
    t.rateWindow > RATE_WINDOW_MAX
  ) {
    throw new BookError("BadConfig");
  }
  return {
    ...t,
    rates: { ...t.rates },
    status: "open",
    sets: 0n,
    legs: zeroLegs(),
    anyFill: false,
    anyTransfer: false,
    nextId: SEED_ID,
    halted: false,
  };
}

export function cloneMarket(m: Market): Market {
  return { ...m, rates: { ...m.rates }, legs: { ...m.legs } };
}

const STATUSES: readonly Status[] = Object.freeze(["open", "resolved_yes", "resolved_no", "voided"] as const);

function assertFlag(b: boolean, what: string): void {
  if (typeof b !== "boolean") throw new RangeError(`${what}: ${String(b)} is not true or false`);
}

/**
 * A market handed in from outside the engine (decoded from a ThesisMarket
 * account, say), held to what book.rs's Market holds: the status one of its
 * four (an Anchor enum object is not), each flag a boolean, each figure of
 * its Rust type, and every term inside the bounds `newMarket` enforces, as
 * on any market the chain created. Anything else is the caller's bug, a
 * RangeError, never a refusal. `quote` runs this before it plans.
 */
export function assertMarket(m: Market): void {
  if (typeof m !== "object" || m === null) throw new RangeError("market: not an object");
  if (!STATUSES.includes(m.status)) throw new RangeError(`status: ${String(m.status)} is not one of ${STATUSES.join(", ")}`);
  assertFlag(m.sells, "sells");
  assertFlag(m.halted, "halted");
  assertFlag(m.anyFill, "any_fill");
  assertFlag(m.anyTransfer, "any_transfer");
  assertU64(m.minTrade, "min_trade");
  assertUint(m.sideCap, 0xffff, "side_cap");
  assertUint(m.fillCap, 0xff, "fill_cap");
  assertUint(m.rateMax, 0xffff, "rate_max");
  assertUint(m.rateWindow, 0xffff_ffff, "rate_window");
  assertU64(m.nextId, "next_id");
  assertU64(m.sets, "sets");
  if (typeof m.legs !== "object" || m.legs === null) throw new RangeError("legs: not an object");
  assertU64(m.legs.sigma, "leg_sigma");
  assertU64(m.legs.author, "leg_author");
  assertU64(m.legs.creator, "leg_creator");
  if (typeof m.rates !== "object" || m.rates === null) throw new RangeError("rates: not an object");
  assertUint(m.rates.rakeBps, 0xffff, "rake_bps");
  assertUint(m.rates.authorBps, 0xffff, "author_bps");
  assertUint(m.rates.creatorBps, 0xffff, "creator_bps");
  const outside = (what: string, v: string | number | bigint) => new RangeError(`${what}: ${v} is outside the bounds every market is created within`);
  if (m.sideCap < SIDE_CAP_MIN || m.sideCap > SIDE_CAP_MAX) throw outside("side_cap", m.sideCap);
  if (m.fillCap < FILL_CAP_MIN || m.fillCap > FILL_CAP_MAX) throw outside("fill_cap", m.fillCap);
  if (m.rateMax < RATE_MAX_MIN || m.rateMax > RATE_MAX_MAX) throw outside("rate_max", m.rateMax);
  if (m.rateWindow < RATE_WINDOW_MIN || m.rateWindow > RATE_WINDOW_MAX) throw outside("rate_window", m.rateWindow);
  if (m.minTrade < MIN_TRADE_FLOOR) throw outside("min_trade", m.minTrade);
  if (!ratesValid(m.rates)) throw outside("rates", `${m.rates.rakeBps}/${m.rates.authorBps}/${m.rates.creatorBps}`);
}

/** Trading is open while the market is open and the close has not come. */
export function trading(m: Market, beforeClose: boolean): boolean {
  return m.status === "open" && beforeClose;
}

/* ── a key's position ── */

/** A ThesisPosition account's engine fields, as an Anchor decoder names them
 *  (thesis.rs's `ThesisPosition::engine` reads the same seven), with the u64
 *  and i64 figures as bigints and the window's u16 count as a number. */
export interface PositionFields {
  yes: bigint;
  no: bigint;
  paidValue: bigint;
  rakePaid: bigint;
  credit: bigint;
  windowStart: bigint;
  windowCount: number;
}

/** A key's stake in one market. `yes` and `no` count only the shares it could
 *  sell now; shares it has listed in resting sells sit in the book instead. */
export class Position {
  yes = 0n;
  no = 0n;
  /** The value of this key's buy fills, and the rake on them. */
  paidValue = 0n;
  rakePaid = 0n;
  /** Owed and not yet paid: a maker's proceeds, and orders the close or an
   *  eviction gave back. */
  credit = 0n;
  /** R12: this key's window in this market. */
  window: Window = { start: 0n, count: 0 };

  /** A position from a decoded account's fields; a figure its Rust type could
   *  not hold is a RangeError. Before its first accepted order a key has no
   *  account: use `new Position()`. */
  static from(f: PositionFields): Position {
    assertU64(f.yes, "yes");
    assertU64(f.no, "no");
    assertU64(f.paidValue, "paid_value");
    assertU64(f.rakePaid, "rake_paid");
    assertU64(f.credit, "credit");
    assertI64(f.windowStart, "window_start");
    assertUint(f.windowCount, 0xffff, "window_count");
    const p = new Position();
    p.yes = f.yes;
    p.no = f.no;
    p.paidValue = f.paidValue;
    p.rakePaid = f.rakePaid;
    p.credit = f.credit;
    p.window = { start: f.windowStart, count: f.windowCount };
    return p;
  }

  clone(): Position {
    const p = new Position();
    p.yes = this.yes;
    p.no = this.no;
    p.paidValue = this.paidValue;
    p.rakePaid = this.rakePaid;
    p.credit = this.credit;
    p.window = { ...this.window };
    return p;
  }

  shares(yes: boolean): bigint {
    return yes ? this.yes : this.no;
  }

  private addShares(yes: boolean, q: bigint): void {
    if (yes) this.yes = add(this.yes, q);
    else this.no = add(this.no, q);
  }

  /** The taker's own placement: a buy's shares and what it paid for them, or
   *  the shares a sell gave (its fills, and its remainder if it rests); and
   *  R12's count of it. */
  take(kind: Kind, placed: Placed): void {
    if (isBuy(kind)) {
      for (const f of placed.fills) {
        this.addShares(isYes(kind), f.qty);
        this.paidValue = add(this.paidValue, f.takerValue);
        this.rakePaid = add(this.rakePaid, f.takerRake);
      }
    } else if (isYes(kind)) {
      this.yes = sub(this.yes, placed.sharesIn, "NotEnoughShares");
    } else {
      this.no = sub(this.no, placed.sharesIn, "NotEnoughShares");
    }
    this.window = { ...placed.window };
  }

  /** A fill of this key's resting order: a buy's shares and what it paid, or
   *  a sell's proceeds as credit. */
  make(fill: Fill): void {
    if (isBuy(fill.makerKind)) {
      this.addShares(isYes(fill.makerKind), fill.qty);
      this.paidValue = add(this.paidValue, fill.makerValue);
      this.rakePaid = add(this.rakePaid, fill.makerRake);
    } else {
      this.credit = add(this.credit, fill.makerValue);
    }
  }

  /** An order the close or an eviction gave back: a buy's lock becomes credit,
   *  a sell's shares come back. */
  creditBack(r: Returned): void {
    if (isBuy(r.kind)) this.credit = add(this.credit, r.lock);
    else this.addShares(isYes(r.kind), r.left);
  }

  /** A cancel: a sell's shares come back; a buy's lock is paid to the owner at
   *  once, and returned for the caller to pay. */
  cancelled(r: Returned): bigint {
    if (isBuy(r.kind)) return r.lock;
    this.addShares(isYes(r.kind), r.left);
    return 0n;
  }

  /** R12: an accepted cancel's count (`cancel` returns the window). */
  counted(w: Window): void {
    this.window = { ...w };
  }
}

/** A position handed in from outside the engine, held to the Rust types of
 *  its figures (u64; the window's i64 start and u16 count): a RangeError
 *  otherwise. `Position.from` checks the same when it builds one; `quote`
 *  runs this on the position it is given. */
export function assertPosition(p: Position): void {
  if (typeof p !== "object" || p === null || typeof p.window !== "object" || p.window === null) throw new RangeError("position: not a Position");
  assertU64(p.yes, "yes");
  assertU64(p.no, "no");
  assertU64(p.paidValue, "paid_value");
  assertU64(p.rakePaid, "rake_paid");
  assertU64(p.credit, "credit");
  assertI64(p.window.start, "window_start");
  assertUint(p.window.count, 0xffff, "window_count");
}

/* ── the seed ── */

/** Post the seed: order 1, an ordinary YES bid owned by the creator. */
export function open(m: Market, book: Book, seed: Seeded, price: number): void {
  if (m.nextId !== SEED_ID || book.countOf("bid") !== 0 || book.countOf("ask") !== 0) throw new BookError("Corrupt");
  book.rest({
    owner: m.creator,
    id: SEED_ID,
    left: seed.qty,
    valueFilled: 0n,
    lock: seed.pulled,
    next: 0,
    prev: 0,
    kind: kindCode("BUY_YES"),
    price,
  });
  m.nextId = SEED_ID + 1n;
}

/* ── R3.6 and R12 ── */

/** R3.6, read from the book: does `owner` have a resting sell of this kind? A
 *  SELL_YES exit asks about resting SELL_YES orders only, a SELL_NO exit about
 *  SELL_NO orders; the other side's sells and the owner's buys do not count. */
export function restsASell(book: Book, owner: Key, kind: Kind): boolean {
  if (isBuy(kind)) return false;
  const code = kindCode(kind);
  return book.slots.some((s) => s.kind === code && s.owner === owner);
}

/** R3.6, the min_trade exemption: true for a sell whose quantity equals the
 *  owner's whole free balance on that side, provided none of the owner's sells
 *  of that side is resting. */
export function fullExit(book: Book, owner: Key, free: Position, o: NewOrder): boolean {
  return !isBuy(o.kind) && o.qty === free.shares(isYes(o.kind)) && !restsASell(book, owner, o.kind);
}

/** R12 at time `now`. A key whose stored count is 0, or whose stored window
 *  began rate_window seconds ago or earlier, starts afresh at (now, 0); any
 *  other key keeps its stored window. RateLimited if that window's count has
 *  reached rate_max; otherwise returns the window to store once the action is
 *  accepted, with the count raised by one. Callers count only accepted
 *  placements and cancels. */
export function rateNext(m: Market, p: Position, now: bigint): Window {
  assertI64(now, "now");
  const w = p.window;
  let end = w.start + BigInt(m.rateWindow);
  if (end > I64_MAX) end = I64_MAX;
  const fresh = w.count === 0 || now >= end;
  const start = fresh ? now : w.start;
  const count = fresh ? 0 : w.count;
  if (count >= m.rateMax) throw new BookError("RateLimited");
  return { start, count: count + 1 };
}

/* ── R3–R7: placing an order ── */

function assertOrder(o: NewOrder): void {
  assertKind(o.kind, "kind");
  assertUint(o.price, 0xff, "price");
  assertU64(o.qty, "qty");
  if (!TIFS.includes(o.tif)) throw new RangeError(`tif: ${String(o.tif)} is not GTC or IOC`);
}

/**
 * R3's checks in order, then R4's matching and R6's outcome, reading only.
 * `free` is the owner's position (its free shares and R12 window), `now` the
 * clock in whole seconds. Nothing changes, whatever the result.
 */
export function plan(m: Market, book: Book, owner: Key, free: Position, o: NewOrder, beforeClose: boolean, now: bigint): Plan {
  assertOrder(o);
  if (!trading(m, beforeClose)) throw new BookError("TradingClosed");
  if (isBuy(o.kind) && m.halted) throw new BookError("FeedHalted");
  if (o.price < PRICE_MIN || o.price > PRICE_MAX) throw new BookError("PriceOutOfRange");
  if (o.qty === 0n || o.qty % LOT !== 0n || o.qty > MAX_QTY) throw new BookError("BadQuantity");
  if (!isBuy(o.kind) && !m.sells) throw new BookError("SellsClosed");
  if (!fullExit(book, owner, free, o) && value(o.qty, o.price) < m.minTrade) throw new BookError("BelowMinimum");
  if (!isBuy(o.kind) && o.qty > free.shares(isYes(o.kind))) throw new BookError("NotEnoughShares");
  const window = rateNext(m, free, now);

  // R4: best opposite order first, oldest first at a level.
  const side = sideOf(o.kind);
  const x = axis(o.kind, o.price);
  let left = o.qty;
  const fills: Plan["fills"] = [];
  let cur = book.best(otherSide(side));
  let stopped: Outcome | null = null;
  for (;;) {
    if (left === 0n) {
      stopped = "filled";
      break;
    }
    if (cur === null) break;
    const mx = book.x(cur);
    const crossing = side === "bid" ? x >= mx : mx >= x;
    if (!crossing) break;
    // The cap after the cross check, and before the self-trade check.
    if (fills.length === m.fillCap) {
      stopped = "fill_cap";
      break;
    }
    const s = book.slot(cur);
    if (s.owner === owner) throw new BookError("SelfTrade");
    const f = left < s.left ? left : s.left;
    fills.push({ slot: cur, id: s.id, qty: f });
    left -= f;
    if (f === s.left) cur = book.after(cur);
  }

  // R6: filled, fill_cap, ioc, rest, or a full side.
  let victim: number | null = null;
  let victimId: bigint | null = null;
  let outcome: Outcome;
  if (stopped !== null) outcome = stopped;
  else if (o.tif === "IOC") outcome = "ioc";
  else if (book.countOf(side) < m.sideCap) outcome = "rest";
  else {
    const v = book.victim(side);
    if (v !== null && better(side, x, book.x(v))) {
      victim = v;
      victimId = book.slot(v).id;
      outcome = "rest";
    } else {
      outcome = "book_full";
    }
  }
  return { owner, order: { ...o }, fills, left, outcome, victim, victimId, window: { ...window } };
}

/** A plan's slot must still hold the order the plan read there, with at least
 *  the quantity it fills (0 for a victim). A slot that does not is a plan made
 *  on another book, or on this one before it changed: a caller's bug, refused
 *  before anything moves. Changes elsewhere in the book are not seen here. */
function stillHolds(book: Book, slot: number, id: bigint | null, qty: bigint): void {
  const s = Number.isInteger(slot) ? book.slots[slot] : undefined;
  if (s === undefined || s.kind === 0 || id === null || s.id !== id || s.left < qty) {
    throw new RangeError(`apply: book slot ${slot} no longer holds order ${String(id)} with ${qty} left; plan on the book you apply to (quote() does both)`);
  }
}

/** Carry out a plan made on this same book, unchanged since: R5's fills, the
 *  order's id, and R6's rest and eviction. Returns what each party gets; the
 *  market and the book are updated, positions are the caller's (Position's
 *  methods). A plan whose fill or victim slots no longer hold the orders it
 *  read is a RangeError, thrown before anything changes; any other change
 *  since the plan goes unseen (see Plan), so the caller plans on this book. */
export function apply(m: Market, book: Book, p: Plan): Placed {
  for (const f of p.fills) stillHolds(book, f.slot, f.id, f.qty);
  if (p.victim !== null) stillHolds(book, p.victim, p.victimId, 0n);
  const o = p.order;
  const id = m.nextId;
  m.nextId = add(id, 1n);
  const placed: Placed = {
    id,
    fills: [],
    pulled: 0n,
    proceeds: 0n,
    sharesIn: 0n,
    rested: 0n,
    lock: 0n,
    outcome: p.outcome,
    evicted: null,
    window: { ...p.window },
  };
  // V of the taker's own order.
  let vTaker = 0n;
  for (const { slot: i, qty: f } of p.fills) {
    const s = { ...book.slot(i) };
    const mk = book.kind(i);
    const x = axis(mk, s.price);
    const [bid, ask] = sideOf(o.kind) === "bid" ? [o.kind, mk] : [mk, o.kind];
    const fillType = fillTypeOf(bid, ask);
    const makerValue = value(f, s.price);
    const takerValue = value(f, axis(o.kind, x));
    const maker = isBuy(mk) ? fillRake(s.valueFilled, makerValue, m.rates) : { r: 0n, legs: zeroLegs() };
    const taker = isBuy(o.kind) ? fillRake(vTaker, takerValue, m.rates) : { r: 0n, legs: zeroLegs() };

    const slot = book.slot(i);
    slot.left = sub(slot.left, f, "Corrupt");
    if (isBuy(mk)) {
      slot.valueFilled = add(slot.valueFilled, makerValue);
      slot.lock = sub(slot.lock, add(makerValue, maker.r), "Corrupt");
    }
    if (slot.left === 0n && slot.lock !== 0n) throw new BookError("Corrupt");
    const makerLeft = slot.left;
    if (makerLeft === 0n) book.unlink(i);

    addLegs(m.legs, maker.legs);
    addLegs(m.legs, taker.legs);
    if (fillType === "MINT") m.sets = add(m.sets, f);
    else if (fillType === "MERGE") m.sets = sub(m.sets, f, "Corrupt");
    m.anyFill = true;
    if (fillType !== "MINT") m.anyTransfer = true;

    if (isBuy(o.kind)) {
      vTaker = add(vTaker, takerValue);
      placed.pulled = add(placed.pulled, takerValue + taker.r);
    } else {
      placed.proceeds = add(placed.proceeds, takerValue);
      placed.sharesIn = add(placed.sharesIn, f);
    }
    placed.fills.push({
      makerId: s.id,
      maker: s.owner,
      makerKind: mk,
      fillType,
      x,
      qty: f,
      makerValue,
      makerRake: maker.r,
      makerLegs: maker.legs,
      takerValue,
      takerRake: taker.r,
      takerLegs: taker.legs,
      makerLeft,
    });
  }

  if (p.outcome === "rest") {
    if (p.victim !== null) placed.evicted = book.unlink(p.victim);
    const lock = isBuy(o.kind) ? lockFor(p.left, o.price, vTaker, m.rates) : 0n;
    book.rest({ owner: p.owner, id, left: p.left, valueFilled: vTaker, lock, next: 0, prev: 0, kind: kindCode(o.kind), price: o.price });
    placed.rested = p.left;
    placed.lock = lock;
    if (isBuy(o.kind)) placed.pulled = add(placed.pulled, lock);
    else placed.sharesIn = add(placed.sharesIn, p.left);
  }
  return placed;
}

/** `plan` then `apply`, for a caller with no accounts to check between them.
 *  The keys a placement books besides the taker's come from its result:
 *  `partiesOf` (quote.ts), and on Solana `remainingAccountsFor` (accounts.ts). */
export function place(m: Market, book: Book, owner: Key, free: Position, o: NewOrder, beforeClose: boolean, now: bigint): Placed {
  return apply(m, book, plan(m, book, owner, free, o, beforeClose, now));
}

/* ── R8: cancels ── */

/** R8's first three checks, in order: trading open, the order resting, the
 *  caller its owner. Returns the slot to unlink once R12 has counted it. */
export function cancelTarget(m: Market, book: Book, owner: Key, id: bigint, beforeClose: boolean): number {
  assertU64(id, "id");
  if (!trading(m, beforeClose)) throw new BookError("TradingClosed");
  const i = book.find(id);
  if (i === null) throw new BookError("NotResting");
  if (book.slot(i).owner !== owner) throw new BookError("NotOrderOwner");
  return i;
}

/** R8: cancel(id) by its owner while trading is open, the seed included, on a
 *  halted feed or not; fills already made stand. `p` is the owner's position:
 *  R12 counts the cancel, and the returned window is the one to store. */
export function cancel(m: Market, book: Book, owner: Key, id: bigint, beforeClose: boolean, p: Position, now: bigint): { returned: Returned; window: Window } {
  const i = cancelTarget(m, book, owner, id, beforeClose);
  const window = rateNext(m, p, now);
  return { returned: book.unlink(i), window };
}

/** R8: cancel_market, by the creator, while the market's status is open (also
 *  after closes_at) and nothing has filled. The market becomes voided; the
 *  close crank then returns its resting orders. */
export function cancelMarket(m: Market, signer: Key): void {
  if (m.status !== "open") throw new BookError("MarketNotOpen");
  if (signer !== m.creator) throw new BookError("NotCreator");
  if (m.anyFill) throw new BookError("MarketTraded");
  m.status = "voided";
}

/* ── R9: the close crank ── */

/** R9: unlink and return the next order once trading has stopped: bids before
 *  asks, each side from its best price level down, oldest first within a
 *  level. TradingOpen while trading is open; null once the book is empty. */
export function closeNext(m: Market, book: Book, beforeClose: boolean): Returned | null {
  if (trading(m, beforeClose)) throw new BookError("TradingOpen");
  const next = book.best("bid") ?? book.best("ask");
  return next === null ? null : book.unlink(next);
}
