// Spot orders: the seams of the hand (hand.ts), which makes the trade of an
// order that fills by itself. Its check runs it against scripted markets, and
// the proofs on local chains against real ones. Types only.

import type { EvidenceResult } from "../ports";
import type { Grant, PermitWallet } from "../permit/types";
import type { ExecutorId, FillPlan, FillSizing, OrderRecord, OrderRefusal } from "../types";

// ─────────────────────────── the permission ───────────────────────────

/** The permission one order's trade is made on, as its list was last seen. */
export interface Permit {
  /** Its own name in Sigma's record. */
  id: string;
  wallet: PermitWallet;
  /** Privy's own name for the wallet. */
  walletId: string;
  grant: Grant;
  /** When its list was seen. */
  seenAt: number;
}

export interface PermitBook {
  /** Null: this order has none now. Its owner gave none or has turned it off, it
   *  is over or about to be, or it was written for another key or by other rules
   *  than this build's. Throws where that cannot be read. */
  of(order: OrderRecord, now: number): Promise<Permit | null>;
  /** Privy did not sign what it was seen to allow. Is it there still?
   *   stands  it is, word for word: it is this one trade that they do not take
   *   gone    the key or the list is not what it was. Nothing more is made on it, for
   *           any order, until it has been seen again
   *   later   they did not say, or it has been seen anew meanwhile */
  refused(order: OrderRecord, permit: Permit): Promise<"stands" | "gone" | "later">;
}

// ─────────────────────────── the market ───────────────────────────

/** One trade, as it is asked of its market. */
export interface TradeAsk {
  order: OrderRecord;
  permit: Permit;
  sizing: FillSizing;
  /** Dollars a token, on the whole trade, that it may not be worse than: a
   *  limit order's and a take profit's own price, or worse by a hair. Null for
   *  a stop. */
  worstUsd: number | null;
  /** How much less than the market offers right now it may bring, in hundredths
   *  of a percent. */
  withinBps: number;
  /** How many were sent for this readiness and did not go through: the next one
   *  offers the network more. */
  tries: number;
}

/** What the market gives for it right now, in base units: what the trade pays,
 *  what it brings, and the least it is to bring. */
export interface Offer {
  pays: bigint;
  brings: bigint;
  least: bigint;
  /** The price that comes to, in dollars a token, fees and all. */
  priceUsd: number;
  /** Is that good enough (`worstUsd`)? */
  meets: boolean;
}

/**
 * Why a trade cannot be made.
 *   later   nothing is wrong with it: something did not answer
 *   price   the market moved, or gives less than it may
 *   permit  the permission does not reach it: it is for another market than the coin
 *           is on now, or for less money
 *   refused Privy did not sign it, though the permission was seen to hold it
 *   gone    there is none of the token in the wallet to sell
 *   owner   this is no trade the hand can make for its owner (there is not
 *           enough in the wallet, the coin's own rules ask for more than a plain
 *           trade): it is theirs to slide
 */
export interface Cannot {
  cannot: "later" | "price" | "permit" | "refused" | "gone" | "owner";
  why: string;
}

/** A trade that is signed and not sent. */
export interface Signed {
  /** Its name, as an order keeps it (fill.ts `makeFillRef`). */
  ref: string;
  /** What goes to the network. */
  bytes: string;
  /** It can land until then and never after: the last block of Solana's that
   *  takes it, or its own deadline by Robinhood's clock, in milliseconds. */
  lastBlock: number | null;
  deadline: number | null;
}

/** One chain's markets, and the wallet's own signature. Nothing here throws. */
export interface Trader {
  offer(ask: TradeAsk): Promise<Offer | Cannot>;
  /** Writes the trade, tries it out against the chain as it stands, has it
   *  signed under the wallet's list, and reads what came back: it is exactly
   *  what was asked for, or it is not used. Sends no trade. (A market of
   *  Robinhood's that takes the tokens itself is let at so many of them first:
   *  that is a transaction of its own, and trades nothing.) */
  make(ask: TradeAsk, offer: Offer): Promise<Signed | Cannot>;
  /** Hand it to the network, again if need be. The same bytes are one trade
   *  however often they are sent. */
  send(signed: Signed): Promise<void>;
  /** Can it still land? False only where the chain itself says that its time is
   *  over and that it is not there. Null: nobody can say now. */
  mayLand(signed: Signed): Promise<boolean | null>;
  /** The fewest tokens its owner has had in this wallet at any moment since that
   *  buy, the most, and what they have now: what they have sold by hand meanwhile is
   *  not the buy's to sell again. Null where the chain's record of it cannot be read just
   *  now, and "never" where it cannot be however often it is asked: there is more of it
   *  than is ever read, or nothing to begin at. */
  heldSince(buy: OrderRecord): Promise<{ least: number; most: number; now: number } | "never" | null>;
}

/** What is left for a buy's own exit to sell. (Of any other order it says nothing.) */
export interface OwnLeft {
  /** At most so many tokens. Null: that is not known. */
  most: number | null;
  /** The wallet has held none but the buy's own since: whatever is there is what is
   *  left of those. Null: that could not be read, and it is asked again. */
  alone: boolean | null;
}

// ─────────────────────────── its own record ───────────────────────────

/** Where the hand's trades for one order stand (the table SpotOrderTry). */
export interface Try {
  orderId: string;
  /** The readiness they are for (the order's `triggeredAt`). */
  readyAt: number;
  /** How many were sent and did not go through, and when the next may begin. */
  tries: number;
  nextAt: number | null;
  /** Which of the order's slides this was written of (`fillAttempts`): the last
   *  one of the hand's. 0: there was none. */
  slide: number;
  /** Its trade, until it is known what became of that: also once it was let go, where
   *  its time was over and nobody could say. By its name it is asked for again before
   *  the next one, and never searched for among its owner's own (service.ts
   *  `ownLast`). */
  sent: Signed | null;
  /** That slide is KNOWN to have traded nothing, and nobody need look for its
   *  trade before the next one. (Not one that was let go only because its time was
   *  over.) */
  settled: boolean;
}

export interface TryStore {
  of(orderIds: readonly string[]): Promise<Map<string, Try>>;
  /** Kept in the place of what is there, unless that is of a LATER slide: a
   *  watcher that lost its turn may still have a word to say of the one before. */
  put(one: Try, now: number): Promise<void>;
}

// ─────────────────────────── all of it ───────────────────────────

export interface HandDeps {
  /** May a trade be begun? Its own switch, and Sigma's key is set up. What is
   *  under way already is seen to its end either way. */
  on(): boolean;
  permits: PermitBook;
  /** Null: no trade is made on that chain here. */
  trader(chain: string): Trader | null;
  tries: TryStore;
  /** For the pauses while a trade that was sent is watched for. */
  sleep(ms: number): Promise<void>;
  /** From 0 up to 1. */
  random(): number;
}

/** What the service does to an order at the hand's word. */
export interface HandCalls {
  now(): number;
  /** A random token no one can guess. */
  newToken(): string;
  get(id: string): Promise<OrderRecord | null>;
  /** What its trade would pay if it were taken up now: `begin` counts it out for
   *  good. Null: nothing there is its own to sell, and `begin` says so. */
  sizeNow(order: OrderRecord): Promise<FillSizing | null>;
  /** Take it up for one trade, as a slide does, under this claim. (What became of the
   *  hand's last trade of it, or of the other one of its pair, is read from the hand's
   *  own record.) */
  begin(order: OrderRecord, claimId: string, own: OwnLeft): Promise<{ ok: true; order: OrderRecord; plan: FillPlan } | { ok: false; refusal: OrderRefusal }>;
  /** Write the trade's name on it, and give it as it stands then. Null: it is not
   *  this claim's any more, or it is about to end, and the trade is not to be
   *  sent. */
  name(order: OrderRecord, claimId: string, ref: string): Promise<OrderRecord | null>;
  /** Is this trade on its chain, and is it this order's? */
  check(order: OrderRecord, ref: string): Promise<EvidenceResult>;
  /** It is filled by this. "used": that trade fills another order already;
   *  "moved": it was not this slide's to fill any more. */
  fill(order: OrderRecord, proof: Extract<EvidenceResult, { state: "confirmed" }>, priceUsd: number | null): Promise<"filled" | "used" | "moved">;
  /** Let it go: ready again, with nobody told. `unsure`: a trade did go through
   *  and could not be tied to its owner. */
  letGo(order: OrderRecord, why: string, unsure?: boolean): Promise<void>;
  /** The order ends: what became of its trade cannot be found out. */
  giveUp(order: OrderRecord): Promise<void>;
  /** Its owner is told that it is ready, if they have not been, and `executor`
   *  fills it from now on. False: it has moved since, or somebody told them. */
  tell(order: OrderRecord, executor: ExecutorId, why: string): Promise<boolean>;
  /** The buy that this exit was for has been sold by hand: both are over. */
  putAway(exit: OrderRecord): Promise<void>;
}

/** One order for it to see to: it is at its level now, and fills by itself or was
 *  to (its owner has not been told); or a trade of the hand's is under way for it.
 *  `priceUsd`: what the asset traded at as this look read it. Null: that could not be
 *  read. (Of one that is ready, nobody can say then whether it still would be.) */
export interface HandJob {
  order: OrderRecord;
  priceUsd: number | null;
}

export interface HandTally {
  /** Trades that were sent. */
  sent: number;
  /** Owners told that an order of theirs is ready after all, and why the first of
   *  them was. */
  told: number;
  because: string | null;
  /** Ready orders that this look had no time left for, or that wait for another
   *  trade of the same wallet's. */
  waited: number;
  errors: number;
  trouble: string | null;
}
