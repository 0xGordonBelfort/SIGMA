// A whole market as both chains see it: the engine's state and book, every
// key's position and the USDC pulled from and paid to it, the vault and the
// clock. A port of book.rs's test-kit `Sim`; the shared file is a record of
// one of these per scenario, and its replay runs on this.

import { Book } from "./book";
import { cancel, cancelMarket, closeNext, newMarket, open, place, Position, type Market, type MarketTerms } from "./engine";
import { invariantViolations, type Violation } from "./invariants";
import { add, seedSize, sub } from "./math";
import { settlement, type Ending, type Settlement } from "./settle";
import type { Key, NewOrder, Placed, Returned, Seeded } from "./types";

export type Op =
  | { op: "place"; key: Key; order: NewOrder }
  | { op: "cancel"; key: Key; id: bigint }
  | { op: "cancel_market"; key: Key }
  | { op: "withdraw"; key: Key }
  | { op: "close" }
  /** The feed halt, one-way: from here on the market's feed is off. */
  | { op: "halt" };

export type Done =
  | { done: "placed"; placed: Placed }
  | { done: "cancelled"; returned: Returned; paid: bigint }
  | { done: "market_cancelled" }
  | { done: "withdrew"; paid: bigint }
  | { done: "closed"; returned: Returned[] }
  | { done: "halted" };

export interface SimTerms extends MarketTerms {
  /** Every key that acts, the author and the creator among them. */
  keys: Key[];
  minSeed: bigint;
  maxSeed: bigint;
  /** Seconds after creation at which trading stops. */
  closesAt: bigint;
}

export class Sim {
  readonly keys: readonly Key[];
  readonly closesAt: bigint;
  m: Market;
  book: Book;
  pos: Map<Key, Position>;
  moneyIn: Map<Key, bigint>;
  moneyOut: Map<Key, bigint>;
  vault: bigint;
  /** The clock: whole seconds since the market's creation. */
  now: bigint;
  /** The close step has run (the crank emptied the book). */
  closed: boolean;

  private constructor(keys: readonly Key[], closesAt: bigint, m: Market, book: Book) {
    this.keys = keys;
    this.closesAt = closesAt;
    this.m = m;
    this.book = book;
    this.pos = new Map(keys.map((k) => [k, new Position()]));
    this.moneyIn = new Map(keys.map((k) => [k, 0n]));
    this.moneyOut = new Map(keys.map((k) => [k, 0n]));
    this.vault = 0n;
    this.now = 0n;
    this.closed = false;
  }

  /** Create the market and post its seed (order 1) from the creator: the
   *  config's checks (BadConfig), then the seed's (R3 does not apply). */
  static create(terms: SimTerms, amount: bigint, price: number): { sim: Sim; seeded: Seeded } {
    const keys = [...terms.keys];
    if (new Set(keys).size !== keys.length || !keys.includes(terms.author) || !keys.includes(terms.creator)) {
      throw new RangeError("keys: each once, the author and the creator among them");
    }
    const m = newMarket(terms);
    const seeded = seedSize(amount, price, terms.minSeed, terms.maxSeed, m.rates);
    const book = Book.empty(m.sideCap);
    open(m, book, seeded, price);
    const sim = new Sim(keys, terms.closesAt, m, book);
    sim.moneyIn.set(m.creator, seeded.pulled);
    sim.vault = seeded.pulled;
    return { sim, seeded };
  }

  clone(): Sim {
    const c = new Sim(this.keys, this.closesAt, { ...this.m, rates: { ...this.m.rates }, legs: { ...this.m.legs } }, this.book.clone());
    c.pos = new Map([...this.pos].map(([k, p]) => [k, p.clone()]));
    c.moneyIn = new Map(this.moneyIn);
    c.moneyOut = new Map(this.moneyOut);
    c.vault = this.vault;
    c.now = this.now;
    c.closed = this.closed;
    return c;
  }

  position(k: Key): Position {
    const p = this.pos.get(k);
    if (p === undefined) throw new RangeError(`no key ${k} in this market`);
    return p;
  }

  /** Trading steps run while the close has not come: on chain, now < closes_at. */
  beforeClose(): boolean {
    return !this.closed && this.now < this.closesAt;
  }

  /** Move the clock to t; it never goes back. */
  at(t: bigint): void {
    if (t < this.now) throw new RangeError(`the clock goes back: ${t} < ${this.now}`);
    this.now = t;
  }

  run(op: Op): Done {
    switch (op.op) {
      case "place":
        return { done: "placed", placed: this.place(op.key, op.order) };
      case "cancel": {
        const p = this.position(op.key);
        const { returned, window } = cancel(this.m, this.book, op.key, op.id, this.beforeClose(), p, this.now);
        const paid = p.cancelled(returned);
        p.counted(window);
        this.pay(op.key, paid);
        return { done: "cancelled", returned, paid };
      }
      case "cancel_market":
        cancelMarket(this.m, op.key);
        return { done: "market_cancelled" };
      case "withdraw": {
        const p = this.position(op.key);
        const paid = p.credit;
        p.credit = 0n;
        this.pay(op.key, paid);
        return { done: "withdrew", paid };
      }
      case "close": {
        // An open market's crank runs from closes_at; a cancelled one's at once.
        if (this.m.status === "open" && this.now < this.closesAt) this.now = this.closesAt;
        this.closed = true;
        const returned: Returned[] = [];
        for (let r = closeNext(this.m, this.book, this.beforeClose()); r !== null; r = closeNext(this.m, this.book, this.beforeClose())) {
          this.position(r.owner).creditBack(r);
          returned.push(r);
        }
        return { done: "closed", returned };
      }
      case "halt":
        this.m.halted = true;
        return { done: "halted" };
    }
  }

  /** Place key k's order and book it on every party: the taker, each maker,
   *  and any eviction victim; then the USDC it pulls and pays. */
  place(k: Key, o: NewOrder): Placed {
    const p = this.position(k);
    const placed = place(this.m, this.book, k, p, o, this.beforeClose(), this.now);
    p.take(o.kind, placed);
    for (const f of placed.fills) this.position(f.maker).make(f);
    if (placed.evicted !== null) this.position(placed.evicted.owner).creditBack(placed.evicted);
    this.moneyIn.set(k, add(this.moneyIn.get(k) ?? 0n, placed.pulled));
    this.vault = add(this.vault, placed.pulled);
    this.pay(k, placed.proceeds);
    return placed;
  }

  private pay(k: Key, amount: bigint): void {
    this.moneyOut.set(k, add(this.moneyOut.get(k) ?? 0n, amount));
    this.vault = sub(this.vault, amount, "Corrupt");
  }

  /** R10 on a copy: every key's payout, in `keys` order, and the legs. */
  settle(ending: Ending): Settlement {
    return settlement(
      this.m,
      this.keys.map((k) => this.position(k)),
      ending,
    );
  }

  /** R11 (all but 6, which `settle`'s total pins), and the USDC pulled less
   *  the USDC paid equal to the vault ("money"), each finding with the rule it
   *  breaks. Empty when everything holds. */
  violations(): Violation[] {
    const out = invariantViolations({ m: this.m, book: this.book, positions: this.keys.map((k) => this.position(k)), vault: this.vault });
    let net = 0n;
    for (const k of this.keys) net += (this.moneyIn.get(k) ?? 0n) - (this.moneyOut.get(k) ?? 0n);
    if (net !== this.vault) out.push({ rule: "money", message: `USDC pulled less USDC paid is ${net}, the vault ${this.vault}` });
    return out;
  }

  /** The same findings as messages only. */
  check(): string[] {
    return this.violations().map((x) => x.message);
  }
}
