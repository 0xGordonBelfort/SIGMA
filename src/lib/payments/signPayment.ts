// A payment out of the reader's own wallet, signed and not sent (walletPayment.ts sends it).
// Whatever can be known to be wrong with it is found here, before anything is signed.

import { PublicKey, Transaction, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { formatUsd } from "@/lib/pricing";
import { NOT_ON_FILE, NotPaid, WALLET_LOADING, notAbove, type Signed } from "./walletPayment";

/** The least a transfer costs its sender, and what a token account that has to be opened adds. */
const FEE_SOL = 0.00001;
const RENT_SOL = 0.00204;

export interface Order<B> {
  connection: Pick<Connection, "getAccountInfo" | "getLatestBlockhashAndContext">;
  /** The wallet on the screen. It pays, and nothing else does. */
  wallet: { address: string | null; usdcBalance: number | null; solBalance: number | null };
  signer: { signTransaction: (tx: Transaction) => Promise<Transaction> } | null;
  /** The wallets the server knows the account by. One that doesn't say is an older one. */
  payFrom?: string[];
  /** The price on the screen, null while there is none, and how to put another there. */
  shown: number | null;
  show: (usd: number) => void;
  bought: B;
}

export async function signPayment<B>(
  { connection, wallet, signer, payFrom, shown, show, bought }: Order<B>,
  usd: number,
  build: (from: PublicKey) => TransactionInstruction[] | Promise<TransactionInstruction[]>
): Promise<Signed<B>> {
  if (!wallet.address || !signer) throw new NotPaid(WALLET_LOADING);
  if (payFrom && !payFrom.includes(wallet.address)) throw new NotPaid(NOT_ON_FILE);
  notAbove(usd, shown, show);
  const from = new PublicKey(wallet.address);
  const tx = new Transaction().add(...(await build(from)));
  const { context, value } = await connection.getLatestBlockhashAndContext("confirmed");
  tx.feePayer = from;
  tx.recentBlockhash = value.blockhash;
  const signed = await signer.signTransaction(tx);
  return { raw: signed.serialize(), lastBlock: value.lastValidBlockHeight, slot: context.slot, bought };
}

/** USDC, to everybody it is split between, in one transaction. */
export function signUsdc<B>(order: Order<B>, mint: string, legs: { destination: string; amountAtomic: number }[]): Promise<Signed<B>> {
  const usd = legs.reduce((sum, leg) => sum + Math.round(leg.amountAtomic), 0) / 1_000_000;
  return signPayment(order, usd, async (from) => {
    const { connection, wallet } = order;
    // A balance that could not be read is not an empty one: the chain refuses what it can't cover.
    if (wallet.usdcBalance !== null && wallet.usdcBalance < usd) {
      throw new NotPaid(`Not enough USDC — ${formatUsd(usd)} needed in your Sigma Wallet.`);
    }
    const usdc = new PublicKey(mint);
    const out: TransactionInstruction[] = [];
    let toOpen = 0;
    for (const leg of legs) {
      const to = new PublicKey(leg.destination);
      // Off the curve too: the treasury may be a program's account.
      const account = getAssociatedTokenAddressSync(usdc, to, true);
      // Open once it holds something to read: anybody can send SOL to an empty address.
      const open = await connection.getAccountInfo(account, "confirmed").then(
        (a) => !!a && a.data.length > 0,
        () => null
      );
      // Where it is open after all, this does nothing.
      if (!open) out.push(createAssociatedTokenAccountIdempotentInstruction(from, account, to, usdc));
      if (open === false) toOpen++;
      out.push(createTransferInstruction(getAssociatedTokenAddressSync(usdc, from), account, from, BigInt(Math.round(leg.amountAtomic))));
    }
    if (wallet.solBalance !== null && wallet.solBalance < FEE_SOL + toOpen * RENT_SOL) {
      throw new NotPaid("This payment can't go through from this wallet right now. Nothing was charged — try again shortly, or contact support.");
    }
    return out;
  });
}
