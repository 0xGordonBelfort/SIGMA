// Adding to a pool and taking out of it, step by step, the same on both networks.
//
// Founder, 2026-12-26: "they are two sided pools but denominated in USD front end,
// but they can add to the two sides lp with tokens they have in their holdings or
// swap for the necessary tokens before pairing a said pool". So other coins of
// theirs are sold first, the two halves are evened out on the pool itself, and then
// both go in.
//
// The pool is read again right before each step, and what a step really moved is
// read off the chain before the next is sized by it. A step that does not go
// through ends it there: `Stopped` says what had been swapped by then and what there is
// in hand, which the next try goes on from, so nothing is swapped twice for it.

import { addOf, evenOut, outOf, roomOf, type PoolAdd, type PoolOut, type PoolSides } from "./poolMath";
import type { Pool, PoolCoin } from "./types";

/** What a transaction changed in the wallet, its network fee included. */
export interface Moved {
  native: bigint;
  coin: bigint;
}

/** One network's wallet and one coin's pool. What is sent answers with its id once it
 *  is on the chain, and throws if it did not get there. */
export interface Hands {
  pool: () => Promise<PoolSides>;
  /** The reader's shares of it. */
  shares: () => Promise<bigint>;
  /** SOL or ETH for the coin with `buys`, the coin for them without, while the price
   *  moves no more than `room` percent. */
  swap: (amount: bigint, buys: boolean, room: number) => Promise<string>;
  add: (add: PoolAdd) => Promise<string>;
  takeOut: (shares: bigint, out: PoolOut) => Promise<string>;
  moved: (id: string) => Promise<Moved>;
}

/** One network's wallet, for the trades on every coin of it. */
export interface Trades {
  /** What stays in it for the network's own fees when one coin is swapped for
   *  another. */
  keep: bigint;
  /** Some of a coin of theirs for SOL or ETH, on its pool or its curve. */
  sell: (coin: PoolCoin, amount: bigint) => Promise<string>;
  /** SOL or ETH for a coin, the same way, and how much of it was paid: a curve takes no
   *  more than buys what it has left. */
  buy: (coin: PoolCoin, native: bigint) => Promise<{ id: string; paid: bigint }>;
  /** Why a coin cannot be bought with that much now, in words. Null when it can. */
  refusal: (coin: PoolCoin, native: bigint) => Promise<string | null>;
  /** What a trade of theirs changed in it, and what there is of SOL or ETH since. */
  moved: (coin: PoolCoin, id: string) => Promise<Moved & { left: bigint }>;
}

/** The same wallet, with its hands on the pools as well. */
export interface Wallet extends Trades {
  hands: (pool: Pool) => Hands;
}

/** What the two networks call a price that had moved: less came back than was to, or
 *  more of the coin was asked for. */
const MOVED = ["SlippageExceeded", "ExcessTokenInput"];

/** It was refused because the price had moved: worth another try as it is now. */
export function slipped(e: unknown): boolean {
  const { code, programError } = (e ?? {}) as { code?: string; programError?: { name?: string | null } | null };
  return MOVED.includes(programError?.name ?? code ?? "");
}

export interface Deposit {
  native: bigint;
  coin: bigint;
  /** Of the coin, what they hold besides. */
  spare: bigint;
  /** Something is swapped on the pool first. */
  swaps: boolean;
  /** Other coins of theirs, sold for SOL or ETH before that. */
  others: readonly { ticker: string; sell: () => Promise<string> }[];
}

/** What there is towards one, with no other coin left to sell for it. */
export type InHand = Omit<Deposit, "others">;

export type PoolStep = "swapping" | "adding" | "taking";

/** It ended before the pool was reached. */
export class Stopped extends Error {
  constructor(
    /** What had become cash by then. */
    readonly sold: readonly string[],
    /** The pool's own coin had been bought, or sold, for it. */
    readonly evened: "bought" | "sold" | null,
    /** What there was towards it by then. Null when that could not be read. */
    readonly has: Pick<Deposit, "native" | "coin"> | null,
    readonly why: unknown
  ) {
    super("The deposit stopped");
  }
}

export class TooSmall extends Error {}
export const TOO_SMALL = "Try a larger amount.";

/** Why that much SOL or ETH can't buy off a curve, in words. Null when it can. `least`:
 *  what it takes at a time. */
export function curveRefusal({ ticker }: PoolCoin, curve: PoolSides, native: bigint, least = 0n): string | null {
  const room = roomOf(curve);
  if (room !== null && native > room) return `${ticker} is almost sold out. Try a smaller amount.`;
  return native < least ? TOO_SMALL : null;
}

export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** What a chain says of something that is on it already. A node may be a moment
 *  behind, so it is asked again for a while: `read` is null for "not yet". */
export async function answered<T>(read: () => Promise<T | null>): Promise<T> {
  for (let turn = 0; turn < 25; turn++) {
    if (turn > 0) await pause(1_000);
    const got = await read().catch(() => null);
    if (got !== null) return got;
  }
  throw new Error("No answer");
}

const BPS = 10_000n;
/** How far the pool may move while each try is on its way, in hundredths of a
 *  percent, and in percent for a swap. A deposit goes in at what the pool stands at
 *  when it lands, so more of it on a later try costs the reader next to nothing; a
 *  swap pays for all of it. */
const ROOM = [50n, 150n, 400n];
const SWAP_ROOM = [1, 2, 3];
/** A swap of less than this part of the whole is not worth sending. */
const CRUMB = 200n;

async function again<T>(send: (n: number) => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await send(n);
    } catch (e) {
      if (n + 1 >= ROOM.length || !slipped(e)) throw e;
    }
  }
}

export async function addToPool(ask: Deposit, hands: Hands, at: (step: PoolStep) => void): Promise<PoolAdd> {
  let { native, coin } = ask;
  const sold: string[] = [];
  let evened: "bought" | "sold" | null = null;
  let known = true;
  const landed = async (id: string) => {
    known = false;
    const moved = await hands.moved(id);
    native += moved.native;
    coin += moved.coin;
    known = true;
  };
  try {
    if (ask.others.length > 0 || ask.swaps) at("swapping");
    for (const other of ask.others) {
      const id = await other.sell();
      sold.push(other.ticker);
      await landed(id);
    }
    if (ask.swaps) {
      let buys = false;
      const id = await again(async (n) => {
        const pool = await hands.pool();
        const { buy, sell } = evenOut(pool, native, coin, ask.spare, ROOM[0]);
        buys = buy > 0n;
        if (buys ? buy * CRUMB < native : sell * CRUMB < coin) return null;
        return hands.swap(buys ? buy : sell, buys, SWAP_ROOM[n]);
      });
      if (id !== null) {
        evened = buys ? "bought" : "sold";
        await landed(id);
      }
    }
    at("adding");
    // Of the coin they hold besides, only the room.
    const room = (coin * 2n * ROOM[0]) / BPS;
    const coins = coin + (ask.spare < room ? ask.spare : room);
    let added = addOf({ native: 0n, coin: 0n, shares: 0n, feeBps: 0 }, 0n, 0n, 0n);
    await again(async (n) => {
      added = addOf(await hands.pool(), native, coins, ROOM[n]);
      if (added.leastShares <= 0n) throw new TooSmall();
      return hands.add(added);
    });
    return added;
  } catch (e) {
    throw new Stopped(sold, evened, known ? { native, coin } : null, e);
  }
}

export async function takeFromPool(pct: number, hands: Hands, at: (step: PoolStep) => void): Promise<PoolOut> {
  at("taking");
  const mine = await hands.shares();
  // Solana's read says none when it got no answer.
  if (mine === 0n) throw new Error("No shares");
  const shares = pct >= 100 ? mine : (mine * BigInt(Math.round(pct))) / 100n;
  let out: PoolOut = { native: 0n, coin: 0n, leastNative: 0n, leastCoin: 0n };
  await again(async (n) => {
    out = outOf(await hands.pool(), shares, ROOM[n]);
    if (out.leastNative <= 0n || out.leastCoin <= 0n) throw new TooSmall();
    return hands.takeOut(shares, out);
  });
  return out;
}
