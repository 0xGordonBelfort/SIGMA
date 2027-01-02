// Sending a signed Solana transaction, and finding out what became of it.
//
// Pure: no React, no wallet, no env. Both senders use it (useSigma's
// sendInstructions, useSigmaDex's sendDexTx), and the server asks the same
// question of a stock order (/api/intents/[id]), so a trade ends the same way
// everywhere: it is on chain, or it is not and can no longer get there.
//
// THERE IS NO THIRD ANSWER. A send can lose its reply (a dropped connection, a
// 502, a node that never answers) with the transaction already on its way. That
// is not an ending, because the chain can be asked: the transaction's id is
// known from its own signed bytes before anything is sent, and its blockhash
// gives it a last block it can land in. So this keeps asking, and keeps sending
// the same bytes (the same transaction however often they arrive), until the
// chain shows it or has gone past that block. Founder, 2026-12-24: "We don't
// want any little text informing buyers that they may have gone through."

import type { Connection, SendOptions, SignatureStatus, TransactionError } from "@solana/web3.js";
import bs58 from "bs58";

export type Landing =
  /** On chain and confirmed. `err` is what it failed with there, if it did. */
  | { landed: true; signature: string; err: TransactionError | null }
  /** Not on chain, and it can no longer get there. `error` is what the send
   *  said, when it said anything. */
  | { landed: false; error: Error | null };

export interface LandOptions {
  /** The last block it can be in: the blockhash's own lastValidBlockHeight. */
  lastValidBlockHeight: number;
  /** Sends made up front, back to back. */
  attempts?: number;
  send?: SendOptions;
  /** A block-builder relay was handed the same bytes, so it can land them
   *  whatever the node answers. */
  relayed?: boolean;
  /** The check's clock. */
  sleep?: (ms: number) => Promise<void>;
}

/** A signed transaction's id: the fee payer's signature, first on the wire
 *  after a one-byte count, in both the legacy and the version-0 format. */
export function signatureOf(raw: Uint8Array): string | undefined {
  const count = raw[0] ?? 0;
  if (count < 1 || count > 127 || raw.length < 65) return undefined;
  const first = raw.slice(1, 65);
  return first.some((b) => b !== 0) ? bs58.encode(first) : undefined;
}

/** The answer to a copy of a transaction that is already on chain. */
export function onChainAlready(said: string): boolean {
  return /already been processed|AlreadyProcessed/.test(said);
}

/** The node's refusals, each raised before it forwards anything. An answer that
 *  is not on this list ("Internal error") is not read as one. */
const NODE_REFUSED =
  /simulation failed|verification failure|length mismatch|unhealthy|node is behind|is not supported by|minimum context slot|invalid (?:transaction|params|base\d+)|failed to deserialize|too large|too many requests|rate limit|max usage reached/i;

/** Did the node read the transaction and turn it away, unsent? */
export function refusedByNode(said: string): boolean {
  return !onChainAlready(said) && NODE_REFUSED.test(said);
}

/** web3.js puts the HTTP status first in the message of a non-2xx answer. These
 *  mean the request was turned away unread; 408 and 5xx do not. */
const HTTP_REFUSED = /^(?:400|401|402|403|404|405|413|422|429) /;

/** An answer from the node itself is a web3.js SendTransactionError; a lost
 *  one, a gateway's page and a garbled body all come as other errors. */
function refused(e: unknown): boolean {
  const said = (e as { transactionError?: { message?: unknown } } | null)?.transactionError?.message;
  return typeof said === "string" ? refusedByNode(said) : HTTP_REFUSED.test((e as Error | null)?.message ?? "");
}

/** So many slots later a block is there for good, or gone for good. */
const SETTLED = 32;

/**
 * One look at what became of a transaction. Null: it can still go either way,
 * so ask again. Throws when the chain could not be asked, which says nothing.
 *
 * For one that was sent just now. After a few minutes: askLater.
 */
export async function askChain(
  connection: Pick<Connection, "getSignatureStatuses" | "getEpochInfo">,
  signature: string,
  lastValidBlockHeight: number
): Promise<{ landed: true; err: TransactionError | null } | { landed: false } | null> {
  const look = async (searchTransactionHistory: boolean) => {
    const { context, value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory });
    return { slot: context.slot, seen: value[0] };
  };
  // In a block that is still being voted on is not an answer yet.
  const told = (seen: SignatureStatus) =>
    seen.confirmationStatus === "confirmed" || seen.confirmationStatus === "finalized" || seen.confirmations === null
      ? { landed: true as const, err: seen.err }
      : null;

  const first = await look(false);
  if (first.seen) return told(first.seen);
  // Not there. It can only land up to its blockhash's last block, so once the
  // chain is past that, and a node that has itself seen it go past finds no
  // trace of it in the whole history, it never will.
  const now = await connection.getEpochInfo("confirmed");
  if (now.blockHeight === undefined || now.blockHeight <= lastValidBlockHeight) return null;
  const last = await look(true);
  if (last.seen) return told(last.seen);
  // The last block it can be in is one more than that: the block being made does not
  // count itself. A slot holds one block at most, so that one is at least as many slots
  // back as it is blocks back. The height may be another node's word, ahead of this one or
  // on a branch the chain then left, so this one must have seen that block settled.
  const lastSlot = now.absoluteSlot - (now.blockHeight - lastValidBlockHeight - 1);
  return last.slot >= lastSlot + SETTLED ? { landed: false } : null;
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function landSigned(
  connection: Pick<Connection, "sendRawTransaction" | "getSignatureStatuses" | "getEpochInfo">,
  raw: Uint8Array,
  opts: LandOptions
): Promise<Landing> {
  const signature = signatureOf(raw);
  let error: Error | null = null;
  let out = opts.relayed ?? false;
  for (let attempt = 0; attempt < (opts.attempts ?? 1); attempt++) {
    try {
      await connection.sendRawTransaction(raw, opts.send);
      out = true;
      error = null;
      break;
    } catch (e) {
      error = e instanceof Error ? e : new Error(String(e));
      if (!refused(e)) out = true;
    }
  }
  // Every node turned it away and nobody else has it: the usual refusal
  // (a slippage limit, a balance), and it is known at once.
  if (!out || !signature) return { landed: false, error };

  const sleep = opts.sleep ?? pause;
  for (let turn = 0; ; turn++) {
    await sleep(turn < 6 ? 400 : turn < 60 ? 1_000 : 2_000);
    try {
      const told = await askChain(connection, signature, opts.lastValidBlockHeight);
      if (told) return told.landed ? { landed: true, signature, err: told.err } : { landed: false, error };
      if (turn % 4 === 3) {
        void connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
      }
    } catch {
      // The chain could not be asked. That says nothing: ask again.
    }
  }
}
