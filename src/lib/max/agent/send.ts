// Dollars out of a model's wallet, back to the person it belongs to.
//
// There is no address in here that anybody could choose: it goes to the one wallet the
// account's own balance is kept in, and it is credited there when it has landed
// (carry.ts).

import "server-only";
import { ComputeBudgetProgram, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { assetFor, microUsdToRaw } from "@/lib/ledger/assets";
import { prisma } from "@/lib/prisma";
import { caip2For } from "@/lib/wallets/chains";

const UNITS = 60_000;
/** Micro-lamports a unit, to be taken soon. */
const UNIT_PRICE = 50_000;
/** What sending one costs the network, exactly: one signature, and the units asked for. */
export const SEND_FEE = 5_000n + BigInt(Math.ceil((UNITS * UNIT_PRICE) / 1e6));
/** The network makes a wallet keep this much, or nothing at all. */
const KEEP = 890_880n;
/** What a wallet without dollars can still send home of the network's own coin: all but what sending
 *  it costs, and no less than an empty wallet takes in. */
export const lastOfIt = (lamports: bigint): bigint => (lamports >= SEND_FEE + KEEP ? lamports - SEND_FEE : 0n);

/** And an account for dollars this much at most. */
const ACCOUNT = 2_039_280n;

/** What it takes to send from a wallet (fuel.ts). `empties`: it is left with nothing at all.
 *  `opens`: theirs has no account for dollars. */
export const toSend = ({ empties, opens }: { empties: boolean; opens: boolean }) => ({ low: SEND_FEE + (opens ? ACCOUNT : 0n) + (empties && !opens ? 0n : KEEP), full: 3_000_000n });

/** The wallet Sigma made for them, which their balance is kept in. Null while there is none. One they
 *  brought along is never that, also where it is the one they trade with. */
export async function homeOf(userId: string): Promise<string | null> {
  const made = await prisma.wallet.findMany({ where: { userId, caip2: caip2For("solana"), provider: "PRIVY_EMBEDDED" }, orderBy: { createdAt: "asc" } });
  return (made.find((w) => w.isPrimary) ?? made[0])?.address ?? null;
}

const dollarsOf = (owner: PublicKey) => getAssociatedTokenAddressSync(new PublicKey(assetFor("solana").address), owner, true);
/** Dollars can be sent there as it is. */
export const takesDollars = async (connection: Connection, owner: string): Promise<boolean> =>
  (await connection.getAccountInfo(dollarsOf(new PublicKey(owner)), "confirmed")) !== null;

/**
 * `micro` dollars from one wallet to the other. `empties`: and whatever it has of the
 * network's own coin with them, because nothing is to stay behind. That can be all there is.
 *
 * Tried out on the chain as it is now before anybody signs it. Throws when that fails.
 */
export async function sendBack(
  connection: Connection,
  args: { from: string; to: string; micro: bigint; lamports: bigint; empties: boolean }
): Promise<{ transaction: VersionedTransaction; till: number }> {
  const dollar = assetFor("solana");
  const mint = new PublicKey(dollar.address);
  const [from, to] = [new PublicKey(args.from), new PublicKey(args.to)];
  if (from.equals(to)) throw new Error("a model's wallet can't be the person's own");
  const [source, target] = [dollarsOf(from), dollarsOf(to)];

  const [there, { blockhash, lastValidBlockHeight }] = await Promise.all([connection.getAccountInfo(target, "confirmed"), connection.getLatestBlockhash("confirmed")]);
  const instructions: TransactionInstruction[] = [ComputeBudgetProgram.setComputeUnitLimit({ units: UNITS }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: UNIT_PRICE })];
  const opens = args.micro > 0n && !there;
  if (opens) instructions.push(createAssociatedTokenAccountIdempotentInstruction(from, target, to, mint));
  if (args.micro > 0n) instructions.push(createTransferCheckedInstruction(source, mint, target, from, microUsdToRaw(args.micro, dollar.decimals), dollar.decimals));
  // With an account still to be opened, what is left over is no longer known to the last
  // lamport, and a wallet keeps enough or nothing.
  if (args.empties && !opens && args.lamports > SEND_FEE) {
    instructions.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: args.lamports - SEND_FEE }));
  }
  const transaction = new VersionedTransaction(new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions }).compileToV0Message());

  const { value } = await connection.simulateTransaction(transaction, { commitment: "confirmed", sigVerify: false });
  if (value.err) throw new Error(`sending back would fail: ${JSON.stringify(value.err)}`);
  return { transaction, till: lastValidBlockHeight };
}
