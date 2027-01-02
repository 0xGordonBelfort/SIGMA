// Spot orders: what comes back signed, held against what was sent to be signed.
// Pure.
//
// A trade that Sigma makes is used only where it is exactly the one that was asked
// for, signed by its owner's own wallet: its name on the chain is written down
// before it is sent (hand/hand.ts), and nothing else may go out under it. The two
// traders ask here, and so does scripts/spot-orders-privy-check.ts: what Privy
// themselves hand back is held to the same.

import nacl from "tweetnacl";
import { parseTransaction, recoverTransactionAddress, serializeTransaction, type Address, type Hex } from "viem";
import type { RobinhoodTx } from "../permit/ports";

const SIGNATURE = nacl.sign.signatureLength;

/** A Solana transaction with one signature to come, and the place for it left blank. */
export const toBeSigned = (message: Uint8Array): Buffer => Buffer.concat([Buffer.from([1]), Buffer.alloc(SIGNATURE), message]);

/** The same one with its owner's signature in that place; or null. `back`: in base64. */
export function solanaAsAsked(blank: Buffer, back: string, owner: Uint8Array): Buffer | null {
  const signed = Buffer.from(back, "base64");
  const message = blank.subarray(1 + SIGNATURE);
  if (signed[0] !== 1 || !signed.subarray(1 + SIGNATURE).equals(message)) return null;
  return nacl.sign.detached.verify(message, signed.subarray(1, 1 + SIGNATURE), owner) ? signed : null;
}

/** One for Robinhood, signed by its owner and otherwise as it was asked for; or null. */
export async function robinhoodAsAsked(asked: RobinhoodTx, back: string, owner: string): Promise<Hex | null> {
  const raw = back as `0x02${string}`;
  try {
    const { r, s, yParity } = parseTransaction(raw);
    const same = serializeTransaction({ type: "eip1559", ...asked, to: asked.to as Address, data: asked.data as Hex }, { r: r!, s: s!, yParity: yParity! });
    const by = await recoverTransactionAddress({ serializedTransaction: raw });
    return same === raw.toLowerCase() && by.toLowerCase() === owner.toLowerCase() ? raw : null;
  } catch {
    // (Not even a transaction.)
    return null;
  }
}
