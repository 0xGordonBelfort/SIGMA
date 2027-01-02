// NOTE: deliberately NOT `import "server-only"`.
//
// This module is shared between Next.js server code AND the plain Node sidecar
// in scripts/ (the deposit watcher imports it directly). `server-only` resolves
// to a module that THROWS outside a React Server Component, so importing it
// here made `npm run watch:deposits` die at startup with MODULE_NOT_FOUND /
// "cannot be imported from a Client Component". `tsc --noEmit` did not catch
// it: the types resolve, only the runtime import fails.
//
// Client-side protection comes from the transitive `@/lib/prisma` import, which
// cannot resolve in a browser bundle. Modules that are genuinely Next-only
// (src/lib/privy/server.ts, src/lib/wallets/resolve.ts) DO keep `server-only`.

// Deposit lifecycle: observe → credit PENDING → promote to AVAILABLE → (maybe)
// reverse on reorg.
//
// ── THE TWO-PHASE CREDIT ──
// A deposit is credited to USER_PENDING as soon as it has enough confirmations
// to be worth showing, and promoted to USER_AVAILABLE only at finality. The
// user sees pending money immediately; they cannot SPEND it until it cannot be
// reorged away. Skipping the pending phase and crediting AVAILABLE directly
// means a reorg can claw back money the user has already traded with, and the
// shortfall is the platform's.
//
// ── THE REORG RULE THAT IS EASY TO GET BACKWARDS ──
// Reversal and re-credit must use DIFFERENT idempotency keys, or the honest
// re-credit is swallowed as a duplicate and the user's money is gone.
//
//   observe   -> key `dep:<caip2>:<txid>:<idx>#0`      (naturalKey#attempt)
//   reorg     -> key `rev:<transferId>`                 (keyed on the TRANSFER)
//   re-observe-> key `dep:<caip2>:<txid>:<idx>#1`      (attempt incremented)
//
// If the reversal were keyed on the natural key, step 3 would collide with
// step 2 and postTransfer would return `duplicate` — a silent no-op that looks
// like success while the user is permanently short.

import { prisma } from "@/lib/prisma";
// reverseTransfer is deliberately NOT imported: this module reverses deposits
// by netting both legs into one postTransfer call (see reverseDeposit).
import {
  postTransfer,
  type PostResult,
  type TransferLeg,
} from "@/lib/ledger/postTransfer";
import {
  externalWorldAccount,
  platformFeeAccount,
  userAccount,
} from "@/lib/ledger/accounts";
import { assetFor, isFastWithdraw, rawToMicroUsd } from "@/lib/ledger/assets";
import { collectedFee } from "@/lib/execution/feeLeg";
import { orderSide } from "@/lib/execution/orderSide";
import { caip2For, type SigmaChain } from "@/lib/wallets/chains";

export type DepositObservation = {
  chain: SigmaChain;
  userId: string;
  /** EVM tx hash or Solana signature. */
  txId: string;
  /** EVM log index, or Solana instruction index. Distinguishes several
   *  transfers in ONE transaction — without it, a batched payout that pays the
   *  same user twice is collapsed into a single credit.
   *
   *  ⚠️ ON EVM THIS IS BLOCK-SCOPED, NOT TX-SCOPED. It is viem's `log.logIndex`
   *  ("Index of this log within its block"), so the SAME transaction re-mined
   *  at a different position after a reorg produces a DIFFERENT naturalKey.
   *  Harmless on the normal reorg path — the old credit is marked REVERSED and
   *  the re-scan posts one new credit — but it is why a re-scan must never run
   *  over a deposit whose reversal was REFUSED: that credit is still POSTED and
   *  the new key would credit it twice. See reverseFromBlock. */
  index: number;
  /** Raw token units as they appear on chain, BEFORE decimal conversion. */
  rawAmount: bigint;
  /** Block number / slot, for reorg bookkeeping. */
  blockNumber: bigint;
  /** Hash of the transaction's message, when it is in the format Sigma builds:
   *  how a sale's own dollars are told from a plain deposit (saleFeeOn). */
  messageHash?: string | null;
};

/** Identifies a deposit event without re-describing it. See reverseDeposit. */
export type DepositRef = Pick<DepositObservation, "chain" | "txId" | "index">;

/** `dep:<caip2>:<txId>:<index>` — the real-world event, no retry counter. */
export function depositNaturalKey(o: DepositRef): string {
  return `dep:${caip2For(o.chain)}:${o.txId}:${o.index}`;
}

export type CreditOutcome =
  | { status: "credited"; transferId: string; microUsd: bigint }
  | { status: "already-credited"; transferId: string }
  | { status: "dust-ignored"; microUsd: bigint };

/**
 * Credit an observed deposit to USER_PENDING.
 *
 * Every deposit lands here first and is promoted to USER_AVAILABLE by
 * finalizeDeposit() once it reaches finality. That applies to EVERY chain
 * today, Robinhood included.
 *
 * ── THIS DOCBLOCK USED TO SAY THE OPPOSITE, AND IT WAS STALE ──
 * It described Robinhood Chain deposits as "credited and HELD in USER_PENDING",
 * never promoted, because its canonical exit to L1 is Arbitrum's 7-day
 * fraud-proof challenge period. That premise was corrected in assets.ts: the
 * canonical bridge is not the only way out. Chain 4663 is a supported deBridge
 * DLN chain and DLN is an intent network filled by takers who front the
 * destination liquidity, verified live in both directions — so the 7-day window
 * is the taker's problem, not ours, and the value is mobile on a trading
 * timescale.
 *
 * isFastWithdraw() consequently returns true for every chain, which makes the
 * hold branch in finalizeDeposit() dormant rather than dead: flipping that
 * function back to false for a chain is the documented one-line circuit
 * breaker if DLN fills start failing there.
 */
export async function creditDepositPending(
  o: DepositObservation
): Promise<CreditOutcome> {
  const asset = assetFor(o.chain);
  const microUsd = rawToMicroUsd(o.rawAmount, asset.decimals);

  // Sub-cent dust: crediting costs more in row churn than it is worth, and
  // truncation already floored it. Recorded nowhere on purpose — it is not
  // owed to anyone, and the reconciler's epsilon absorbs it.
  if (microUsd <= 0n) {
    return { status: "dust-ignored", microUsd };
  }

  const naturalKey = depositNaturalKey(o);

  // Has this real-world event already produced a LIVE credit? Only a POSTED
  // transfer counts — a REVERSED one was reorged away and must be re-creditable.
  const prior = await prisma.ledgerTransfer.findMany({
    where: { naturalKey },
    select: { id: true, status: true, attempt: true },
    orderBy: { attempt: "desc" },
  });
  const live = prior.find((p) => p.status === "POSTED");
  if (live) return { status: "already-credited", transferId: live.id };

  // Next attempt number. Derived from what exists rather than counted in
  // application state, so a crash between reversal and re-credit cannot lose it.
  const attempt = prior.length === 0 ? 0 : (prior[0]?.attempt ?? 0) + 1;

  const [pendingAcct, externalAcct] = await Promise.all([
    userAccount(o.userId, "USER_PENDING", o.chain),
    externalWorldAccount(o.chain),
  ]);

  const result = await postTransfer({
    kind: "DEPOSIT_PENDING",
    naturalKey,
    attempt,
    idempotencyKey: `${naturalKey}#${attempt}`,
    metadata: {
      chain: o.chain,
      asset: asset.symbol,
      issuer: asset.issuer,
      rawAmount: o.rawAmount.toString(),
      decimals: asset.decimals,
      blockNumber: o.blockNumber.toString(),
      txId: o.txId,
      index: o.index,
      ...(o.messageHash ? { messageHash: o.messageHash } : {}),
    },
    legs: [
      // Asset up, contra down. EXTERNAL_WORLD has no floor, so it simply goes
      // more negative — its magnitude is our custody on that chain.
      { accountId: pendingAcct, direction: "DEBIT", amountMicroUsd: microUsd },
      { accountId: externalAcct, direction: "CREDIT", amountMicroUsd: microUsd },
    ],
  });

  if (result.status === "insufficient_funds") {
    // Impossible for a deposit: the only floored leg is a DEBIT, which raises
    // a balance. If this ever fires, the accounts are misconfigured — fail
    // loudly rather than silently dropping a real deposit.
    throw new Error(
      `ledger: deposit credit hit a floor on ${result.accountId} — check hasFloor on EXTERNAL_WORLD`
    );
  }
  if (result.status === "duplicate") {
    return { status: "already-credited", transferId: result.transferId };
  }
  return { status: "credited", transferId: result.transferId, microUsd };
}

/**
 * Sigma's fee on a sale, out of the dollars that sale brought.
 *
 * A purchase sets its fee aside before anybody signs. A sale has nothing to set
 * it aside from until its dollars arrive, so the fee is taken in the transfer
 * that makes them spendable. Whoever posts that one, the deposit watcher or the
 * request that closed the sale, takes the same fee, and it is taken once.
 *
 * ── A SALE IS KNOWN BY ITS BYTES, NOT BY WHAT AN ORDER SAYS HAPPENED TO IT ──
 * Every order holds the hash of the one transaction built for it from before
 * anybody could sign that, and the credit holds the hash of the transaction it
 * came from. So the watcher can be first and the order may not even know that it
 * landed. Going by a reported signature, an arrival finalized too early paid
 * nothing, and a second order that named the same signature paid in its place.
 *
 * It is the fee the user was shown, and never more than what arrived. A plain
 * deposit, or dollars a rail returned, pays nothing.
 *
 * ── AND NOTHING IS TAKEN TWICE ──
 * Where the sale's own transaction has paid it already (feeLeg.ts), what arrived is
 * what was left after it. `feeMicroUsd` is then 0, and `collected` is the fee, which
 * only has to be written down.
 */
async function saleFeeOn(
  userId: string,
  messageHash: unknown,
  microUsd: bigint
): Promise<{ intentId: string; feeMicroUsd: bigint; collected: bigint } | null> {
  if (typeof messageHash !== "string") return null;
  const order = await prisma.crossChainIntent.findFirst({
    where: { userId, builtMessageHash: messageHash },
    select: {
      id: true,
      feeMicroUsd: true,
      quote: true,
      sellCaip2: true,
      sellToken: true,
      buyCaip2: true,
      buyToken: true,
    },
  });
  if (!order || order.feeMicroUsd <= 0n || orderSide(order) !== "sell") return null;
  const collected = collectedFee(order);
  return {
    intentId: order.id,
    feeMicroUsd: collected > 0n ? 0n : order.feeMicroUsd < microUsd ? order.feeMicroUsd : microUsd,
    collected,
  };
}

/**
 * Promote a finalized deposit from USER_PENDING to USER_AVAILABLE.
 *
 * Idempotent on its own key. The `held` early-return below is the circuit
 * breaker described on creditDepositPending: isFastWithdraw() is true for every
 * chain today, so it fires for none of them, and it exists so that flipping one
 * chain back to false immediately stops promoting its deposits to spendable.
 */
export async function finalizeDeposit(
  o: DepositObservation
): Promise<PostResult | { status: "held"; reason: string }> {
  if (!isFastWithdraw(o.chain)) {
    return {
      status: "held",
      reason:
        "Robinhood Chain value stays in USER_PENDING: the canonical L1 exit " +
        "is a 7-day fraud-proof challenge period, so it cannot back " +
        "cross-chain spending.",
    };
  }

  const asset = assetFor(o.chain);
  const microUsd = rawToMicroUsd(o.rawAmount, asset.decimals);
  if (microUsd <= 0n) return { status: "duplicate", transferId: "dust" };

  const naturalKey = depositNaturalKey(o);
  const finKey = `fin:${naturalKey}`;

  // Promote only what is actually live — never promote a reversed credit.
  const live = await prisma.ledgerTransfer.findFirst({
    where: { naturalKey, status: "POSTED", kind: "DEPOSIT_PENDING" },
    select: { attempt: true, metadata: true },
    orderBy: { attempt: "desc" },
  });
  if (!live) {
    throw new Error(
      `ledger: cannot finalize ${naturalKey} — no live pending credit`
    );
  }

  // Already promoted? Then there is nothing to do.
  const finPrior = await prisma.ledgerTransfer.findMany({
    where: { naturalKey: finKey },
    select: { id: true, status: true, attempt: true },
    orderBy: { attempt: "desc" },
  });
  const finLive = finPrior.find((f) => f.status === "POSTED");
  if (finLive) return { status: "duplicate", transferId: finLive.id };

  // The finalize attempt is derived from PRIOR FINALIZES, not from the pending
  // credit's attempt. Deriving it from the pending attempt meant that reversing
  // ONLY the finalize (leaving the pending credit live) produced a re-post under
  // the same key, which postTransfer swallowed as `duplicate` — the promotion
  // silently never happened and the money stayed unspendable forever.
  const finAttempt = finPrior.length === 0 ? 0 : (finPrior[0]?.attempt ?? 0) + 1;

  const { messageHash } = (live.metadata ?? {}) as { messageHash?: unknown };
  const sale = await saleFeeOn(o.userId, messageHash, microUsd);
  const fee = sale?.feeMicroUsd ?? 0n;
  const [pendingAcct, availableAcct] = await Promise.all([
    userAccount(o.userId, "USER_PENDING", o.chain),
    userAccount(o.userId, "USER_AVAILABLE"),
  ]);

  const legs: TransferLeg[] = [
    { accountId: pendingAcct, direction: "CREDIT", amountMicroUsd: microUsd },
  ];
  if (microUsd > fee) {
    legs.push({ accountId: availableAcct, direction: "DEBIT", amountMicroUsd: microUsd - fee });
  }
  if (sale && fee > 0n) {
    legs.push({
      accountId: await platformFeeAccount(sale.intentId),
      direction: "DEBIT",
      amountMicroUsd: fee,
    });
  }
  if (sale && sale.collected > 0n) {
    // Earned and collected in one line, as an order's own release has it
    // (settlement.ts): nothing of it is in this user's wallet any more.
    const accountId = await platformFeeAccount(sale.intentId);
    legs.push(
      { accountId, direction: "DEBIT", amountMicroUsd: sale.collected },
      { accountId, direction: "CREDIT", amountMicroUsd: sale.collected }
    );
  }

  return postTransfer({
    kind: "DEPOSIT_FINALIZE",
    naturalKey: finKey,
    attempt: finAttempt,
    idempotencyKey: `${finKey}#${finAttempt}`,
    metadata: {
      chain: o.chain,
      asset: asset.symbol,
      ...(sale
        ? {
            intentId: sale.intentId,
            feeMicroUsd: fee.toString(),
            ...(sale.collected > 0n ? { feeCollectedMicroUsd: sale.collected.toString() } : {}),
          }
        : {}),
    },
    legs,
  });
}

/**
 * A reversal the ledger REFUSED because the money is already gone.
 *
 * Distinct from every other failure reverseDeposit can produce — a dropped
 * connection, a serialization failure, a timeout — because it is PERMANENT for
 * as long as the balance stays spent: retrying it this tick or next tick posts
 * the same rejected transfer. Callers use that distinction to finish a reorg
 * sweep instead of abandoning it at the first un-clawable row, WITHOUT
 * swallowing anything else. See reverseFromBlock in
 * scripts/usdc-deposit-watcher.ts.
 *
 * It is not a licence to proceed as though the reorg were handled: postTransfer
 * wrote nothing, so the credit is still POSTED, the user still has the money,
 * and the shortfall is real.
 */
export class DepositReversalShortfallError extends Error {
  readonly naturalKey: string;
  readonly accountId: string;
  constructor(naturalKey: string, accountId: string, message: string) {
    super(message);
    this.name = "DepositReversalShortfallError";
    this.naturalKey = naturalKey;
    this.accountId = accountId;
  }
}

/**
 * Undo a deposit that a reorg removed from the canonical chain.
 *
 * Reverses the FINALIZE first, then the PENDING credit. Order matters: undoing
 * the pending credit alone would drive USER_PENDING negative (it is floored, so
 * the transfer would be rejected) while USER_AVAILABLE still held the promoted
 * funds — the user would keep spendable money for a deposit that never happened.
 */
export async function reverseDeposit(
  o: DepositRef,
  reason: string
): Promise<{ reversed: string[] }> {
  const naturalKey = depositNaturalKey(o);
  const finKey = `fin:${naturalKey}`;

  const pending = await prisma.ledgerTransfer.findFirst({
    where: { naturalKey, status: "POSTED", kind: "DEPOSIT_PENDING" },
    include: { entries: true },
    orderBy: { attempt: "desc" },
  });
  if (!pending) return { reversed: [] };

  const finalize = await prisma.ledgerTransfer.findFirst({
    where: { naturalKey: finKey, status: "POSTED" },
    include: { entries: true },
    orderBy: { attempt: "desc" },
  });

  // ── ONE TRANSFER, NOT TWO ──
  // An earlier version called reverseTransfer() twice — once for the finalize,
  // once for the pending credit — and ignored both return values. Two problems,
  // both severe:
  //
  //  1. postTransfer RETURNS {status:"insufficient_funds"} rather than throwing,
  //     so a clawback rejected by the floor guard (the user already spent the
  //     money) was reported as a completed reversal.
  //  2. The two reversals were separate transactions. The first could fail and
  //     the second succeed, and because USER_PENDING was then a single un-scoped
  //     bucket, the pending clawback could satisfy itself out of value held for
  //     a DIFFERENT chain — silently confiscating a user's Robinhood balance to
  //     paper over a Base reorg, with the global trial balance still at zero so
  //     nothing alarmed.
  //
  // Netting both into ONE balanced transfer makes it all-or-nothing: if the
  // user has already spent the funds, the whole reversal is rejected and the
  // caller must handle a real shortfall rather than silently inventing one.
  const net = new Map<string, bigint>();
  const add = (accountId: string, delta: bigint) =>
    net.set(accountId, (net.get(accountId) ?? 0n) + delta);

  for (const src of [pending, finalize]) {
    if (!src) continue;
    for (const e of src.entries) {
      // Mirror the original: a DEBIT is undone by a CREDIT.
      add(e.accountId, e.direction === "DEBIT" ? -e.amountMicroUsd : e.amountMicroUsd);
    }
  }

  const legs = [...net.entries()]
    .filter(([, delta]) => delta !== 0n)
    .map(([accountId, delta]) => ({
      accountId,
      direction: delta > 0n ? ("DEBIT" as const) : ("CREDIT" as const),
      amountMicroUsd: delta > 0n ? delta : -delta,
    }));

  // Both legs cancelling entirely would mean there is nothing to undo.
  if (legs.length === 0) return { reversed: [] };

  const marked = [pending.id, ...(finalize ? [finalize.id] : [])];

  const result = await postTransfer({
    kind: "DEPOSIT_REVERSAL",
    naturalKey: null,
    // Keyed on the TRANSFER ids, never on the deposit's natural key — the
    // re-credit after a reorg uses `<naturalKey>#<attempt+1>` and must not
    // collide with this. See the file header.
    idempotencyKey: `rev:${pending.id}`,
    reversalOfId: pending.id,
    markReversed: marked,
    metadata: { reason, chain: o.chain, txId: o.txId, index: o.index },
    legs,
  });

  if (result.status === "insufficient_funds") {
    // The user has already spent funds this reversal needs to claw back. This
    // is a genuine shortfall and the platform is carrying it — it must page a
    // human, not be swallowed. Typed rather than a bare Error so the reorg
    // sweep can tell THIS (permanent until the balance is settled) apart from a
    // transport failure it should retry; the message is unchanged.
    throw new DepositReversalShortfallError(
      naturalKey,
      result.accountId,
      `ledger: cannot reverse ${naturalKey} — account ${result.accountId} ` +
        `would go negative. The user has already spent reorged-away funds; ` +
        `this is a real loss and needs manual settlement. Reason: ${reason}`
    );
  }

  return { reversed: result.status === "duplicate" ? [] : marked };
}
