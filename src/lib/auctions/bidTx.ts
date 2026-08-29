// Auctions — SOL bid signing (phase 1). A bid doesn't move funds yet (the
// auction escrow program is phase 2; winners settle via the marketplace
// one-tx pattern). But every SOL bid IS wallet-signed: the bidder signs a
// real on-chain SPL-Memo transaction carrying the bid intent —
//   sigma-bid:{auctionId}:{amountRaw}:{userId}
// — which the server verifies (program, content, signer, freshness) before
// accepting the bid. Proof-of-wallet + a real fee = spam-priced bidding,
// with the same build→sign→send bridge flow as every Sigma money surface.

import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

// The memo binds the bid to the auction, the exact amount, AND the Sigma
// user id — so a bid can only ever be attributed to the account that signed
// it, even if two accounts share (or one has spoofed) a wallet address.
export const bidMemoText = (auctionId: string, amountRaw: bigint, userId: string) =>
  `sigma-bid:${auctionId}:${amountRaw.toString()}:${userId}`;

export function ixBidMemo(a: {
  bidder: PublicKey;
  auctionId: string;
  amountRaw: bigint;
  userId: string;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    // The bidder as a required signer binds the memo to their wallet.
    keys: [{ pubkey: a.bidder, isSigner: true, isWritable: false }],
    data: Buffer.from(bidMemoText(a.auctionId, a.amountRaw, a.userId), "utf8"),
  });
}

type WindowSigner = {
  address: string;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
};

function readWindowSigner(): WindowSigner | null {
  return (
    (globalThis as { __sigmaWalletSigner__?: WindowSigner | null }).__sigmaWalletSigner__ ?? null
  );
}

/** Build → sign (Privy bridge) → send → confirm. Client-only. */
export async function sendBidMemoTx(auctionId: string, amountRaw: bigint, userId: string): Promise<string> {
  const wsigner = readWindowSigner();
  if (!wsigner) throw new Error("Connect your wallet to sign the bid.");
  const bidder = new PublicKey(wsigner.address);
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const bh = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: bidder, recentBlockhash: bh.blockhash });
  tx.add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: getComputeUnitPriceMicroLamports() }),
    ixBidMemo({ bidder, auctionId, amountRaw, userId })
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
