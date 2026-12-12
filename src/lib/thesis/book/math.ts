// The book's arithmetic: R1's value and rake, R5's split, R7's lock, the
// seed's fee-inclusive size and the trading close. Ported from book.rs; every
// u64 that book.rs adds with checked_add is tested here against 2^64 − 1.

import {
  assertI64,
  assertU64,
  assertUint,
  BookError,
  BPS,
  CLOSE_LEAD_MAX_SECS,
  CLOSE_LEAD_MIN_SECS,
  I64_MAX,
  I64_MIN,
  LOT,
  MAX_QTY,
  PRICE_MAX,
  PRICE_MIN,
  U64_MAX,
  type BookErrorName,
  type Legs,
  type Rates,
  type Seeded,
} from "./types";

/** u64 a + b, or `err` (Overflow) past 2^64 − 1: book.rs's checked_add. */
export function add(a: bigint, b: bigint, err: BookErrorName = "Overflow"): bigint {
  const s = a + b;
  if (s > U64_MAX) throw new BookError(err);
  return s;
}

/** u64 a − b, or `err` below zero: book.rs's checked_sub, which names its
 *  error at each call (Corrupt, NotEnoughShares). */
export function sub(a: bigint, b: bigint, err: BookErrorName): bigint {
  const d = a - b;
  if (d < 0n) throw new BookError(err);
  return d;
}

function assertRates(r: Rates): void {
  assertUint(r.rakeBps, 0xffff, "rake_bps");
  assertUint(r.authorBps, 0xffff, "author_bps");
  assertUint(r.creatorBps, 0xffff, "creator_bps");
}

/** R1: value(q, p) = q × p ÷ 100, exact for a whole number of lots. */
export function value(q: bigint, p: number): bigint {
  assertU64(q, "q");
  assertUint(p, 0xff, "p");
  const v = (q * BigInt(p)) / 100n;
  if (v > U64_MAX) throw new BookError("Overflow");
  return v;
}

/** R1's Rk: the rake owed on V of buy value, rounded up to the unit, that is
 *  (V·rake_bps + BPS − 1) ÷ BPS. book.rs casts the u128 result to u64; that
 *  truncation is kept, though it never bites while rake ≤ 10,000 (the result
 *  is then at most V). */
export function rk(v: bigint, rakeBps: number): bigint {
  assertU64(v, "V");
  assertUint(rakeBps, 0xffff, "rake_bps");
  return BigInt.asUintN(64, (v * BigInt(rakeBps) + BPS - 1n) / BPS);
}

/** Unchecked u64 arithmetic in book.rs panics when it leaves u64 (the release
 *  profile keeps overflow checks). It cannot for any rates a market accepts;
 *  here it is a caller's bug, never a BookError. */
function panicked(what: string): never {
  throw new RangeError(`${what} leaves u64: book.rs panics here (rates outside any market's bounds)`);
}

/** R5: the legs of one buyer's r: author = floor(r × author ÷ rake), creator
 *  likewise, and Sigma the rest. A zero total puts all of r on Sigma. */
export function split(r: bigint, rates: Rates): Legs {
  assertU64(r, "r");
  assertRates(rates);
  if (rates.rakeBps === 0) return { sigma: r, author: 0n, creator: 0n };
  const rake = BigInt(rates.rakeBps);
  const author = BigInt.asUintN(64, (r * BigInt(rates.authorBps)) / rake);
  const creator = BigInt.asUintN(64, (r * BigInt(rates.creatorBps)) / rake);
  const sigma = r - author - creator;
  if (sigma < 0n) panicked("Sigma's leg");
  return { sigma, author, creator };
}

/** R5: the rake on one more fill of `v` by a buy that has filled `vBefore` so
 *  far: Rk(vBefore + v) − Rk(vBefore). Summed over any split of an order into
 *  fills, the rakes telescope to Rk of the order's whole value. */
export function fillRake(vBefore: bigint, v: bigint, rates: Rates): { r: bigint; legs: Legs } {
  assertRates(rates);
  const after = add(vBefore, v);
  const r = rk(after, rates.rakeBps) - rk(vBefore, rates.rakeBps);
  if (r < 0n) panicked("the fill's rake");
  return { r, legs: split(r, rates) };
}

/** R7 and R11.4: the USDC a resting buy keeps aside for its unfilled `left` at
 *  limit p, given `vBefore` already filled: value(left, p) plus the rake that
 *  value would add. */
export function lockFor(left: bigint, p: number, vBefore: bigint, rates: Rates): bigint {
  const v = value(left, p);
  const { r } = fillRake(vBefore, v, rates);
  return add(v, r);
}

/** closes_at = resolves_at − clamp(window ÷ 10, 60 s, 1 h); null for an empty
 *  or negative window, or one outside i64. */
export function closesAt(createdAt: bigint, resolvesAt: bigint): bigint | null {
  assertI64(createdAt, "created_at");
  assertI64(resolvesAt, "resolves_at");
  const window = resolvesAt - createdAt;
  if (window < I64_MIN || window > I64_MAX || window <= 0n) return null;
  let lead = window / 10n;
  if (lead < CLOSE_LEAD_MIN_SECS) lead = CLOSE_LEAD_MIN_SECS;
  if (lead > CLOSE_LEAD_MAX_SECS) lead = CLOSE_LEAD_MAX_SECS;
  const at = resolvesAt - lead;
  return at < I64_MIN ? null : at;
}

/**
 * The seed's size. Checked in this order: SeedOutOfRange unless minSeed ≤
 * amount ≤ maxSeed (a maxSeed of 0 means uncapped); PriceOutOfRange; then
 * BadQuantity unless the result is between one lot and MAX_QTY. The amount
 * pays the seed's fee as well as its value: the estimate amount·BPS ÷
 * ((BPS + rake)·100·p) lots is stepped down a lot at a time until its lock
 * fits, and only that lock is pulled.
 */
export function seedSize(amount: bigint, price: number, minSeed: bigint, maxSeed: bigint, rates: Rates): Seeded {
  assertU64(amount, "amount");
  assertUint(price, 0xff, "price");
  assertU64(minSeed, "min_seed");
  assertU64(maxSeed, "max_seed");
  assertRates(rates);
  if (amount < minSeed || (maxSeed !== 0n && amount > maxSeed)) throw new BookError("SeedOutOfRange");
  if (price < PRICE_MIN || price > PRICE_MAX) throw new BookError("PriceOutOfRange");
  const perLot = (BPS + BigInt(rates.rakeBps)) * 100n * BigInt(price);
  let lots = (amount * BPS) / perLot;
  // book.rs's lock closure: None (stop shrinking) when the lots' quantity or
  // its lock leaves u64.
  const lockOf = (n: bigint): bigint | null => {
    const q = n * LOT;
    if (q > U64_MAX) return null;
    try {
      return lockFor(q, price, 0n, rates);
    } catch (e) {
      if (e instanceof BookError) return null;
      throw e;
    }
  };
  for (;;) {
    if (lots <= 0n) break;
    const l = lockOf(lots);
    if (l === null || l <= amount) break;
    lots -= 1n;
  }
  const qty = lots * LOT;
  if (qty < LOT || qty > MAX_QTY) throw new BookError("BadQuantity");
  return { qty, pulled: lockFor(qty, price, 0n, rates) };
}
