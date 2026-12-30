// A payment out of the reader's own wallet for something the server then puts on
// their account: a creator's subscription, the Matrix plan, an organization's month,
// boosts on the board.
//
// It was paid or it was not; the chain says which (landSigned), so no window says
// that one may still be on its way. And one that was paid is only ever written down
// again, never paid again: the server knows it by its signature.
//
// A window has one button, and it calls `press`. The payment is kept (keptPayment.ts)
// before it is sent, so whatever becomes of the window, the next press finishes it.

import type { Connection } from "@solana/web3.js";
import { formatUsd } from "@/lib/pricing";
import { askChain, landSigned, signatureOf } from "@/lib/solana/landSigned";
import { drop, keep, keyOf, look, note, type KeptPayment, type Standing } from "./keptPayment";

/** Nothing left the wallet, and nothing will: a fresh try is safe. */
export class NotPaid extends Error {}

/** It left the wallet and is not on the account, for the reason the message gives. */
export class NotOn extends Error {}

export const NOT_PAID = "That didn't go through. Nothing was charged. Try again.";

const TOO_LITTLE = "There isn't enough in your wallet for this. Nothing was charged.";

/** The token program's and the system program's "insufficient funds" (custom error 1). */
const SHORT = /insufficient (?:funds|lamports)|custom program error: 0x1\b|"Custom":1\b/i;

/** Paid, and not on the account yet. */
export const PAID_NOT_ON = 'You\'ve paid. It isn\'t on your account yet: press "Finish" in a moment. You won\'t be charged again.';

/** The same, where the chain has not been heard on it yet. */
export const NOT_ON_YET = 'Your payment isn\'t on your account yet: press "Finish" in a moment. You won\'t be charged again.';

/** What a wallet that can't be asked yet is waiting for. */
export const WALLET_LOADING = "Your Sigma wallet is still being set up. Try again in a moment.";

/** The server takes a payment only from a wallet the account is known by. */
export const NOT_ON_FILE = "This wallet isn't on your account yet. Nothing was charged. Sign in again, then try once more.";

/** Sends a signed payment and follows it to its end. Returns its signature once it
 *  is on chain; throws `NotPaid` where it is not and can no longer get there. */
export async function payFromWallet(
  connection: Pick<Connection, "sendRawTransaction" | "getSignatureStatuses" | "getEpochInfo">,
  signed: Uint8Array,
  lastValidBlockHeight: number,
  sleep?: (ms: number) => Promise<void>
): Promise<string> {
  const end = await landSigned(connection, signed, {
    lastValidBlockHeight,
    send: { preflightCommitment: "confirmed" },
    ...(sleep ? { sleep } : {}),
  });
  if (end.landed && !end.err) return end.signature;
  const why = end.landed ? JSON.stringify(end.err) : (end.error?.message ?? "");
  throw new NotPaid(SHORT.test(why) ? TOO_LITTLE : NOT_PAID);
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Has the server write a payment down. Its own node can be a moment behind the one
 *  that showed it, so a no is asked again for about fifteen seconds. */
export async function putOnAccount<R>(write: () => Promise<R>, sleep: (ms: number) => Promise<void> = wait): Promise<R> {
  for (const pause of [1_000, 2_000, 4_000, 8_000]) {
    try {
      return await write();
    } catch (e) {
      if (e instanceof NotOn) throw e;
      // Not yet, or not reached: asked again below, and the last answer counts.
      await sleep(pause);
    }
  }
  return write();
}

/** Nothing is charged at a price that was not on the screen. What the server asks is put
 *  there, and where that is more than was shown, nothing is signed. */
export function notAbove(askedUsd: number, shownUsd: number | null, show: (usd: number) => void): void {
  if (!Number.isFinite(askedUsd)) throw new NotPaid(NOT_PAID);
  show(askedUsd);
  // Less than the smallest coin apart is the same price, worked out twice.
  if (shownUsd === null || askedUsd - shownUsd > 0.000001) throw new NotPaid(`The price is now ${formatUsd(askedUsd)}. Nothing was charged.`);
}

/** A payment signed for the price on the screen, and not sent. */
export interface Signed<B> {
  raw: Uint8Array;
  lastBlock: number;
  slot: number;
  bought: B;
}

/** Where one is made: what is sold, the wallet that pays, and who writes it down. */
export interface Till<B, R> {
  what: string;
  wallet: string;
  chain: Pick<Connection, "sendRawTransaction" | "getSignatureStatuses" | "getEpochInfo" | "getFirstAvailableBlock">;
  /** Has the server put it on the account, told only what it was paid for. Throws while it has not. */
  record: (kept: KeptPayment<B>) => Promise<R>;
  /** The check's clock. */
  sleep?: (ms: number) => Promise<void>;
}

/** One at a time, and the button is let go only with an end to show. */
async function turn<B, R>(key: string, work: () => Promise<Standing<B, R>["paid"]>): Promise<void> {
  note(key, { busy: true, said: null });
  try {
    note(key, { paid: await work(), busy: false });
  } catch (e) {
    const known = e instanceof NotPaid || e instanceof NotOn;
    note(key, { said: known ? e.message : look(key).kept ? NOT_ON_YET : NOT_PAID, busy: false });
  }
}

/** The server has it, and it is forgotten here; or it has not, and it stays. */
async function putOn<B, R>(till: Till<B, R>, kept: KeptPayment<B>, otherwise: string): Promise<Standing<B, R>["paid"]> {
  let answer: R;
  try {
    answer = await putOnAccount(() => till.record(kept), till.sleep);
  } catch (e) {
    throw e instanceof NotOn ? e : new NotOn(otherwise);
  }
  drop(keyOf(till.what, till.wallet), kept.signature);
  return { bought: kept.bought, answer };
}

/** Signed any later than this it could no longer land, and a wallet that never answers would
 *  hold the button for ever. */
const SIGN_MS = 90_000;
const within = <T>(ms: number, work: Promise<T>) =>
  new Promise<T>((done, fail) => {
    const id = setTimeout(() => fail(new NotPaid(NOT_PAID)), ms);
    void work.then(done, fail).finally(() => clearTimeout(id));
  });

/** The button. It pays once; while a payment waits to be put on the account, finishing that
 *  is all it does. `prepare` signs one, or answers null where there is nothing to pay after all. */
export async function press<B, R>(till: Till<B, R>, prepare: () => Promise<Signed<B> | null>): Promise<void> {
  const key = keyOf(till.what, till.wallet);
  const { kept, busy, paid } = look<B, R>(key);
  if (busy || paid) return;
  if (kept) return finish(till);
  await turn(key, async () => {
    const signed = await within(SIGN_MS, prepare());
    if (!signed) return null;
    const { raw, lastBlock, slot, bought } = signed;
    const signature = signatureOf(raw);
    if (!signature) throw new NotPaid(NOT_PAID);
    const payment = { signature, wallet: till.wallet, lastBlock, slot, bought };
    // Another page left one meanwhile: that one is finished first, and this one never sent.
    if (!keep(key, payment)) throw new NotOn(NOT_ON_YET);
    try {
      await payFromWallet(till.chain, raw, lastBlock, till.sleep);
    } catch (e) {
      if (e instanceof NotPaid) drop(key, signature);
      throw e;
    }
    return putOn(till, payment, PAID_NOT_ON);
  });
}

/** Puts the payment that was left on the account, or finds that it was never made. */
export async function finish<B, R>(till: Till<B, R>): Promise<void> {
  const key = keyOf(till.what, till.wallet);
  const { kept, busy } = look<B, R>(key);
  if (!kept || busy) return;
  await turn(key, async () => {
    const paid = await wasPaid(till, kept);
    if (paid === false) {
      drop(key, kept.signature);
      throw new NotPaid(NOT_PAID);
    }
    return putOn(till, kept, paid ? PAID_NOT_ON : NOT_ON_YET);
  });
}

/** True: it is on chain. False: it is not, and never will be. Null: this node can't say. */
async function wasPaid({ chain, sleep = wait }: Pick<Till<never, never>, "chain" | "sleep">, kept: KeptPayment): Promise<boolean | null> {
  try {
    for (let tries = 0; tries < 90; tries++) {
      const told = await askChain(chain, kept.signature, kept.lastBlock);
      if (told?.landed) return !told.err;
      // A node keeps only so much of the past. Not finding a payment says something only
      // where that goes back to before the payment was made.
      if (told) return (await chain.getFirstAvailableBlock()) <= kept.slot ? false : null;
      // It can still land: its last block is a minute or so away.
      await sleep(1_000);
    }
  } catch {
    // It could not be asked. The server has a node of its own.
  }
  return null;
}
