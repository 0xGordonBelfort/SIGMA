// Exact wire size of a transaction BEFORE it is signed (t35u). Legacy:
// shortvec(sigs) + 64·sigs + message. Version 0: the same over the v0
// message (which starts with the 0x80 version byte and ends with the lookup
// section). Matches web3.js serialize() byte for byte (checked in
// sigma-review/hookkept/measure.ts), but never throws on an oversize message,
// so callers can report the number instead of web3's RangeError.
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  type PublicKey,
  Transaction,
  TransactionMessage,
  type TransactionInstruction,
} from "@solana/web3.js";

/** Solana's packet limit for a whole serialized transaction. */
export const PACKET_DATA_SIZE_BYTES = 1232;

const shortvecLen = (n: number) => (n < 0x80 ? 1 : n < 0x4000 ? 2 : 3);
const BLOCKHASH = "11111111111111111111111111111111";

export function wireSize(
  payer: PublicKey,
  instructions: TransactionInstruction[],
  lookupTables: AddressLookupTableAccount[] | null
): number {
  if (!lookupTables) {
    const tx = new Transaction({ feePayer: payer, recentBlockhash: BLOCKHASH });
    tx.add(...instructions);
    const m = tx.compileMessage();
    const n = m.header.numRequiredSignatures;
    // Legacy Message.serialize does not enforce the packet limit (only
    // Transaction.serialize does), so the message length is exact here.
    return shortvecLen(n) + 64 * n + m.serialize().length;
  }
  const m = new TransactionMessage({ payerKey: payer, recentBlockhash: BLOCKHASH, instructions }).compileToV0Message(lookupTables);
  const n = m.header.numRequiredSignatures;
  const k = m.staticAccountKeys.length;
  const ix = m.compiledInstructions.reduce(
    (s, i) => s + 1 + shortvecLen(i.accountKeyIndexes.length) + i.accountKeyIndexes.length + shortvecLen(i.data.length) + i.data.length,
    0
  );
  let lookups = shortvecLen(m.addressTableLookups.length);
  for (const l of m.addressTableLookups) {
    lookups += 32 + shortvecLen(l.writableIndexes.length) + l.writableIndexes.length + shortvecLen(l.readonlyIndexes.length) + l.readonlyIndexes.length;
  }
  return shortvecLen(n) + 64 * n + 1 + 3 + shortvecLen(k) + 32 * k + 32 + shortvecLen(m.compiledInstructions.length) + ix + lookups;
}

/** The compute-unit LIMIT `instructions` request through ComputeBudget
 *  `SetComputeUnitLimit` (tag 2, u32 LE), or undefined when none is set. The
 *  priority fee is price × this limit, so the price is derived from it. */
export function requestedComputeUnitLimit(instructions: TransactionInstruction[]): number | undefined {
  for (const ix of instructions) {
    if (ix.programId.equals(ComputeBudgetProgram.programId) && ix.data.length >= 5 && ix.data[0] === 2) {
      return ix.data.readUInt32LE(1);
    }
  }
  return undefined;
}
