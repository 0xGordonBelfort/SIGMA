// sigma-gold — client send for the three wallet-signed instructions (enroll,
// claim, set_gold_hour).
//
// CLIENT-ONLY. The same build → sign (Privy bridge) → send → confirm shape as
// src/lib/marketing/client/send.ts, whose bridge reader and error classes are
// reused rather than redeclared — only the configuration gate differs (the
// Gold program, not the marketing one), which is why this is not a call into
// sendMarketingTx.

import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";
import {
  MarketingNoWalletError,
  MarketingTxError,
  MarketingTxUnconfirmedError,
  readMarketingSigner,
} from "@/lib/marketing/client/send";
import { GoldProgramNotConfiguredError, isGoldProgramConfigured } from "@/lib/gold/pda";

/** The connected wallet's address, or null — the one the rewards block
 *  computes "your claimable" for, and the only one `claim` can pay. */
export function readGoldSignerAddress(): string | null {
  return readMarketingSigner()?.address ?? null;
}

/** One "confirmed" connection per call, like the marketing client. */
export function goldConnection(): Connection {
  return new Connection(SOLANA_RPC_URL, "confirmed");
}

/** Build → sign → send → confirm; returns the confirmed signature. The fee
 *  payer is the wallet the instructions were built for, checked against the
 *  bridge at signing time so a wallet switch between build and sign is a
 *  named refusal rather than a guaranteed rejection after the prompt. */
export async function sendGoldTx(instructions: TransactionInstruction[], payerAddress: string): Promise<string> {
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
  const connection = goldConnection();
  const bh = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: new PublicKey(payerAddress), recentBlockhash: bh.blockhash });
  tx.add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: getComputeUnitPriceMicroLamports() }),
    ...instructions
  );
  const wsigner = readMarketingSigner();
  if (!wsigner) throw new MarketingNoWalletError();
  if (wsigner.address !== payerAddress) {
    throw new MarketingTxError({ message: "The connected wallet changed. Reload and try again.", code: "WALLET_CHANGED" });
  }
  const signed = await wsigner.signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  try {
    await connection.confirmTransaction(
      { signature, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
      "confirmed"
    );
  } catch (e) {
    throw new MarketingTxUnconfirmedError(signature, e);
  }
  return signature;
}

/** Lamports → "0.0123 SOL" with up to `maxFraction` digits, bigint-exact
 *  before the final string. A non-zero amount below that precision prints
 *  as "<0.0001 SOL", never as "0 SOL". */
export function formatSol(lamports: bigint, maxFraction = 4): string {
  const base = 1_000_000_000n;
  const digits = Math.max(0, Math.min(9, Math.floor(maxFraction)));
  const step = 10n ** BigInt(9 - digits);
  if (lamports > 0n && lamports < step) {
    return `<${digits > 0 ? `0.${"0".repeat(digits - 1)}1` : "1"} SOL`;
  }
  const whole = lamports / base;
  const frac = lamports % base;
  const fracStr = frac.toString().padStart(9, "0").slice(0, maxFraction).replace(/0+$/, "");
  return `${whole.toLocaleString("en-US")}${fracStr ? `.${fracStr}` : ""} SOL`;
}
