// Spot orders: the seams of the permission (service.ts): the door to Privy, the
// table it is kept in, the owner's wallets and orders, and what a coin is. Its
// check and the proofs on local chains stand something else behind each. Types
// only.

import type { ExecutorId, OrderRecord } from "../types";
import type { CoinFacts } from "./grants";
import type { Grant, PermitChain, PermitRule, PermitWallet } from "./types";

// ─────────────────────────── Privy ───────────────────────────

/**
 * What a call to Privy came to.
 *   refused   the wallet's list does not allow it
 *   no-right  they do not take this key's word, or the owner's, for it
 *   later     they did not answer, or asked us to wait
 *   wrong     they turned the call itself down: something is set up wrongly here
 * `said` is a code of theirs or a status, never a key and never a message.
 */
export type Said<T> = { ok: true; value: T } | { ok: false; trouble: "refused" | "no-right" | "later" | "wrong"; said: string };

/** A wallet, as Privy keep it. */
export interface PrivyWallet {
  id: string;
  /** Who speaks for its owner there. Null: the wallet is not kept in the way
   *  that lets anybody be allowed to sign with it. */
  ownerId: string | null;
  /** Every key beside its owner's that may sign with it, and the lists that hold
   *  each one to its trades. */
  signers: { id: string; lists: string[] }[];
}

/** One transaction for Robinhood, with nothing left open. */
export interface RobinhoodTx {
  chainId: number;
  /** With its checksum: a rule compares the letters. */
  to: string;
  value: bigint;
  data: string;
  nonce: number;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

/** Nothing here throws, and nothing here moves anything: a wallet is looked at,
 *  a list is kept, and a transaction is signed and handed back. */
export interface PrivyDoor {
  /** Sigma's trading key, as Privy name it. */
  signerId: string;
  /** Is this the key that they know by that name, and enough to sign alone? Null: they
   *  know none by it. */
  itsOwn(): Promise<Said<boolean | null>>;
  /** Null: there is no such wallet there. */
  walletAt(address: string): Promise<Said<PrivyWallet | null>>;
  /** A list that allows nothing, whose rules only `ownerId` may change. Asked for
   *  twice with the same `key` within a day it is one list. (Should it be two after
   *  all, one that allows nothing is left over, on no wallet.) */
  newList(chain: PermitChain, ownerId: string, key: string): Promise<Said<string>>;
  /** Everything on it is replaced by `rules`, on its owner's signature over them
   *  and `expiry`. Gives what it holds then. */
  writeList(listId: string, rules: readonly PermitRule[], signature: string, expiry: number): Promise<Said<unknown>>;
  /** What it holds, and who alone may change that. Null: there is no such list. */
  list(listId: string): Promise<Said<{ ownerId: string | null; rules: unknown } | null>>;
  /** Both in base64. */
  signSolana(walletId: string, transaction: string): Promise<Said<string>>;
  /** Gives the signed transaction, in hex. */
  signRobinhood(walletId: string, tx: RobinhoodTx): Promise<Said<string>>;
}

// ─────────────────────────── what is kept ───────────────────────────

/** A list that was made up for a wallet and waits for its owner's signature. */
export interface PermitAsk {
  id: string;
  grants: Grant[];
  /** What is signed with it: after this Privy take it no more. In milliseconds. */
  expiresAt: number;
  /** Being sent on, since then. */
  takenAt: number | null;
}

/** What is known of one wallet's permission (the table SpotOrderPermit). */
export interface PermitRow {
  id: string;
  userId: string;
  wallet: PermitWallet;
  /** Privy's own names for the wallet and its list, once they are known. */
  walletId: string | null;
  listId: string | null;
  /** The key that the owner's browser was told to put on the wallet, until it is
   *  seen to be gone from there. */
  signerId: string | null;
  /** What the list was last SEEN to allow that key, by which rules, and when.
   *  `verifiedAt` null: nobody has seen it yet, or it is in doubt. */
  grants: Grant[] | null;
  rulesVersion: number;
  verifiedAt: number | null;
  ask: PermitAsk | null;
  /** Its owner has turned this off: when they last said so. */
  offAt: number | null;
}

/** One rule goes through all of these: an ask that is being sent on holds up
 *  whatever comes after it, until its caller has the answer (`verified`,
 *  `dropAsk`) or its time is over. A list that was only late can then never land on
 *  top of a newer one. */
export interface PermitStore {
  /** An account's, on these networks. */
  ofAccount(userId: string, on: readonly Pick<PermitWallet, "chain" | "network">[]): Promise<PermitRow[]>;
  ofWallet(userId: string, wallet: PermitWallet): Promise<PermitRow | null>;
  /** Their owner agrees that orders fill by themselves from these wallets: a row
   *  for each, and none of them off. `askedAt`: when they said so. One that they
   *  have turned off since stays off (a word can arrive after a later one). */
  allow(userId: string, wallets: readonly PermitWallet[], askedAt: number): Promise<void>;
  /** ... or no longer does. Nothing is made on any of them from this moment. */
  turnOff(userId: string, wallets: readonly PermitWallet[], askedAt: number): Promise<void>;
  /** A row for each of these that has none. One that is there, off or not, is left
   *  as it is. */
  add(userId: string, wallets: readonly PermitWallet[]): Promise<void>;
  /** Privy's names for a wallet, its list, and the key that its owner's browser is
   *  about to be told of. Nothing has been seen or asked of these yet. `was`: the
   *  list it had. False: it has another one by now, or an ask is being sent on. */
  setList(id: string, was: string | null, is: { walletId: string; listId: string; signerId: string }, now: number): Promise<boolean>;
  /** In the place of whatever was asked before. False: that is being sent on, or
   *  its owner has turned it off. */
  setAsk(id: string, ask: Pick<PermitAsk, "id" | "grants" | "expiresAt">, now: number): Promise<boolean>;
  /** Taken to be sent on, once, by one caller. Null: somebody has it, or there is
   *  a newer one, or its time is over, or its owner has turned it off. */
  takeAsk(id: string, askId: string, now: number): Promise<PermitRow | null>;
  /** It was seen on the wallet as this ask had it. False: it is not this ask that
   *  counts any more, or the key has been seen to be gone since. */
  verified(id: string, askId: string, rulesVersion: number, now: number): Promise<boolean>;
  /** Nothing became of this ask, and nothing can. */
  dropAsk(id: string, askId: string, now: number): Promise<void>;
  /** The wallet carries Sigma's key no more. False: a page that was asked to put it
   *  there may still be about to, until that ask's time is over. */
  signerGone(id: string, now: number): Promise<boolean>;
  /** What was seen is not relied on until it is seen again. `was`: when that was
   *  (`verifiedAt`). What has been seen anew since then stands. */
  doubt(id: string, was: number | null): Promise<void>;
}

// ─────────────────────────── the coin ───────────────────────────

/** `not-ours`: its trades take more than a plain one, and a key held to a list
 *  cannot make them; its owner slides. `unread`: it could not be asked. */
export type CoinSaid = { ok: true; facts: CoinFacts } | { ok: false; why: "not-ours" | "unread"; said: string };

export interface CoinReader {
  /** By `${chain}:${address}`, for as many as were asked. Never throws. */
  read(coins: readonly { chain: PermitChain; address: string }[]): Promise<Map<string, CoinSaid>>;
}

// ─────────────────────────── its owner ───────────────────────────

export interface PermitOwner {
  /** The wallets that Privy keep for this account and that trade on this
   *  deployment's networks. An outside wallet is not one of them. Throws where
   *  that cannot be read. */
  wallets(userId: string): Promise<PermitWallet[]>;
  /** Its live orders, as the store has them. */
  orders(userId: string): Promise<OrderRecord[]>;
  /** store `handTo`. */
  handTo(userId: string, ids: readonly string[], from: ExecutorId, to: ExecutorId, now: number): Promise<number>;
}

// ─────────────────────────── all of it ───────────────────────────

export interface PermitDeps {
  /** The switch is on and the key is set up. */
  on(): boolean;
  /** Null: it is not. */
  door(): PrivyDoor | null;
  store: PermitStore;
  coins: CoinReader;
  owner: PermitOwner;
  /** Where Sigma's markets are on this chain, by this build (places.ts). */
  places(chain: PermitChain): import("./types").PermitPlaces | null;
  now(): number;
  newId(): string;
  sleep(ms: number): Promise<void>;
}
