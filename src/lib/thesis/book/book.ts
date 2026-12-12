// The book itself: a fixed set of 2 × side_cap order slots and, per side and
// price level, a first-in, first-out list of slots. Ported from book.rs's
// `Book` with the same layout as the Solana `ThesisBook` account (links are
// slot index + 1, so 0 means none), so a decoded account can be read as is.

import {
  axis,
  better,
  BookError,
  kindFromCode,
  LEVELS,
  level,
  sideIx,
  sideOf,
  type Key,
  type Kind,
  type Returned,
  type Side,
} from "./types";

/** One order slot. An empty slot has kind 0. */
export interface Slot {
  owner: Key;
  id: bigint;
  /** Share units not yet filled. */
  left: bigint;
  /** V: the value this order has filled so far (buys). */
  valueFilled: bigint;
  /** What a resting buy holds for its remainder (R7); 0 for a sell. */
  lock: bigint;
  next: number;
  prev: number;
  /** kindCode(kind), or 0 for an empty slot. */
  kind: number;
  /** The order's own limit, in cents. */
  price: number;
}

export function emptySlot(): Slot {
  return { owner: "", id: 0n, left: 0n, valueFilled: 0n, lock: 0n, next: 0, prev: 0, kind: 0, price: 0 };
}

const U16_MAX = 0xffff;

export class Book {
  readonly sideCap: number;
  /** Resting orders per side: [bids, asks]. */
  readonly count: [number, number];
  /** Per side, per level 0..99: the first and last slot (index + 1, 0 = none). */
  readonly head: [number[], number[]];
  readonly tail: [number[], number[]];
  readonly slots: Slot[];

  constructor(sideCap: number, count: [number, number], head: [number[], number[]], tail: [number[], number[]], slots: Slot[]) {
    const shaped = (a: number[][]) => a.length === 2 && a.every((l) => l.length === LEVELS);
    if (slots.length !== 2 * sideCap || !shaped(head) || !shaped(tail)) throw new BookError("Corrupt");
    this.sideCap = sideCap;
    this.count = count;
    this.head = head;
    this.tail = tail;
    this.slots = slots;
  }

  /** An empty book for a market of this side_cap. */
  static empty(sideCap: number): Book {
    const levels = () => new Array<number>(LEVELS).fill(0);
    const slots = Array.from({ length: 2 * sideCap }, emptySlot);
    return new Book(sideCap, [0, 0], [levels(), levels()], [levels(), levels()], slots);
  }

  clone(): Book {
    return new Book(
      this.sideCap,
      [this.count[0], this.count[1]],
      [[...this.head[0]], [...this.head[1]]],
      [[...this.tail[0]], [...this.tail[1]]],
      this.slots.map((s) => ({ ...s })),
    );
  }

  /** The live slot at index i (mutable: the engine writes fills through it). */
  slot(i: number): Slot {
    const s = Number.isInteger(i) ? this.slots[i] : undefined;
    if (s === undefined) throw new BookError("Corrupt");
    return s;
  }

  kind(i: number): Kind {
    const k = kindFromCode(this.slot(i).kind);
    if (k === null) throw new BookError("Corrupt");
    return k;
  }

  /** The order's axis price x. */
  x(i: number): number {
    return axis(this.kind(i), this.slot(i).price);
  }

  countOf(side: Side): number {
    return this.count[sideIx(side)];
  }

  /** The oldest order at the side's best level. */
  best(side: Side): number | null {
    const heads = this.head[sideIx(side)];
    for (let rank = 0; rank < 99; rank++) {
      const h = heads[level(side, rank)];
      if (h !== 0) return h - 1;
    }
    return null;
  }

  /** The order after slot i in its side's priority order: the next one at its
   *  level, else the oldest at the next worse level that has one. */
  after(i: number): number | null {
    const s = this.slot(i);
    if (s.next !== 0) return s.next - 1;
    const side = sideOf(this.kind(i));
    const x = this.x(i);
    const heads = this.head[sideIx(side)];
    for (let rank = 0; rank < 99; rank++) {
      const l = level(side, rank);
      if (better(side, l, x) || l === x) continue;
      const h = heads[l];
      if (h !== 0) return h - 1;
    }
    return null;
  }

  /** Every resting order on a side, in priority order. */
  orders(side: Side): number[] {
    const out: number[] = [];
    let cur = this.best(side);
    while (cur !== null) {
      out.push(cur);
      if (out.length > this.slots.length) throw new BookError("Corrupt");
      cur = this.after(cur);
    }
    return out;
  }

  /** R6: the newest order at the side's worst level, the seed like any other. */
  victim(side: Side): number | null {
    const tails = this.tail[sideIx(side)];
    for (let rank = 98; rank >= 0; rank--) {
      const t = tails[level(side, rank)];
      if (t !== 0) return t - 1;
    }
    return null;
  }

  /** The slot of the resting order with this id. */
  find(id: bigint): number | null {
    const i = this.slots.findIndex((s) => s.kind !== 0 && s.id === id);
    return i < 0 ? null : i;
  }

  /** Put an order at the back of its level, in the first empty slot. */
  rest(order: Slot): number {
    const i = this.slots.findIndex((s) => s.kind === 0);
    if (i < 0) throw new BookError("Corrupt");
    const k = kindFromCode(order.kind);
    if (k === null) throw new BookError("Corrupt");
    const side = sideIx(sideOf(k));
    const x = levelIndex(axis(k, order.price));
    const tail = this.tail[side][x];
    this.slots[i] = { ...order, next: 0, prev: tail };
    if (tail === 0) this.head[side][x] = i + 1;
    else this.slot(tail - 1).next = i + 1;
    this.tail[side][x] = i + 1;
    if (this.count[side] + 1 > U16_MAX) throw new BookError("Corrupt");
    this.count[side] += 1;
    return i;
  }

  /** Take an order off the book and empty its slot. */
  unlink(i: number): Returned {
    const s = { ...this.slot(i) };
    const k = kindFromCode(s.kind);
    if (k === null) throw new BookError("Corrupt");
    const side = sideIx(sideOf(k));
    const x = levelIndex(axis(k, s.price));
    if (s.prev === 0) this.head[side][x] = s.next;
    else this.slot(s.prev - 1).next = s.next;
    if (s.next === 0) this.tail[side][x] = s.prev;
    else this.slot(s.next - 1).prev = s.prev;
    if (this.count[side] === 0) throw new BookError("Corrupt");
    this.count[side] -= 1;
    this.slots[i] = emptySlot();
    return { id: s.id, owner: s.owner, kind: k, price: s.price, left: s.left, lock: s.lock };
  }
}

/** A level index for an axis price; book.rs would panic past the array, a
 *  broken book here. */
function levelIndex(x: number): number {
  if (!Number.isInteger(x) || x < 0 || x >= LEVELS) throw new BookError("Corrupt");
  return x;
}
