// Spot orders: what the coin in an owner's wallet is for. Pure: no clock and no
// network. book.check.ts runs every branch.
//
// An order is placed and shown in dollars, and a launch is paid for in its chain's own
// coin, out of its owner's wallet. So the coin is made of dollars as the order is placed
// (dollars.ts), and what the order leaves is made dollars again. The chain says how much
// is in the wallet. What it is for is kept here, a book to each wallet:
//
//   set aside    what each limit buy that waits there pays at the most (`payMostRaw`)
//   the rest     what was made of dollars, or brought in by a sale of Sigma's own, and no
//                order has. (A sale that its owner slides is the page's to bring back, as
//                any of theirs is.)
//   the swaps    each one that the owner's page was asked for, from before it begins until
//                it is known what came of it: whichever of their devices they open next
//                can find that out
//
// Whatever else is there is its owner's own, and is never swapped.
//
// THE NEXT ORDER TAKES WHAT IS THERE. The rest first, whichever order it was swapped for
// and on whichever device; then the owner's own coin; and only what is still missing is
// made of dollars. What no order takes goes back.
//
// ONLY WHAT IS THERE. Nothing is locked (funds.ts), so the wallet is read each time.
// What its owner has spent since is gone, and is not made up for from anything else. The
// first look that sees it writes that down: what comes in later is their own. (The page
// looks right after whatever takes some of it: dollars.ts `byHand`.)
//
// Nobody can swap while the owner is away: what they have allowed Sigma holds no swap
// (permit/rules.ts). Their own page does it, the next time they are there.

import {
  BACK_AGAIN_MS,
  BACK_FROM_USD,
  PRIOR_SLIDE_SEARCH_MS,
  SHOWN_AFTER_MS,
  SWAPPED_WAITS_MS,
  SWAP_FOR_MS,
} from "./constants";
import type { CoinBook, CoinHeld, CoinSwap, NetworkScope } from "./ports";
import { ORDER_SIDE, type OrderRecord } from "./types";
import { coinDecimals, inWhole } from "./units";

/** The network that a chain's wallets are on here. Null: there is none here. */
export const networkIn = (chain: string, scope: NetworkScope): string | null =>
  chain === "solana" ? scope.cluster : chain === "robinhood" && scope.evmChainId !== null ? String(scope.evmChainId) : null;

export const lesser = (a: bigint, b: bigint): bigint => (a < b ? a : b);
/** ... and never under nothing. */
export const less = (a: bigint, b: bigint): bigint => (a > b ? a - b : 0n);

/**
 * How much of what it had of its owner's dollars has an order left in the chain's coin,
 * or made of what it sold? Null: its last slide may have traded without anybody knowing
 * it yet, and that is settled first. After that goes what is more likely. One that ended
 * because its trade could never be proved did make it, and counts as having paid all that
 * was set aside for it: what lies there may be its owner's own. One that was taken down
 * with a slide that nobody can explain made none.
 */
export function leftBy(o: OrderRecord, now: number): bigint | null {
  const mayHaveTraded = o.attention !== null || o.status === "failed";
  if (mayHaveTraded && now <= (o.fillEndedAt ?? o.closedAt ?? now) + PRIOR_SLIDE_SEARCH_MS) return null;
  const filled = o.status === "filled";
  if (ORDER_SIDE[o.kind] === "sell") return filled && o.filledAway ? (o.filledQuoteRaw ?? 0n) : 0n;
  const [most, swapped] = [o.payMostRaw ?? 0n, o.swappedRaw ?? 0n];
  // What it paid came out of its owner's own coin first. (Not known what: then it was all
  // that had been set aside.)
  const paid = filled || o.status === "failed" ? (o.filledQuoteRaw ?? most) : 0n;
  return less(swapped, less(paid, most - swapped));
}

/** An order that is over, and that its wallet's book is to hear of. */
export const toBook = (o: OrderRecord): boolean =>
  o.bookedAt === null && (o.swappedRaw !== null || (o.filledAway && ORDER_SIDE[o.kind] === "sell"));

/** A swap back takes its coin out of the rest as it begins, and one into the coin adds to
 *  it as it is told. */
const adds = (s: Pick<CoinSwap, "back" | "units" | "moved">): bigint => (s.back ? -(s.moved ?? s.units) : (s.moved ?? 0n));

/**
 * What came of this swap is told: how much moved, and what that makes of the rest, which
 * can be less than nothing (ports.ts `CoinBook`). Null: it is known already. (The first
 * word stands, but for "nothing": it may have come in after all.)
 */
export function endedAs(s: CoinSwap, units: bigint, rest: bigint): { moved: bigint; rest: bigint } | null {
  if (s.moved !== null && (s.moved > 0n || units === 0n)) return null;
  const moved = s.back ? lesser(units, s.units) : units;
  return { moved, rest: rest + adds({ ...s, moved }) - adds(s) };
}

/** May it still take something out of the wallet, or bring something in? */
export const onItsWay = (s: CoinSwap, now: number): boolean => s.endedAt === null && now - s.begunAt < SWAP_FOR_MS;

/** What is swapped for one placement, and for others. */
export interface SwappedFor {
  /** What came in for this one, and how much of the coin it needed when that was asked
   *  for. */
  brought: bigint;
  needed: bigint;
  /** Each that is on its way in for others: at least so much of the coin. It may be in the
   *  wallet by now, and is theirs. */
  others: bigint[];
  /** ... and of every other one of which nobody has said what came of it: so much of what
   *  is there may be of dollars too. */
  unsaid: bigint;
}

const units = (swaps: readonly CoinSwap[]): bigint => swaps.reduce((all, s) => all + (s.moved ?? s.units), 0n);

/** `askKey`: what its page sends the placement under. */
export function swappedFor(askKey: string, book: CoinBook, now: number): SwappedFor {
  const its = book.swaps.filter((s) => !s.back && s.askKey === askKey && (s.moved ?? 0n) > 0n);
  const [others, unsaid]: CoinSwap[][] = [[], []];
  for (const s of book.swaps.filter((s) => s.moved === null)) {
    const goes = onItsWay(s, now);
    if (goes && !s.back && s.askKey !== askKey) others.push(s);
    // (What is on its way out is not counted on by anybody.)
    else if (!goes || !s.back) unsaid.push(s);
  }
  return { brought: units(its), needed: its.at(-1)?.needs ?? 0n, others: others.map((s) => s.units), unsaid: units(unsaid) };
}

/** An order may be about to be placed with what this one has just brought in. */
const justIn = (s: CoinSwap, now: number): boolean => !s.back && s.moved !== 0n && s.endedAt !== null && now - s.endedAt < SWAPPED_WAITS_MS;

/** How much of the coin is on its way in or out, or has just come in for an order: none of
 *  it is there for anything else. */
export const inPassing = (book: CoinBook, now: number): bigint =>
  units(book.swaps.filter((s) => onItsWay(s, now))) + lesser(less(book.rest, 0n), units(book.swaps.filter((s) => justIn(s, now))));

/** The swaps that a book is read with: every one of which nobody has said yet what came of
 *  it, however long ago it began; and the ones that ended since then. */
export const swapsSince = (now: number): number => now - 2 * SWAP_FOR_MS;

/** A wallet's coin, by its chain and its book together. */
export interface Counted {
  /** In it for certain: what is known to have left since it was read is not. */
  there: bigint;
  /** ... how much of that is for the limit buys that wait there, with what each one's trade
   *  costs, */
  aside: bigint;
  /** (of which so much for that cost,) */
  fees: bigint;
  /** ... of this how much may have been paid already: a trade for it is being looked for, */
  doubt: bigint;
  /** ... and how much may still leave it on its way back into dollars. */
  leaving: bigint;
  /** What no order has, with what the ones that are over left. (As the book's own, it can be
   *  less than nothing.) */
  rest: bigint;
  booked: string[];
  /** The buys that have less of dollars than was counted for them, with what they have: ones
   *  that wait, and ones that are over and may have traded without anybody knowing it yet. */
  lowered: { id: string; swappedRaw: bigint }[];
  /** Something has moved there since it was read, or may have. */
  moved: boolean;
  /** Less is there than was counted, and it cannot be told yet whether that is gone. */
  unsure: boolean;
}

/**
 * `live`: the buys that wait there. `over`: the orders on that wallet that are over, the
 * latest of them at the least, and any whose place is just being taken. `doubted`: of the
 * ones that wait, those that may have traded without anybody knowing it yet. `each`: what
 * the trade of one costs beside what it pays.
 */
export function countCoin(
  held: { units: bigint; at: number },
  each: bigint,
  book: CoinBook,
  live: readonly OrderRecord[],
  over: readonly OrderRecord[],
  doubted: (o: OrderRecord) => boolean,
  now: number
): Counted {
  const since = held.at - SHOWN_AFTER_MS;
  const fees = each * BigInt(live.length);
  const sum = (orders: readonly OrderRecord[]) => orders.reduce((all, o) => all + (o.payMostRaw ?? 0n) + each, 0n);
  const [aside, doubt] = [sum(live), sum(live.filter(doubted))];
  let [gone, rest, moved] = [0n, book.rest, false];
  let unsaid = book.swaps.some((s) => s.moved === null);
  const booked: string[] = [];
  const unproved: OrderRecord[] = [];
  for (const o of over) {
    if (o.filledAt !== null && o.filledAt >= since) {
      moved = true;
      // (With what its trade cost beside that. Nobody has written that down.)
      if (ORDER_SIDE[o.kind] === "buy") gone += (o.filledQuoteRaw ?? o.payMostRaw ?? 0n) + each;
    }
    if (!toBook(o)) continue;
    const left = leftBy(o, now);
    if (left === null) {
      unsaid = true;
      unproved.push(o);
      continue;
    }
    rest += left;
    booked.push(o.id);
  }
  for (const s of book.swaps) {
    if (s.endedAt !== null && s.endedAt >= since && s.moved !== 0n) {
      moved = true;
      if (s.back) gone += s.moved ?? 0n;
    }
  }
  const there = less(held.units, gone);
  // (One that is for more than there is has left by now, or never will. What has gone may
  // be off this reading already: so for more than that.)
  const leaving = lesser(units(book.swaps.filter((s) => s.back && onItsWay(s, now) && s.units <= held.units)), there);

  // So much less is of dollars than was counted. The ones that may have traded had it first:
  // a trade of theirs has paid with it then, and what that left comes out the same. Then the
  // rest did; and then the buys that wait, the latest of them first.
  const lowered = new Map<string, bigint>();
  const has = (o: OrderRecord) => lowered.get(o.id) ?? o.swappedRaw ?? 0n;
  const lower = (by: bigint) => {
    let more = by;
    const takes = (orders: readonly OrderRecord[]) => {
      for (const o of orders) {
        const took = lesser(more, has(o));
        if (took > 0n) lowered.set(o.id, has(o) - took);
        more -= took;
      }
    };
    takes(unproved);
    const ofRest = lesser(more, less(rest, 0n));
    rest -= ofRest;
    more -= ofRest;
    takes([...live].sort((a, b) => b.createdAt - a.createdAt));
  };
  // Its owner has spent some: their own coin first, and then of this. (That is only known
  // where nothing else can be why there is less.)
  const lacks = less([...unproved, ...live].reduce((all, o) => all + has(o), rest), there);
  const settled = !moved && doubt === 0n && leaving === 0n;
  if (settled) lower(lacks);
  // Everything has been said, and orders were counted to have what never came of dollars.
  // (What is more than the ones have that wait had one that is over: it was its owner's own.)
  if (!unsaid && rest < 0n) {
    const never = -rest;
    rest = 0n;
    lower(never);
  }
  return { there, aside, fees, doubt, leaving, rest, booked, lowered: [...lowered].map(([id, swappedRaw]) => ({ id, swappedRaw })), moved, unsure: lacks > 0n && !settled };
}

/** How much of it goes back into dollars now. `later`: none, and there may be some in a
 *  while. */
export function goesBack(c: Counted, held: CoinHeld, book: CoinBook, chain: string, now: number): { units: bigint; later: boolean } {
  const worthIt = (units: bigint) => inWhole(units, coinDecimals(chain)) * held.usd >= BACK_FROM_USD;
  // One that came to nothing is not tried again at once.
  const failed = (s: CoinSwap) => s.back && s.moved === 0n && s.endedAt !== null && now - s.endedAt < BACK_AGAIN_MS;
  const waits = book.swaps.some((s) => failed(s) || justIn(s, now) || (!s.back && onItsWay(s, now)));
  const units = lesser(c.rest, less(c.there, c.aside + c.leaving + held.keep));
  if (worthIt(units) && !waits) return { units, later: false };
  const passing = waits || c.moved || c.doubt > 0n || c.leaving > 0n;
  return { units: 0n, later: c.unsure || (passing && worthIt(c.rest)) || book.swaps.some((s) => onItsWay(s, now)) };
}
