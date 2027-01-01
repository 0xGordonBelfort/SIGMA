// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/intent-watcher.ts, same as settlement.ts.

// What the chain says about an order, written into the books.
//
// ── ONE COPY, TWO CALLERS ──
// This is the heart of scripts/intent-watcher.ts, which walks every open order
// on a timer. A request needs the same for ONE order the moment its owner asks
// (POST /api/intents/[id]), so it lives here and both call it. Neither is the
// only writer: each step is guarded on the state it starts from, and an order
// closes in the transaction that moves its dollars (settlement.ts), so whoever
// comes second changes nothing.
//
// ── `sourceTxId` IS A CLAIM UNTIL THE CHAIN CONFIRMS IT ──
// On the sponsored path the client tells us a signature, and it can tell us any
// signature at all. So nothing here settles, credits or gives money back before
// the LANDED message hashes to `builtMessageHash`, the bytes we authored. A
// signature that turns out to be something else goes to NEEDS_REVIEW with the
// reservation held: releasing on an unverified claim is how a caller would keep
// the tokens AND the dollars, once per order.

import bs58 from "bs58";
import type { CrossChainIntent, IntentState } from "@prisma/client";
import {
  PublicKey,
  type Connection,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { caip2For, chainForCaip2, type SigmaChain } from "@/lib/wallets/chains";
import { providerFor } from "@/lib/execution/router";
import { orderSide } from "@/lib/execution/orderSide";
import { collectedFee } from "@/lib/execution/feeLeg";
import {
  chainHead,
  findLandedByMessageHash,
  isOtherFormat,
  LandedScanUnavailable,
  messageHashOf,
  type ChainHead,
  type LandedMatch,
} from "@/lib/execution/landedScan";
import {
  abandonIntent,
  lockExists,
  refundIntent,
  settleIntent,
  strandIntent,
} from "@/lib/execution/settlement";
import {
  balancesOf,
  creditSolanaArrivals,
  finalizePendingSolana,
  ledgerAccountOf,
  readLanded,
} from "@/lib/ledger/solanaArrivals";
import { WSOL_MINT } from "@/lib/execution/solana/venues";
import { microUsdToRaw } from "@/lib/ledger/assets";

/** Sent, and not yet closed. */
export const OPEN_STATES: IntentState[] = [
  "SOURCE_SUBMITTED",
  "SOURCE_CONFIRMED",
  "BRIDGE_PENDING",
  "DEST_PENDING",
];

/** How long an order may sit unfilled before it is escalated, not reversed. */
const STUCK_AFTER_MS = 30 * 60_000;

/** Null: not fetchable yet. "not-ours": in a format Sigma never builds. */
async function landedTransaction(
  connection: Connection,
  signature: string
): Promise<VersionedTransactionResponse | "not-ours" | null> {
  try {
    return await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
  } catch (e) {
    if (isOtherFormat(e)) return "not-ours";
    throw e;
  }
}

/** Park a sent order for a person. Whatever it reserved stays reserved. */
async function review(intent: CrossChainIntent, failureCode: string, why: string) {
  await prisma.crossChainIntent.updateMany({
    where: { id: intent.id, state: "SOURCE_SUBMITTED" },
    data: { state: "NEEDS_REVIEW", failureCode },
  });
  console.error(`[intents] ${intent.id}: ${why} Lock held; needs review.`);
}

/**
 * Did OUR transaction land, under any signature at all?
 *
 * "unknown" means the chain could not be read completely, which is never a no:
 * every caller answers it by waiting. `head` was read before this call.
 */
async function ourLanding(
  intent: CrossChainIntent,
  connection: Connection,
  head: ChainHead
): Promise<LandedMatch | "nowhere" | "unknown"> {
  if (!intent.builtMessageHash) return "unknown";
  const senders = await prisma.wallet.findMany({
    where: { userId: intent.userId, caip2: intent.sellCaip2 },
    select: { address: true },
  });
  try {
    const landed = await findLandedByMessageHash(
      connection,
      senders.map((s) => s.address),
      intent,
      head
    );
    return landed ?? "nowhere";
  } catch (e) {
    if (!(e instanceof LandedScanUnavailable)) throw e;
    console.warn(
      `[intents] ${intent.id}: cannot scan for a landed source tx; ` +
        `deferring rather than releasing`,
      e
    );
    return "unknown";
  }
}

/* ───────────────────────── orders that were sent ───────────────────────── */

/**
 * Move one sent order as far as the chain and the rail allow right now.
 *
 * Throws only on a real accounting fault or an endpoint that cannot answer.
 * Either way the order stays where it is, and the next call starts again.
 */
export async function advanceIntent(
  intent: CrossChainIntent,
  connection: Connection,
  opts: { stuckAfterMs?: number } = {}
): Promise<void> {
  if (intent.state === "SOURCE_SUBMITTED") {
    // Until the source transaction lands there is no order, and asking the rail
    // about one it has never seen returns a misleading "pending".
    if (!(await sourceLanded(intent, connection))) return;
    await prisma.crossChainIntent.updateMany({
      where: { id: intent.id, state: "SOURCE_SUBMITTED" },
      data: { state: "BRIDGE_PENDING" },
    });
  }
  await followRail(intent, connection, opts.stuckAfterMs ?? STUCK_AFTER_MS);
}

/** True when the rail is the next one to ask. False when this order is closed,
 *  parked, or simply not on chain yet. */
async function sourceLanded(
  intent: CrossChainIntent,
  connection: Connection
): Promise<boolean> {
  if (chainForCaip2(intent.sellCaip2) !== "solana" || !intent.sourceTxId) return true;

  // Not even a signature. The decode also stops a malformed string from
  // poisoning this row on every pass.
  try {
    if (bs58.decode(intent.sourceTxId).length !== 64) throw new Error("len");
  } catch {
    await review(intent, "MALFORMED_SIGNATURE", "the reported signature is not one.");
    return false;
  }

  const st = await connection.getSignatureStatuses([intent.sourceTxId], {
    searchTransactionHistory: true,
  });
  const s = st.value[0];
  if (!s) {
    await signatureMissing(intent, connection);
    return false;
  }
  if (!s.err && s.confirmationStatus !== "confirmed" && s.confirmationStatus !== "finalized") {
    return false;
  }

  if (!intent.builtMessageHash) {
    // Every Solana order is stamped with one at quote time, so a null here is
    // anomalous, and a revert without it must not give anything back.
    if (!s.err) return true;
    await review(
      intent,
      "NO_BUILT_HASH_TO_BIND",
      "the reported signature reverted, but the row has no builtMessageHash to bind it to."
    );
    return false;
  }

  const landed = await landedTransaction(connection, intent.sourceTxId);
  if (!landed) return false; // visible in statuses but not fetchable yet
  if (landed === "not-ours" || messageHashOf(landed) !== intent.builtMessageHash) {
    // Not what we built. We do not know what this signature did or whose it is,
    // and the real transaction may have succeeded: neither settle nor refund.
    await review(
      intent,
      "SIGNATURE_DOES_NOT_MATCH_INTENT",
      `${intent.sourceTxId} is a DIFFERENT transaction than the one we built.`
    );
    return false;
  }

  if (s.err) {
    // Ours, and it reverted: nothing moved, and a recorded signature cannot be
    // replayed. That is stronger than an expired blockhash, so the height gate
    // is bypassed. Waiting for it would strand a refund the user is owed.
    await abandonIntent(
      intent,
      ["SOURCE_SUBMITTED"],
      "FAILED",
      "SOURCE_TX_REVERTED",
      undefined,
      { blockHeightAlreadyChecked: true }
    );
    console.warn(`[intents] ${intent.id} source tx reverted; refunded`);
    return false;
  }

  if (intent.buyCaip2 !== intent.sellCaip2) return true;
  await sameChainFill(intent, landed);
  return false;
}

/**
 * The reported signature is not on chain. That is only temporary until the
 * blockhash dies, and afterwards it is still not proof.
 *
 * ── THE ABSENCE OF *THIS* SIGNATURE IS NOT THE ABSENCE OF *OUR* TRANSACTION ──
 * Sign the quote, broadcast the REAL bytes out of band (the tokens deliver),
 * then report 64 random bytes: that signature is absent because it never
 * existed. So the reported one is only the trigger, and the proof is a complete
 * scan of the user's own wallet history for the message we built.
 *
 * The height is read BEFORE the scan. The other way round, a transaction landing
 * in the last valid slot between the two reads would be judged dead.
 */
async function signatureMissing(intent: CrossChainIntent, connection: Connection) {
  if (intent.lastValidBlockHeight === null) return; // no deadline to judge by
  const head = await chainHead(connection);
  if (head.height <= intent.lastValidBlockHeight) return; // still landable

  if (!intent.builtMessageHash) {
    await review(
      intent,
      "NO_BUILT_HASH_TO_BIND",
      "the reported signature is absent, and the row has no builtMessageHash " +
        "to prove OUR bytes never landed."
    );
    return;
  }

  const ours = await ourLanding(intent, connection, head);
  if (ours === "unknown") return;
  if (ours !== "nowhere") {
    // Our bytes DID land, under another signature. Correct the record; the next
    // pass settles or refunds it, and binds it again by itself.
    await prisma.crossChainIntent.updateMany({
      where: { id: intent.id, state: "SOURCE_SUBMITTED" },
      data: { sourceTxId: ours.signature },
    });
    console.warn(
      `[intents] ${intent.id}: reported signature ${intent.sourceTxId} is not on ` +
        `chain, but OUR transaction landed as ${ours.signature} ` +
        `(failed=${ours.failed}). Rebound; the lock was NOT released.`
    );
    return;
  }

  const res = await abandonIntent(
    intent,
    ["SOURCE_SUBMITTED"],
    "FAILED",
    "SOURCE_TX_DROPPED",
    undefined,
    // Both halves are done: the height has passed, and the history was scanned.
    { blockHeightAlreadyChecked: true }
  );
  if (res.ok) {
    console.warn(
      `[intents] ${intent.id}: source transaction never landed and its ` +
        `blockhash has expired; lock released`
    );
  }
}

/**
 * Same chain: the landed swap IS the fill.
 *
 * Both sides on Solana is one atomic transaction. It confirmed and it is bound
 * to the bytes we built, so there is nothing left to wait for. Settling it
 * through a rail's status would make the books wait for that rail to index a
 * transaction Sigma broadcast ITSELF, which nothing asks it to do.
 */
async function sameChainFill(intent: CrossChainIntent, landed: VersionedTransactionResponse) {
  if (!landed.meta) return; // fetchable but without its meta yet
  const signature = intent.sourceTxId!;

  if (orderSide(intent) === "sell") {
    await saleArrived(intent, landed, signature);
    return;
  }

  const got = receivedByOwner(landed, intent.buyToken);
  if (got.raw + got.setAside < intent.buyMinRaw) {
    // The guard at build time and the swap's own floor on chain both stand
    // between the user and this: one of them failed. Same treatment as a
    // shortfall a rail reports.
    await handlePartial(intent, null, got.raw > 0n ? got.raw : 0n);
    return;
  }
  const res = await settleIntent(intent, OPEN_STATES, {
    destTxId: signature,
    buyFilledRaw: got.raw,
  });
  if (res.ok) {
    console.log(
      `[intents] ${intent.id} FILLED (same-chain swap, settled from its own transaction)`
    );
  }
}

/**
 * Whose order a transaction of ours is, and where it names them: the last to
 * sign. Mostly the only one. Where Jupiter pays the network for them, it stands
 * first and they stand behind it (jupiterPaid.ts).
 */
function ownerOf({ transaction: { message } }: VersionedTransactionResponse) {
  const at = message.header.numRequiredSignatures - 1;
  return { at, owner: message.staticAccountKeys[at]?.toBase58() };
}

/**
 * What a landed transaction left the wallet whose order it was with more of.
 *
 * Raw units, from the transaction's own balance diffs: Token-2022's scaled
 * display never touches them.
 *
 * SOL has no token balance. It arrives in the wallet itself, less the network
 * fee when the same wallet paid that, which is not a cost of the swap and is
 * added back. `setAside` is SOL the wallet put into accounts this transaction
 * opened. It is not part of what arrived, but it explains a figure below the
 * swap's floor.
 */
function receivedByOwner(
  tx: VersionedTransactionResponse,
  mint: string
): { raw: bigint; setAside: bigint } {
  const meta = tx.meta;
  const { at, owner } = ownerOf(tx);
  if (!meta || !owner) return { raw: 0n, setAside: 0n };

  const held = (list: typeof meta.preTokenBalances): bigint =>
    (list ?? []).reduce(
      (sum, b) =>
        b.mint === mint && b.owner === owner && /^[0-9]+$/.test(b.uiTokenAmount.amount)
          ? sum + BigInt(b.uiTokenAmount.amount)
          : sum,
      0n
    );
  const tokens = held(meta.postTokenBalances) - held(meta.preTokenBalances);
  if (mint !== WSOL_MINT) return { raw: tokens, setAside: 0n };

  const lamports = BigInt(meta.postBalances[at] ?? 0) - BigInt(meta.preBalances[at] ?? 0);
  if (at > 0) return { raw: tokens + lamports, setAside: 0n }; // somebody else paid for all of it
  const setAside = meta.postBalances.reduce(
    (sum, after, i) => (i > 0 && meta.preBalances[i] === 0 ? sum + BigInt(after) : sum),
    0n
  );
  return { raw: tokens + lamports + BigInt(meta.fee), setAside };
}

/**
 * A sale landed: the coin is gone and dollars arrived in the user's own wallet.
 *
 * They are credited like any other arrival and under the same key, so the
 * deposit watcher finding this transaction later answers "already credited".
 * Credit first, then close: a process that dies in between leaves an open order
 * whose credit the next pass finds already made.
 */
async function saleArrived(
  intent: CrossChainIntent,
  landed: VersionedTransactionResponse,
  signature: string
) {
  const { owner } = ownerOf(landed);
  if (!owner) return;
  const { arrivals } = await creditSolanaArrivals(balancesOf(landed), {
    signature,
    mint: intent.buyToken,
    owner,
    ata: ledgerAccountOf(intent.buyToken, owner),
    userId: intent.userId,
  });
  const brought = arrivals.reduce((sum, a) => sum + a.rawAmount, 0n);
  if (brought <= 0n) {
    // The swap's floor on chain makes this impossible for the bytes we built.
    await review(intent, "SALE_BROUGHT_NOTHING", "the sale landed but no dollars arrived.");
    return;
  }
  // What the sale fetched, and not what was left of it: every list takes the fee off
  // this figure, whichever way the fee went.
  const fetched = brought + microUsdToRaw(collectedFee(intent), intent.buyDecimals);
  const res = await settleIntent(intent, OPEN_STATES, {
    destTxId: signature,
    buyFilledRaw: fetched,
  });
  if (res.ok) console.log(`[intents] ${intent.id} SOLD for ${fetched} raw`);
}

/**
 * A rail gave an order's dollars back: credit what has come into the wallet
 * since it paid for the order. False: they are not there yet.
 *
 * Under the keys the deposit watcher uses, so whichever is first, it is credited
 * once. Before the order is closed, so a process that dies in between comes back
 * to an open order.
 *
 * Every arrival since is credited, whatever it is. One of at least half of what
 * the order cost is taken for the return, which comes back less its own costs.
 */
async function creditReturn(
  intent: CrossChainIntent,
  connection: Connection
): Promise<boolean> {
  if (chainForCaip2(intent.sellCaip2) !== "solana" || !intent.sourceTxId) return true;
  if (orderSide(intent) === "sell") return true; // it returned a coin, not dollars
  const paid = await landedTransaction(connection, intent.sourceTxId);
  if (!paid) return false;
  const owner = paid === "not-ours" ? null : ownerOf(paid).owner;
  if (!owner) return true;
  const ata = ledgerAccountOf(intent.sellToken, owner);
  const since = await connection.getSignaturesForAddress(new PublicKey(ata), {
    until: intent.sourceTxId,
    limit: 50,
  });
  let back = false;
  for (const { signature, err } of since) {
    const landed = err ? null : await readLanded(connection, signature);
    if (!landed || landed.failed) continue;
    const { arrivals } = await creditSolanaArrivals(landed.balances, {
      signature,
      mint: intent.sellToken,
      owner,
      ata,
      userId: intent.userId,
    });
    if (arrivals.some((a) => a.rawAmount * 2n >= intent.sellRaw)) back = true;
  }
  return back;
}

/** Ask the rail what became of an order whose source transaction landed. */
async function followRail(
  intent: CrossChainIntent,
  connection: Connection,
  stuckAfterMs: number
) {
  if (!intent.providerOrderId) {
    // Nothing to ask about. Never auto-refund it: the funds may well be in
    // flight, and refunding would pay the user twice.
    console.error(
      `[intents] ${intent.id} is ${intent.state} with no providerOrderId; ` +
        `cannot poll. Needs operator review.`
    );
    return;
  }

  const status = await providerFor(intent.provider).status(
    intent.providerOrderId,
    intent.sourceTxId ?? ""
  );

  switch (status.state) {
    case "FILLED": {
      // "Fulfilled" means the taker delivered SOMETHING. Below the minimum we
      // enforced, or with the destination call reverted, the user holds the
      // intermediate asset on the far side rather than what they asked for.
      const filled = status.filledRaw ?? null;
      const shortfall = filled !== null && filled < intent.buyMinRaw;
      if (status.stranded || shortfall) {
        await handlePartial(intent, status.stranded ?? null, filled);
        return;
      }
      const res = await settleIntent(intent, OPEN_STATES, {
        destTxId: status.destTxId ?? null,
        buyFilledRaw: filled,
      });
      if (res.ok) console.log(`[intents] ${intent.id} FILLED`);
      return;
    }

    case "REFUNDED": {
      // The rail unwound the order to the user's own wallet on the source chain.
      // The stablecoin HAD left custody (every open state means the source
      // transaction landed), so the outbound leg is booked and the arrival is
      // its matching half. See leftCustody() in settlement.ts.
      //
      // The rail can say so before the return shows on chain. Closed then, the
      // order would say "returned" with the dollars in no balance and nobody
      // left to look for them, so it stays open until they are seen.
      const back = await creditReturn(intent, connection);
      if (!back && Date.now() - intent.createdAt.getTime() < stuckAfterMs) return;
      const res = await refundIntent(intent, OPEN_STATES, "RAIL_REFUNDED");
      if (res.ok) console.warn(`[intents] ${intent.id} REFUNDED by the rail`);
      return;
    }

    case "PARTIAL":
      await handlePartial(intent, status.stranded ?? null, status.filledRaw ?? null);
      return;

    case "DEST_PENDING":
      await prisma.crossChainIntent.updateMany({
        where: {
          id: intent.id,
          state: { in: ["SOURCE_SUBMITTED", "SOURCE_CONFIRMED", "BRIDGE_PENDING"] },
        },
        data: { state: "DEST_PENDING" },
      });
      return;

    case "FAILED": {
      // Terminal for the rail, but WHERE the money ended up is not something a
      // status string can tell us: if the escrow was consumed, refunding pays
      // the user twice. Out of the poll set, lock held on purpose.
      await prisma.crossChainIntent.updateMany({
        where: { id: intent.id, state: { in: OPEN_STATES } },
        data: { state: "NEEDS_REVIEW", failureCode: "RAIL_FAILED_NEEDS_REVIEW" },
      });
      console.error(
        `[intents] ${intent.id} reported FAILED by the rail. NOT auto-refunding ` +
          `— the source escrow may already be consumed. Operator must confirm ` +
          `on chain and then either refund or settle.`
      );
      return;
    }

    default: {
      // Still in flight. A slow fill is not a failed one, so say it and wait.
      const age = Date.now() - intent.createdAt.getTime();
      if (age > stuckAfterMs && intent.state !== "DEST_PENDING") {
        console.warn(
          `[intents] ${intent.id} still ${status.state} after ` +
            `${Math.round(age / 60_000)}m — taker liquidity may be thin on ` +
            `${intent.buyCaip2}. Not acting; escalating.`
        );
      }
      // Forward only. Written by id alone, this once put an order that another
      // pass had just closed back into the open set.
      if (intent.state === "SOURCE_CONFIRMED") {
        await prisma.crossChainIntent.updateMany({
          where: { id: intent.id, state: "SOURCE_CONFIRMED" },
          data: { state: "BRIDGE_PENDING" },
        });
      }
      return;
    }
  }
}

/**
 * The order delivered, but not what the user asked for.
 *
 * ── WHY THE LEDGER SETTLES ANYWAY ──
 * The stablecoin left our custody. That is a fact about the world, and the
 * ledger has to record it or the custody reconciler reports a shortfall that
 * does not exist. So the lock is released against EXTERNAL_WORLD exactly as a
 * fill would be; the row is marked PARTIAL with the stranded asset on it,
 * because the USER is owed a resolution even though the BOOKS are square.
 *
 * ── REMEDIATION IS DELIBERATELY NOT AUTOMATIC ──
 * The first attempt usually failed because the price moved past the minimum, and
 * firing again into the same conditions pays more to fail again. Retrying at a
 * fresh quote and selling the stranded asset back are ordinary new orders, and
 * the user's own choice, because both cost money.
 */
async function handlePartial(
  intent: CrossChainIntent,
  stranded: { chain: SigmaChain; token: string; raw: bigint } | null,
  filledRaw: bigint | null
) {
  // `stranded.chain` is a slug ("base") while the column holds CAIP-2.
  const strandedCaip2 = stranded ? caip2For(stranded.chain) : intent.buyCaip2;
  const res = await strandIntent(intent, OPEN_STATES, {
    buyFilledRaw: filledRaw,
    strandedCaip2,
    strandedToken: stranded?.token ?? intent.buyToken,
    strandedRaw: stranded?.raw ?? filledRaw,
  });
  if (!res.ok) return; // another writer resolved it first

  console.error(
    `[intents] ${intent.id} PARTIAL — the user holds ` +
      `${stranded?.raw ?? filledRaw} of ${stranded?.token ?? intent.buyToken} ` +
      `on ${strandedCaip2} instead of the token they bought. Ledger is square ` +
      `(the stablecoin did leave custody); the USER needs a resolution.`
  );
}

/* ─────────────────────── orders nobody signed or sent ───────────────────── */

export type SweepOutcome =
  /** Closed, and whatever it reserved is back in the balance. */
  | "released"
  /** It had landed after all. The row is SOURCE_SUBMITTED now: advance it. */
  | "recovered"
  /** The signed bytes could still land, so the dollars stay reserved. */
  | "still-landable"
  /** The chain could not be read completely. Nothing was done. */
  | "unknown"
  /** Somebody else closed it first. */
  | "closed";

/**
 * Close an order that still waits for a signature, if that is provably safe.
 *
 * ── THE CLOCK DOES NOT DECIDE WHEN A TRANSACTION IS DEAD. THE CHAIN DOES ──
 * A quote lasts 90 s and a Solana blockhash 150 blocks, whatever those take. On
 * the clock alone a user could sign, let the quote lapse, get their balance
 * back, and THEN send the still valid bytes to any public RPC.
 *
 * And the height only proves the future. It says nothing about the window that
 * just closed, in which the user could have sent it without telling us. So the
 * chain is asked as well, and an order that did land is recovered, never
 * refunded.
 *
 * `head` is the chain as it was before this call (chainHead).
 */
export async function sweepIntent(
  intent: CrossChainIntent,
  connection: Connection,
  head: ChainHead,
  close: { state: Extract<IntentState, "EXPIRED" | "FAILED">; failureCode: string } = {
    state: "EXPIRED",
    failureCode: "ABANDONED_BEFORE_SIGNING",
  }
): Promise<SweepOutcome> {
  if (intent.state !== "SIGNING") return "closed";
  const deadline = intent.lastValidBlockHeight;
  if (deadline !== null && head.height <= deadline) return "still-landable";

  // No deadline and nothing reserved: nobody can be holding anything of ours.
  const nothingToProve = deadline === null && !(await lockExists(intent.id));

  if (!nothingToProve && chainForCaip2(intent.sellCaip2) === "solana" && intent.builtMessageHash) {
    const ours = await ourLanding(intent, connection, head);
    if (ours === "unknown") return "unknown";
    if (ours !== "nowhere" && !ours.failed) {
      const claimed = await prisma.crossChainIntent.updateMany({
        where: { id: intent.id, state: "SIGNING" },
        data: { state: "SOURCE_SUBMITTED", sourceTxId: ours.signature },
      });
      if (claimed.count === 0) return "closed";
      console.log(
        `[intents] ${intent.id} was broadcast out-of-band as ${ours.signature} ` +
          `but never submitted — recovered to SOURCE_SUBMITTED instead of ` +
          `releasing the lock.`
      );
      return "recovered";
    }
  }

  const res = await abandonIntent(
    intent,
    ["SIGNING"],
    close.state,
    close.failureCode,
    undefined,
    // Compared and scanned right above, or there was nothing to prove.
    { blockHeightAlreadyChecked: true }
  );
  if (!res.ok) return "closed";
  console.log(`[intents] ${intent.id} expired unsigned; lock released`);
  return "released";
}

/* ─────────────────────── one user's own orders ─────────────────────────── */

/**
 * Bring one user's own orders up to date: whatever they left unsigned is
 * released, whatever landed is booked, and what a sale brought is spendable.
 *
 * Asked before a new order is priced, so dollars an earlier one left reserved
 * or pending are free again without waiting for a sidecar's next round.
 * Best effort: an endpoint that cannot answer changes nothing and stops nothing.
 *
 * `withinMs`: somebody is waiting for this, so come back by then whatever is
 * done. Every step stands on its own, and the next call goes on from there.
 */
export async function catchUp(
  userId: string,
  connection: Connection,
  withinMs?: number
): Promise<void> {
  const all = everythingOf(userId, connection);
  if (withinMs === undefined) return all;
  await Promise.race([all, new Promise<void>((done) => setTimeout(done, withinMs))]);
}

async function everythingOf(userId: string, connection: Connection): Promise<void> {
  try {
    const rows = await prisma.crossChainIntent.findMany({
      where: { userId, state: { in: [...OPEN_STATES, "SIGNING"] } },
      // Oldest first, or a few newer ones could hide the one that has waited
      // longest for as long as they stay open themselves.
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    const head = rows.some((r) => r.state === "SIGNING") ? await chainHead(connection) : undefined;
    for (const row of rows) {
      try {
        await bringUpToDate(row, connection, { head });
      } catch (e) {
        console.error(`[intents] ${row.id} could not be brought up to date:`, e);
      }
    }
    await finalizePendingSolana(userId, connection);
  } catch (e) {
    console.warn(`[intents] could not bring ${userId}'s orders up to date:`, e);
  }
}

/**
 * One order, whichever way it needs to go, for the person who placed it.
 *
 * `signature` is the transaction its owner says they signed, for an order we
 * still have as unsent because the answer to /submit was lost on the way.
 */
export async function bringUpToDate(
  intent: CrossChainIntent,
  connection: Connection,
  opts: { head?: ChainHead; signature?: string | null } = {}
): Promise<void> {
  let row: CrossChainIntent | null = intent;
  if (row.state === "SIGNING") {
    const named = opts.signature
      ? await recoverSigned(row, opts.signature, connection)
      : false;
    if (!named) {
      // Theirs to sign for as long as it could land, which is less than the
      // quote's 90 s. Only an order without such a block goes by the clock.
      if (row.lastValidBlockHeight === null && row.quoteExpiresAt.getTime() > Date.now()) return;
      const head = opts.head ?? (await chainHead(connection));
      if ((await sweepIntent(row, connection, head)) !== "recovered") return;
    }
    row = await prisma.crossChainIntent.findUnique({ where: { id: intent.id } });
  }
  if (!row) return;
  if (OPEN_STATES.includes(row.state)) await advanceIntent(row, connection);
  else if (row.state === "REFUNDED" || (row.state === "FILLED" && orderSide(row) === "sell")) {
    await finalizePendingSolana(row.userId, connection);
  }
}

/**
 * Believe the owner's own signature, if it is on chain and is what we built.
 *
 * Anything less leaves the order exactly as it is: a claim moves nothing.
 */
async function recoverSigned(
  intent: CrossChainIntent,
  signature: string,
  connection: Connection
): Promise<boolean> {
  if (!intent.builtMessageHash) return false;
  const landed = await landedTransaction(connection, signature);
  if (!landed || landed === "not-ours") return false;
  if (messageHashOf(landed) !== intent.builtMessageHash) return false;
  const claimed = await prisma.crossChainIntent.updateMany({
    where: { id: intent.id, state: "SIGNING" },
    data: { state: "SOURCE_SUBMITTED", sourceTxId: signature },
  });
  return claimed.count > 0;
}
