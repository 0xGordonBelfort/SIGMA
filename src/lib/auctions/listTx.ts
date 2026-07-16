// Auctions — NFT listing signature (phase 1). Creating an NFT auction doesn't
// move funds (the auction escrow program is phase 2). But listing IS
// wallet-signed: the seller signs an on-chain SPL-Memo attestation
//   sigma-list:{auctionId}:{userId}
// bound to both the auction and the Sigma user, so a live auction always
// traces to a wallet the seller provably controls (the wallet that must
// deliver the NFT on settle). Same build→sign→send bridge as bids. Loot
// boxes are platform-published and skip this entirely.

import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";
import { MEMO_PROGRAM_ID } from "./bidTx";

export const listMemoText = (auctionId: string, userId: string) =>
  `sigma-list:${auctionId}:${userId}`;

export function ixListMemo(a: { seller: PublicKey; auctionId: string; userId: string }): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: a.seller, isSigner: true, isWritable: false }],
    data: Buffer.from(listMemoText(a.auctionId, a.userId), "utf8"),
  });
}

type WindowSigner = {
  address: string;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
};
function readWindowSigner(): WindowSigner | null {
  return (globalThis as { __sigmaWalletSigner__?: WindowSigner | null }).__sigmaWalletSigner__ ?? null;
}

/** Build → sign (Privy bridge) → send → confirm. Client-only. */
export async function sendListMemoTx(auctionId: string, userId: string): Promise<string> {
  const wsigner = readWindowSigner();
  if (!wsigner) throw new Error("Connect your wallet to list the auction.");
  const seller = new PublicKey(wsigner.address);
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const bh = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: seller, recentBlockhash: bh.blockhash });
  tx.add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: getComputeUnitPriceMicroLamports() }),
    ixListMemo({ seller, auctionId, userId })
  );
  const signed = await wsigner.signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await connection.confirmTransaction(
    { signature, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
    "confirmed"
  );
  return signature;
}
