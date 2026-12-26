// One Big Red fire, as the network will take it (2026-12-25).
//
// A fire on a coin with Sigma's own transfer hook, which is every launch since
// 2026-10-11, names some forty accounts. As a legacy transaction that is 1,249
// to 1,326 bytes, past the 1,232 one packet holds, so it could not be sent at
// all. As a version 0 transaction it takes the addresses every launch shares
// from the table the one-transaction launch already uses (./sharedAlt.ts) and
// fits; verify-launch-tx-budget holds every shape of it.
//
// Three things fire: the creator's own slide or button (useSigma.executeBigRed),
// the hourly route (api/launchpad/cron/bigred) and the supervised keeper
// (scripts/bigred-keeper.ts). They all build it from here.

import {
  ComputeBudgetProgram,
  type Connection,
  type Keypair,
  PublicKey,
  Transaction,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { decodeConfigAccount } from "@/lib/solana/marketDecode";
import { deriveSigmaConfig } from "./programs";
import { loadSharedAlt } from "./sharedAlt";
import { PACKET_DATA_SIZE_BYTES, wireSize } from "./txSize";

/** Compute units for a fire: two DEX swaps, an add_liquidity and up to five
 *  token transfers in one instruction, the hook on each. tests/gold.ts measured
 *  539,658 and 614,658 on two runs of the same build: the figure moves with each
 *  market's keys, so the 600,000 it used to ask for was not enough for all of
 *  them. A transaction may ask for 1,400,000. */
export const BIG_RED_FIRE_COMPUTE_UNITS = 1_000_000;

/** The fire's instructions, limit first. */
export function bigRedFireInstructions(fire: TransactionInstruction): TransactionInstruction[] {
  return [ComputeBudgetProgram.setComputeUnitLimit({ units: BIG_RED_FIRE_COMPUTE_UNITS }), fire];
}

/** Sign and send one fire from a server's own keeper key, and wait for it. A
 *  fire that would not fit is refused here, before anything is signed. */
export async function sendBigRedFire(connection: Connection, keeper: Keypair, fire: TransactionInstruction): Promise<string> {
  const instructions = bigRedFireInstructions(fire);
  const config = await connection.getAccountInfo(deriveSigmaConfig()[0], "confirmed");
  const treasury = config ? decodeConfigAccount(config.data)?.platformTreasury : undefined;
  const alt = treasury
    ? await loadSharedAlt(connection, new PublicKey(treasury))
    : { table: null, reason: "the launchpad config could not be read" };

  const size = wireSize(keeper.publicKey, instructions, alt.table ? [alt.table] : null);
  if (size > PACKET_DATA_SIZE_BYTES) {
    throw new Error(`the fire is ${size} bytes, past ${PACKET_DATA_SIZE_BYTES}${alt.table ? "" : `, without the shared lookup table: ${alt.reason}`}`);
  }
  if (!alt.table) {
    return sendAndConfirmTransaction(connection, new Transaction().add(...instructions), [keeper], { commitment: "confirmed" });
  }

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(
    new TransactionMessage({ payerKey: keeper.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message([alt.table])
  );
  tx.sign([keeper]);
  const signature = await connection.sendTransaction(tx, { preflightCommitment: "confirmed" });
  const { value } = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  if (value.err) throw new Error(`${signature} failed on chain: ${JSON.stringify(value.err)}`);
  return signature;
}
