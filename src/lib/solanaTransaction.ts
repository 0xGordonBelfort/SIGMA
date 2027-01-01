// One landed Solana transaction, whatever version it was written in.
//
// ── THE LIBRARY STOPS AT VERSION 0, THE NETWORK DOES NOT ──
// web3.js 1.x reads the legacy form and version 0. On 30 December 2026 two in
// three transactions of one main network block were version 1, and asked for one
// of those, a node answers with an error (-32015) instead. What Sigma builds is
// version 0 at most. But whoever walks the history of a program or of an
// account, or checks a payment, meets what other apps have written too.
//
// So the library is asked first, as ever. Where the node says that it is another
// version, it is asked once more, in plain JSON and for any version that there
// may ever be, and the answer is put into the library's own shapes. Whoever
// reads the transaction need not know which of the two it came from.
//
// Both read at "confirmed". Null: the node does not have it (yet). A node that
// cannot be read throws, as the library does: that is not the same as null.
//
// Nothing but web3.js in here: the browser reads through it as well.
import {
  Message,
  PublicKey,
  type Connection,
  type LoadedAddresses,
  type MessageArgs,
  type ParsedInstruction,
  type ParsedTransactionWithMeta,
  type PartiallyDecodedInstruction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";

const ANY_VERSION = 255;
const READ_TIMEOUT_MS = 15_000;
/** How long a node that has too much to do is left alone for, each time. */
const BUSY_MS = [500, 1_000, 2_000, 4_000];

/** What the library gives, as the node writes it: every key still a string. */
type Written<T> = T extends PublicKey ? string : T extends (infer U)[] ? Written<U>[] : T extends object ? { [K in keyof T]: Written<T[K]> } : T;
type Plain = Omit<Written<VersionedTransactionResponse>, "transaction"> & { transaction: { signatures: string[]; message: MessageArgs } };
type PlainParsed = Written<ParsedTransactionWithMeta>;

const isOtherVersion = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === -32015;
const key = (written: string) => new PublicKey(written);
const loaded = (written?: Written<LoadedAddresses>) => written && { writable: written.writable.map(key), readonly: written.readonly.map(key) };

async function askPlainly<T>(connection: Connection, signature: string, encoding: "json" | "jsonParsed"): Promise<T | null> {
  for (let tries = 0; ; tries++) {
    const res = await fetch(connection.rpcEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [signature, { commitment: "confirmed", encoding, maxSupportedTransactionVersion: ANY_VERSION }],
      }),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (res.status === 429 && tries < BUSY_MS.length) {
      await new Promise((r) => setTimeout(r, BUSY_MS[tries]));
      continue;
    }
    if (!res.ok) throw new Error(`cannot read transaction ${signature}: ${res.status}`);
    const { result, error } = (await res.json()) as { result?: T | null; error?: { message?: string } };
    if (error) throw new Error(`cannot read transaction ${signature}: ${error.message}`);
    return result ?? null;
  }
}

/** `connection.getTransaction`, for every version. */
export async function readTransaction(connection: Connection, signature: string): Promise<VersionedTransactionResponse | null> {
  try {
    return await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  } catch (e) {
    if (!isOtherVersion(e)) throw e;
  }
  const tx = await askPlainly<Plain>(connection, signature, "json");
  if (!tx) return null;
  return {
    slot: tx.slot,
    blockTime: tx.blockTime,
    // Version 1 names every account in the message itself, as the legacy form
    // does, and its instructions are written the same way.
    transaction: { signatures: tx.transaction.signatures, message: new Message(tx.transaction.message) },
    meta: tx.meta && { ...tx.meta, loadedAddresses: loaded(tx.meta.loadedAddresses) },
  };
}

function instruction(ix: Written<ParsedInstruction | PartiallyDecodedInstruction>): ParsedInstruction | PartiallyDecodedInstruction {
  return "accounts" in ix ? { ...ix, programId: key(ix.programId), accounts: ix.accounts.map(key) } : { ...ix, programId: key(ix.programId) };
}

/** `connection.getParsedTransaction`, for every version. */
export async function readParsedTransaction(connection: Connection, signature: string): Promise<ParsedTransactionWithMeta | null> {
  try {
    return await connection.getParsedTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  } catch (e) {
    if (!isOtherVersion(e)) throw e;
  }
  const tx = await askPlainly<PlainParsed>(connection, signature, "jsonParsed");
  if (!tx) return null;
  const { message, signatures } = tx.transaction;
  return {
    slot: tx.slot,
    blockTime: tx.blockTime,
    transaction: {
      signatures,
      message: {
        recentBlockhash: message.recentBlockhash,
        accountKeys: message.accountKeys.map((k) => ({ ...k, pubkey: key(k.pubkey) })),
        instructions: message.instructions.map(instruction),
      },
    },
    meta: tx.meta && {
      ...tx.meta,
      innerInstructions: tx.meta.innerInstructions?.map((group) => ({ index: group.index, instructions: group.instructions.map(instruction) })),
      loadedAddresses: loaded(tx.meta.loadedAddresses),
    },
  };
}
