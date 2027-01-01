// A Super Chat in a real room, paid: dollars from the reader's own wallet (USDC on Solana) in one
// transaction, to whom and in the parts the room's server says (api/streams/[id]/super-chats:
// three quarters to its host, a quarter to Sigma). The desktop's composer pays the same way
// (components/stream/SuperChatComposer).
//
// ⚠️ IT ENDS AS SENT OR NOT SENT. Once it is signed it is known by its own signature, so the
// chain is asked until it has it or never can (lib/solana/landSigned): "We don't want any little
// text informing buyers that [it] may have gone through" (founder, 2026-12-24). One that is on
// the chain is sent, and the room's server is told of it until it has seen it there itself.
//
// ⚠️ IT IS KEPT ON THE PHONE BEFORE IT IS SENT, where the composer keeps its own, so whichever of
// them the reader opens next finishes it, and nobody pays twice for a page that was closed.

import { PublicKey, Transaction, type Connection } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { askLater } from "@/lib/solana/askLater";
import { landSigned, signatureOf } from "@/lib/solana/landSigned";
import { SUPER_CHAT_MAX_USD } from "@/lib/super-chats-shared";
import type { Said } from "./ask";

export interface Payment {
  /** The Super Chat it pays, and the transaction's own signature. */
  id: string;
  signature: string;
  /** The last block it can still land in. */
  lastBlock: number;
}

const keyOf = (room: string) => `sigma:superchat-pending:${room}`;
export function keptPayment(room: string): Payment | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(keyOf(room)) ?? "null") as { scid?: unknown; txHash?: unknown; lastValidBlockHeight?: unknown } | null;
    if (typeof kept?.scid !== "string" || typeof kept.txHash !== "string") return null;
    return { id: kept.scid, signature: kept.txHash, lastBlock: typeof kept.lastValidBlockHeight === "number" ? kept.lastValidBlockHeight : 0 };
  } catch {
    // Storage is off, or holds something else: nothing is kept.
    return null;
  }
}
export function keepPayment(room: string, payment: Payment | null) {
  try {
    if (payment) window.localStorage.setItem(keyOf(room), JSON.stringify({ scid: payment.id, txHash: payment.signature, lastValidBlockHeight: payment.lastBlock, sentAt: Date.now() }));
    else window.localStorage.removeItem(keyOf(room));
  } catch {
    // Storage is off: the page it is paid on still follows it to its end.
  }
}

/** What it is paid with. */
export interface Till {
  room: string;
  /** The room's server. */
  post: (path: string, body: object) => Promise<Said<object>>;
  connection: Pick<Connection, "getLatestBlockhash" | "getMultipleAccountsInfo" | "getBalance" | "sendRawTransaction" | "getSignatureStatuses" | "getEpochInfo" | "getBlocks" | "getBlock" | "getBlockSignatures">;
  /** The wallet's own coin of dollars, which its balance on the screen is of. */
  mint: string;
  keep: (payment: Payment | null) => void;
  /** The check's clock. */
  sleep?: (ms: number) => Promise<void>;
}
export interface Wallet {
  address: string;
  sign: (tx: Transaction) => Promise<Pick<Transaction, "serialize">>;
}

export type Ending = { sent: true; payment: Payment } | { sent: false; words: string };

const NOTHING = "Nothing was sent. Try again";
/** Too little for the network. What is short is ours to know, not theirs to go and get. */
const NO_FEE = "This can't be sent right now. Nothing was charged";
const REFUSALS: Readonly<Record<string, string>> = {
  SUPER_CHATS_DISABLED: "Super Chats are off in this live room",
  STREAM_NOT_LIVE: "The live room has ended. Nothing was sent",
  STREAM_NOT_FOUND: "The live room has ended. Nothing was sent",
  UNAUTHORIZED: "Sign in again to send a Super Chat",
};
/** What a new token account keeps, and one signature costs, in the network's own coin. */
const RENT_LAMPORTS = 2_039_280;
const FEE_LAMPORTS = 5_000;

/** The server wants a word with every one. */
const automatic = (usd: number) => `$${usd} super chat`;
/** What was written with it, or nothing. */
export const wordsOf = (message: string) => (/^\$[\d.,]+ super chat$/.test(message) ? "" : message);

interface Bill {
  id: string;
  legs: readonly { wallet: PublicKey; atomic: number }[];
}
/** What the server asks for, where that is what was slid for and in the dollars that were shown. */
function billOf(answer: object, usd: number, mint: string): Bill | null {
  const { superChat, usdc } = answer as { superChat?: { id?: unknown }; usdc?: { mint?: unknown; split?: { creator?: { wallet?: unknown; atomic?: unknown }; platform?: { wallet?: unknown; atomic?: unknown } } } };
  if (typeof superChat?.id !== "string" || !usdc?.split || (usdc.mint ?? mint) !== mint) return null;
  try {
    const legs = [usdc.split.creator, usdc.split.platform].flatMap((leg) => {
      const atomic = Number(leg?.atomic);
      return atomic > 0 && Number.isInteger(atomic) ? [{ wallet: new PublicKey(leg?.wallet as string), atomic }] : [];
    });
    return legs.reduce((sum, leg) => sum + leg.atomic, 0) === usd * 1_000_000 ? { id: superChat.id, legs } : null;
  } catch {
    return null;
  }
}

export async function pay({ room, post, connection, mint, keep, sleep }: Till, wallet: Wallet, usd: number, words: string): Promise<Ending> {
  const not = (why: string): Ending => ({ sent: false, words: why });
  if (!Number.isInteger(usd) || usd < 1 || usd > SUPER_CHAT_MAX_USD) return not(NOTHING);

  const asked = await post(`/api/streams/${room}/super-chats`, { amountUsd: usd, message: words.trim() || automatic(usd), method: "USDC", recipient: "HOST", clientPlatform: "web" });
  if (!asked.ok) return not((asked.code && REFUSALS[asked.code]) || NOTHING);
  const bill = billOf(asked.answer, usd, mint);
  if (!bill) return not(NOTHING);

  let tx: Transaction;
  let lastBlock: number;
  try {
    const from = new PublicKey(wallet.address);
    const coin = new PublicKey(mint);
    const own = getAssociatedTokenAddressSync(coin, from, true);
    const legs = bill.legs.map((leg) => ({ ...leg, account: getAssociatedTokenAddressSync(coin, leg.wallet, true) }));
    const [latest, open, lamports] = await Promise.all([connection.getLatestBlockhash("confirmed"), connection.getMultipleAccountsInfo(legs.map((leg) => leg.account)), connection.getBalance(from)]);
    const missing = new Set(legs.filter((_, i) => !open[i]).map((leg) => leg.account.toBase58())).size;
    if (lamports < FEE_LAMPORTS + missing * RENT_LAMPORTS) return not(NO_FEE);
    lastBlock = latest.lastValidBlockHeight;
    tx = new Transaction({ feePayer: from, blockhash: latest.blockhash, lastValidBlockHeight: lastBlock });
    // Whoever has never held a dollar has no account for one: it is opened with the payment.
    for (const leg of legs) tx.add(createAssociatedTokenAccountIdempotentInstruction(from, leg.account, leg.wallet, coin), createTransferInstruction(own, leg.account, from, BigInt(leg.atomic)));
  } catch {
    return not("The network didn't answer. Nothing was sent");
  }
  let raw: Uint8Array;
  try {
    raw = (await wallet.sign(tx)).serialize();
  } catch {
    return not(NOTHING);
  }
  const signature = signatureOf(raw);
  if (!signature) return not(NOTHING);

  const payment: Payment = { id: bill.id, signature, lastBlock };
  keep(payment);
  const end = await landSigned(connection, raw, { lastValidBlockHeight: lastBlock, attempts: 2, send: { preflightCommitment: "confirmed", maxRetries: 0 }, sleep });
  if (end.landed && !end.err) return { sent: true, payment };
  keep(null);
  return not(!end.landed && /insufficient (lamports|funds for)|no record of a prior credit/i.test(end.error?.message ?? "") ? NO_FEE : NOTHING);
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** What became of one that was kept: asked until the chain says so. Null: nobody waits any
 *  more, or the chain hasn't said for a minute. It stays kept then. */
export async function becameOf({ connection, sleep = pause }: Pick<Till, "connection" | "sleep">, { signature, lastBlock }: Payment, waits: () => boolean): Promise<"sent" | "not" | null> {
  for (let silent = 0; silent < 30 && waits(); ) {
    try {
      const told = await askLater(connection, signature, lastBlock);
      if (told) return told.landed && !told.err ? "sent" : "not";
    } catch {
      // The chain could not be asked, or can't tell. That says nothing: ask again.
      silent++;
    }
    await sleep(2_000);
  }
  return null;
}

/** Between two goes at telling the server, whose own look at the chain is a little behind. The
 *  last is far enough for any lag; after it the next visit to the room tells it. */
const TELLS_MS = [0, 1_500, 3_000, 5_000, 8_000, 15_000, 30_000, 60_000, 120_000];
const LATER = new Set(["PAYMENT_NOT_VERIFIED", "VERIFICATION_UNAVAILABLE", "RATE_LIMITED", "UNAUTHORIZED"]);
/** Tells the room's server of a payment that is on the chain, whether or not the reader is still
 *  in the room. True once the room has it. */
export async function tell({ room, post, keep, sleep = pause }: Pick<Till, "room" | "post" | "keep" | "sleep">, { id, signature }: Payment): Promise<boolean> {
  for (const wait of TELLS_MS) {
    if (wait) await sleep(wait);
    const said = await post(`/api/streams/${room}/super-chats/${id}/confirm`, { txHash: signature });
    if (said.ok || (said.code !== null && !LATER.has(said.code))) {
      keep(null);
      return said.ok;
    }
  }
  return false;
}
