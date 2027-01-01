// POST /api/affiliates/claim — claim v1: batch every `pending`
// AffiliatePayout owed to the viewer into ONE on-chain USDC transfer
// from the referral-payouts hot wallet, then mark the rows paid.
//
// Their shares of the trades their people made (src/lib/referralTrades.ts) are in
// the same batch and the same transfer, and go through the same three states.
//
// ⚠️ DELIBERATELY NOT ENTITLEMENT-GATED. The referral program is gated
// behind the $18 Matrix subscription / $9 Delta badge (see
// src/lib/referralProgram.ts), but that gate governs ACCRUAL, not
// WITHDRAWAL. Per the perk-only lapse rule, a referrer whose subscription
// lapses keeps every dollar already earned and simply stops earning new
// ones — the gate lives at payout-WRITE time (resolveGatedPayoutPayee) and
// at swap-build time (resolveReferrerWallet). Adding a gate here would
// strand money a lapsed user is genuinely owed, which is not what
// "perk-only" means. Do not "tighten" this without an explicit founder go.
//
// Deliberately NO new tables (schema rule): the batch lives entirely on
// the AffiliatePayout rows — `status` walks pending → processing → paid,
// `paidAt` + `externalId` (the tx signature) record the settlement. A
// future AffiliateClaim table can be backfilled from externalId groups.
//
// Flow:
//   1. Auth + rate limit (3 claims/hour) + payout wallet resolution
//      (payoutWallet(): embedded Sigma Wallet first, legacy fallback).
//   2. 503 CLAIMS_NOT_CONFIGURED when REFERRAL_PAYOUTS_SECRET_KEY is
//      absent (UI shows "claims opening soon"); 503 PAYOUTS_UNDERFUNDED
//      when the float can't cover the batch (rows stay pending).
//   3. DB transaction: select pending rows, enforce the $10 minimum,
//      flip them to `processing` — the flip is the double-send guard: a
//      concurrent claim's updateMany sees fewer rows than it selected
//      and aborts with 409 CLAIM_IN_PROGRESS.
//   4. ONE SPL transfer hot-wallet → claimant ATA (idempotent ATA
//      create, payer = hot wallet), WithdrawModal's confirm strategy
//      (fresh blockhash + lastValidBlockHeight raced against a hard
//      timeout).
//   5. Outcomes:
//        confirmed        → rows: paid + paidAt + externalId=sig
//        provably dead    → rows: back to pending (retry safe) — 502
//        send REJECTED    → JSON-RPC error / preflight failure / HTTP
//                           4xx: never broadcast → back to pending — 502
//        send THREW (net) → the signature is taken from the signed tx
//                           BEFORE submit, then resolved by status +
//                           block height; only a provably dead or failed
//                           tx reverts, anything else is UNKNOWN
//        UNKNOWN          → rows STAY `processing` + loud server log;
//                           202 { status: "processing", signature }.
//                           Never auto-retried: the signed transfer may
//                           still land, and a second send would pay
//                           twice. RECOVERY (manual, documented in
//                           docs/referral-payouts.md): check the sig on
//                           the explorer — landed: mark rows paid with
//                           it; dead: flip them back to pending.
import { NextResponse } from "next/server";
import bs58 from "bs58";
import {
  Connection,
  Transaction,
  PublicKey,
  SendTransactionError,
  TransactionExpiredBlockheightExceededError,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { payoutWallet } from "@/lib/referralCore";
import { getReferralPayoutsKeypair } from "@/lib/referralPayouts";
import { settleShares, takeShares } from "@/lib/referralTrades";
import { SOLANA_RPC_URL, USDC_MINT } from "@/lib/solanaConfig";

/** Minimum claim — keeps dust batches from wasting network fees. */
const MIN_CLAIM_CENTS = 10 * 100;
/** USDC has six decimals, so its raw units are micro-dollars. */
const RAW_PER_CENT = 10_000n;
/** Hard confirmation ceiling (same belt-and-suspenders as WithdrawModal). */
const CONFIRM_TIMEOUT_MS = 60_000;

export async function POST() {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const gate = await rateLimit(`affiliate-claim:${me.id}`, {
    max: 3,
    windowMs: 60 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Destination — embedded Sigma Wallet first, legacy external fallback.
  const destination = payoutWallet({
    id: me.id,
    embeddedWalletAddress: me.embeddedWalletAddress ?? null,
    walletAddress: me.walletAddress ?? null,
  });
  if (!destination) {
    return NextResponse.json({ error: "NO_PAYOUT_WALLET" }, { status: 400 });
  }

  const hot = getReferralPayoutsKeypair();
  if (!hot) {
    return NextResponse.json(
      { error: "CLAIMS_NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  // ── Batch + double-send guard: pending → processing, atomically ──
  let ids: string[] = [];
  let shares: string[] = [];
  let amountAtomic = 0n;
  try {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.affiliatePayout.findMany({
        where: { payeeId: me.id, status: "pending" },
        select: { id: true, amountUsdCents: true },
      });
      ids = rows.map((r) => r.id);
      const taken = await takeShares(tx, me.id);
      shares = taken.ids;
      amountAtomic =
        BigInt(rows.reduce((s, r) => s + r.amountUsdCents, 0)) * RAW_PER_CENT + taken.microUsd;
      if (amountAtomic < BigInt(MIN_CLAIM_CENTS) * RAW_PER_CENT) {
        throw new Error("MINIMUM_NOT_MET");
      }
      const flipped = await tx.affiliatePayout.updateMany({
        where: { id: { in: ids }, status: "pending" },
        data: { status: "processing" },
      });
      if (flipped.count !== ids.length) {
        // Another claim raced us — abort; their flip owns these rows.
        throw new Error("CLAIM_IN_PROGRESS");
      }
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "MINIMUM_NOT_MET") {
      return NextResponse.json(
        {
          error: "MINIMUM_NOT_MET",
          pendingCents: Number(amountAtomic / RAW_PER_CENT),
          minimumCents: MIN_CLAIM_CENTS,
        },
        { status: 400 }
      );
    }
    if (msg === "CLAIM_IN_PROGRESS") {
      return NextResponse.json({ error: "CLAIM_IN_PROGRESS" }, { status: 409 });
    }
    throw e;
  }

  /** Both kinds together: paid by this transfer, or waiting again. */
  const settle = (paidBy: string | null) =>
    prisma.$transaction(async (tx) => {
      await tx.affiliatePayout.updateMany({
        where: { id: { in: ids }, status: "processing" },
        data: paidBy
          ? { status: "paid", paidAt: new Date(), externalId: paidBy }
          : { status: "pending" },
      });
      await settleShares(tx, shares, paidBy);
    });
  const revertToPending = () => settle(null).catch(() => {});
  const paid = (signature: string) =>
    NextResponse.json({
      ok: true,
      signature,
      claimedCents: Number(amountAtomic / RAW_PER_CENT),
      payouts: ids.length + shares.length,
      destination,
    });

  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const destPk = new PublicKey(destination);
  const hotAta = getAssociatedTokenAddressSync(USDC_MINT, hot.publicKey);
  const destAta = getAssociatedTokenAddressSync(USDC_MINT, destPk);

  // Float check — fail closed BEFORE broadcasting (rows revert).
  try {
    const bal = await connection.getTokenAccountBalance(hotAta, "confirmed");
    if (BigInt(bal.value.amount) < amountAtomic) {
      await revertToPending();
      console.error(
        `[affiliates/claim] payouts wallet underfunded: need ${amountAtomic}, have ${bal.value.amount}`
      );
      return NextResponse.json(
        { error: "PAYOUTS_UNDERFUNDED" },
        { status: 503 }
      );
    }
  } catch {
    await revertToPending();
    return NextResponse.json({ error: "PAYOUTS_UNDERFUNDED" }, { status: 503 });
  }

  let sig: string | null = null;
  try {
    const tx = new Transaction();
    // Idempotent ATA create for the claimant (payer = hot wallet) — a
    // fresh Sigma Wallet with no USDC yet Just Works.
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(
        hot.publicKey,
        destAta,
        destPk,
        USDC_MINT
      )
    );
    tx.add(
      createTransferInstruction(hotAta, destAta, hot.publicKey, amountAtomic)
    );

    const blockhash = await connection.getLatestBlockhash("confirmed");
    tx.feePayer = hot.publicKey;
    tx.recentBlockhash = blockhash.blockhash;
    tx.sign(hot);

    // The txid is the fee-payer signature, fixed at SIGNING time. Take it
    // from the signed tx BEFORE submitting: if sendRawTransaction throws
    // after the RPC already forwarded the transfer (lost response, socket
    // reset, gateway timeout), we must still hold the signature — otherwise
    // the catch below would read "never sent", revert the rows to pending
    // and a second claim would pay the same batch twice.
    if (!tx.signature || tx.signature.every((b) => b === 0)) {
      throw new Error("UNSIGNED"); // nothing broadcast — sig stays null
    }
    const signedSig = bs58.encode(tx.signature);
    sig = signedSig;

    try {
      await connection.sendRawTransaction(tx.serialize(), {
        preflightCommitment: "confirmed",
      });
    } catch (sendErr) {
      // Classify BEFORE polling. A JSON-RPC error answer to sendTransaction
      // (preflight/simulation failure, 'Blockhash not found', fee payer out
      // of SOL) or a 4xx from the RPC gateway (429 after web3.js's own
      // retries, 401/403) means the node rejected the transfer and never
      // forwarded it — revert at once so the user can retry. Polling those
      // would only end in "unknown" (the blockhash outlives the poll budget)
      // and lock the balance in `processing` for nothing.
      if (classifySendError(sendErr) === "rejected") {
        console.warn(
          `[affiliates/claim] send rejected before broadcast (${
            sendErr instanceof Error ? sendErr.message.split("\n")[0] : "unknown"
          }) — payouts reverted to pending`
        );
        await revertToPending();
        return NextResponse.json(
          { error: "CLAIM_SEND_FAILED" },
          { status: 502 }
        );
      }
      // Network-level failure (socket reset, gateway 5xx, timeout): the RPC
      // may have forwarded the transfer before the response was lost.
      // Resolve by the signature until the blockhash provably expires;
      // only then is a revert safe.
      const settled = await resolveSentSignature(
        connection,
        signedSig,
        blockhash.lastValidBlockHeight
      );
      if (settled === "dead" || settled === "failed") {
        await revertToPending();
        return NextResponse.json(
          { error: "CLAIM_SEND_FAILED" },
          { status: 502 }
        );
      }
      if (settled === "unknown") throw sendErr; // → 202 processing below
      // settled === "confirmed": it landed despite the thrown send.
      await settle(signedSig);
      return paid(signedSig);
    }

    const conf = await Promise.race([
      connection.confirmTransaction(
        {
          signature: signedSig,
          blockhash: blockhash.blockhash,
          lastValidBlockHeight: blockhash.lastValidBlockHeight,
        },
        "confirmed"
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("CONFIRM_TIMEOUT")), CONFIRM_TIMEOUT_MS)
      ),
    ]);
    if (conf.value.err) {
      // Landed AND failed — funds didn't move; rows can retry.
      await revertToPending();
      return NextResponse.json({ error: "CLAIM_SEND_FAILED" }, { status: 502 });
    }

    await settle(signedSig);
    return paid(signedSig);
  } catch (e) {
    if (!sig || e instanceof TransactionExpiredBlockheightExceededError) {
      // Pre-broadcast failure, or provably-dead tx — retry is safe.
      await revertToPending();
      return NextResponse.json({ error: "CLAIM_SEND_FAILED" }, { status: 502 });
    }
    // UNKNOWN outcome — the signed transfer may still land. Rows stay
    // `processing` (excluded from future claims) for MANUAL review;
    // never auto-retry, a second send would pay twice.
    console.error(
      `[affiliates/claim] UNKNOWN OUTCOME — payouts ${ids.join(",")} and trades ${shares.join(",")} left processing; verify sig ${sig} on the explorer (recovery: docs/referral-payouts.md)`
    );
    return NextResponse.json(
      { status: "processing", signature: sig },
      { status: 202 }
    );
  }
}

/**
 * Did a thrown sendRawTransaction provably never broadcast?
 *   "rejected"  — the RPC answered with a JSON-RPC error (web3.js wraps
 *                 it as SendTransactionError: preflight/simulation
 *                 failure, blockhash not found, insufficient funds for
 *                 fee) or with an HTTP 4xx (429 rate limit, auth). The
 *                 node refused the request before forwarding it.
 *                 EXCEPTION: "already been processed" means it DID land.
 *                 Connection refused / DNS failure: the request never
 *                 left this process.
 *   "ambiguous" — everything else (socket reset mid-response, gateway
 *                 5xx/408, timeouts): the transfer may be in flight.
 */
function classifySendError(err: unknown): "rejected" | "ambiguous" {
  if (!(err instanceof Error)) return "ambiguous";
  const msg = err.message ?? "";
  if (/already been processed|AlreadyProcessed/i.test(msg)) return "ambiguous";
  if (err instanceof SendTransactionError) return "rejected";
  // web3.js's HTTP client throws `${status} ${statusText}: ${body}`.
  const http = /^(\d{3}) /.exec(msg);
  if (http) {
    const code = Number(http[1]);
    return code >= 400 && code < 500 && code !== 408 ? "rejected" : "ambiguous";
  }
  // fetch() failures carry the socket error on `cause`. Only errors that
  // prove the request never reached the RPC count as rejected.
  const cause = (err as { cause?: { code?: unknown } }).cause;
  const code = typeof cause?.code === "string" ? cause.code : "";
  if (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    code === "ERR_INVALID_URL"
  ) {
    return "rejected";
  }
  return "ambiguous";
}

/** Budget for resolving a thrown send — stays under the route's own
 *  confirm ceiling so the request never hangs past CONFIRM_TIMEOUT_MS. */
const RESOLVE_BUDGET_MS = 55_000;
const RESOLVE_GAP_MS = 2_500;

/**
 * After a thrown sendRawTransaction: poll the signature (with history
 * search) until it is found, or the blockhash's lastValidBlockHeight has
 * passed with the signature still absent (provably dead — no later block
 * can include it). Anything short of that is "unknown" and the caller
 * must leave the rows `processing`.
 */
async function resolveSentSignature(
  connection: Connection,
  sig: string,
  lastValidBlockHeight: number
): Promise<"confirmed" | "failed" | "dead" | "unknown"> {
  const deadline = Date.now() + RESOLVE_BUDGET_MS;
  while (Date.now() < deadline) {
    try {
      const { value } = await connection.getSignatureStatuses([sig], {
        searchTransactionHistory: true,
      });
      const st = value[0];
      if (
        st &&
        (st.confirmationStatus === "confirmed" ||
          st.confirmationStatus === "finalized")
      ) {
        return st.err == null ? "confirmed" : "failed";
      }
      if (!st) {
        const height = await connection.getBlockHeight("confirmed");
        if (height > lastValidBlockHeight) {
          // Re-check once AFTER observing expiry: a status that appeared
          // between the two reads must win over "dead".
          const again = await connection.getSignatureStatuses([sig], {
            searchTransactionHistory: true,
          });
          const st2 = again.value[0];
          if (!st2) return "dead";
          if (
            st2.confirmationStatus === "confirmed" ||
            st2.confirmationStatus === "finalized"
          ) {
            return st2.err == null ? "confirmed" : "failed";
          }
        }
      }
    } catch {
      // transient RPC error — keep polling
    }
    await new Promise((r) => setTimeout(r, RESOLVE_GAP_MS));
  }
  return "unknown";
}
