// POST /api/affiliates/claim: pays out all the referral rewards somebody is owed, for
// the subscriptions of the people they brought and for their trades, in ONE transfer of
// USDC from the payouts wallet to their Sigma wallet.
//
// ⚠️ DELIBERATELY NOT ENTITLEMENT-GATED. Whatever decides who may EARN
// (src/lib/referralProgram.ts) never decides who may be PAID: a referrer who
// loses the right to new rewards keeps every dollar already earned. Do not add
// a gate here without an explicit founder go.
//
// The order is what makes a reward payable once (src/lib/referralClaim.ts):
//   1. a claim left under way earlier is ended first, by what the chain shows of it
//   2. what is owed is added up: $10 at least, and the payouts wallet has to have it
//   3. the transfer is signed, and the node tries it out; nothing is sent
//   4. its rewards are taken, pending → processing, with its signature on each; if one
//      of them is in another claim by now, none is taken and nothing is sent (409)
//   5. it is sent, and the chain is asked for it by its signature
//   6. there: paid. Not there, and too late to get there: pending again (502). Not known
//      yet when the time is up: it stays processing (202), and 1. ends it, for the next
//      claim or in the hourly job.
//
// 503 CLAIMS_NOT_CONFIGURED without REFERRAL_PAYOUTS_SECRET_KEY, 503 PAYOUTS_UNDERFUNDED
// when the wallet can't cover the claim. Three claims an hour. docs/referral-payouts.md.
import { NextResponse } from "next/server";
import { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { closeOpenClaims, owedRewards, RAW_PER_CENT, settleRewards, takeRewards } from "@/lib/referralClaim";
import { payoutWallet } from "@/lib/referralCore";
import { getReferralPayoutsKeypair } from "@/lib/referralPayouts";
import type { Claim } from "@/lib/referralTrades";
import { landSigned, signatureOf, type Landing } from "@/lib/solana/landSigned";
import { getConnection, USDC_MINT } from "@/lib/solanaConfig";

/** The wait for the chain, and time for the rest. */
export const maxDuration = 60;

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/** Minimum claim — keeps dust batches from wasting network fees. */
const MIN_CLAIM_CENTS = 10 * 100;
/** How long a claim waits to hear that it was paid. It takes a few seconds. */
const WAIT_MS = 40_000;

const no = (error: string, status: number, more: object = {}) => NextResponse.json({ error, ...more }, { status });

/** Where somebody's USDC is kept. Null for an address that no wallet can have. */
function usdcAccountOf(wallet: string | null): { owner: PublicKey; account: PublicKey } | null {
  if (!wallet) return null;
  try {
    const owner = new PublicKey(wallet);
    return { owner, account: getAssociatedTokenAddressSync(USDC_MINT, owner) };
  } catch {
    return null; // not on the curve: a program's address, which nobody signs for
  }
}

/** `work`, or null when it takes longer. */
async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export async function POST() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return no("UNAUTHORIZED", 401);
  }

  const gate = await rateLimit(`affiliate-claim:${me.id}`, { max: 3, windowMs: 60 * 60 * 1000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const destination = payoutWallet({
    id: me.id,
    embeddedWalletAddress: me.embeddedWalletAddress ?? null,
    walletAddress: me.walletAddress ?? null,
  });
  const to = usdcAccountOf(destination);
  if (!to) return no("NO_PAYOUT_WALLET", 400);

  const hot = getReferralPayoutsKeypair();
  if (!hot) return no("CLAIMS_NOT_CONFIGURED", 503);

  const connection = getConnection();
  const underWay = await closeOpenClaims(connection, me.id);

  const owed = await owedRewards(me.id);
  if (owed.microUsd < BigInt(MIN_CLAIM_CENTS) * RAW_PER_CENT) {
    return underWay > 0
      ? no("CLAIM_IN_PROGRESS", 409)
      : no("MINIMUM_NOT_MET", 400, { pendingCents: Number(owed.microUsd / RAW_PER_CENT), minimumCents: MIN_CLAIM_CENTS });
  }

  const float = getAssociatedTokenAddressSync(USDC_MINT, hot.publicKey);
  try {
    const { value } = await connection.getTokenAccountBalance(float, "confirmed");
    if (BigInt(value.amount) < owed.microUsd) {
      console.error(`[affiliates/claim] payouts wallet underfunded: need ${owed.microUsd}, have ${value.amount}`);
      return no("PAYOUTS_UNDERFUNDED", 503);
    }
  } catch (e) {
    // No account, or no answer: nobody knows that it can pay.
    console.error(`[affiliates/claim] payouts wallet not read: ${e instanceof Error ? e.message : e}`);
    return no("PAYOUTS_UNDERFUNDED", 503);
  }

  let raw: Uint8Array;
  let claim: Claim;
  try {
    const newest = await connection.getLatestBlockhash("confirmed");
    const transfer = new VersionedTransaction(
      new TransactionMessage({
        payerKey: hot.publicKey,
        recentBlockhash: newest.blockhash,
        instructions: [
          // No two claims are one transfer, even of the same sum in the same moment: each
          // would take it for its own, and it pays one of them.
          new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(`Sigma referral rewards ${crypto.randomUUID()}`) }),
          // Theirs may not have held USDC yet.
          createAssociatedTokenAccountIdempotentInstruction(hot.publicKey, to.account, to.owner, USDC_MINT),
          createTransferInstruction(float, to.account, hot.publicKey, owed.microUsd),
        ],
      }).compileToV0Message()
    );
    transfer.sign([hot]);
    raw = transfer.serialize();
    const tx = signatureOf(raw);
    if (!tx) throw new Error("it has no signature");
    const { value: tried } = await connection.simulateTransaction(transfer, { commitment: "confirmed", sigVerify: true });
    if (tried.err) throw new Error(`it would fail with ${JSON.stringify(tried.err)}`);
    claim = { tx, till: newest.lastValidBlockHeight };
    if (!(await takeRewards(me.id, owed, claim))) return no("CLAIM_IN_PROGRESS", 409);
  } catch (e) {
    // Nothing was sent. If the rewards were taken after all and only that answer was
    // lost, they name a transfer nobody will ever see, and come back.
    console.error(`[affiliates/claim] not sent: ${e instanceof Error ? e.message : e}`);
    return no("CLAIM_SEND_FAILED", 502);
  }

  const end: Landing | null = await within(
    WAIT_MS,
    // `relayed`: a no to the sending ends nothing. A provider can pass it on to one node
    // and answer with another's no.
    landSigned(connection, raw, { lastValidBlockHeight: claim.till, relayed: true, send: { preflightCommitment: "confirmed" } })
  );
  if (!end) {
    console.warn(`[affiliates/claim] ${claim.tx} not seen on chain yet: its rewards stay processing until it is known`);
    return NextResponse.json({ status: "processing", signature: claim.tx }, { status: 202 });
  }

  const paid = end.landed && !end.err;
  if (!paid) console.warn(`[affiliates/claim] ${claim.tx} paid nobody: ${end.landed ? JSON.stringify(end.err) : (end.error?.message ?? "never on chain")}`);
  try {
    await settleRewards(me.id, claim, paid);
  } catch (e) {
    // The chain has the answer, and it is asked again.
    console.error(`[affiliates/claim] ${claim.tx} (${paid ? "paid" : "not paid"}) not written down: ${e instanceof Error ? e.message : e}`);
  }
  if (!paid) return no("CLAIM_SEND_FAILED", 502);
  return NextResponse.json({
    ok: true,
    signature: claim.tx,
    claimedCents: Number(owed.microUsd / RAW_PER_CENT),
    payouts: owed.plans.length + owed.trades.length,
    destination,
  });
}
