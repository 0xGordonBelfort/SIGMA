// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/intent-watcher.ts. See src/lib/ledger/postTransfer.ts.

// Ledger wiring for cross-chain intents: lock → (settle | refund | abandon).
//
// ── WHAT THE LEDGER IS TRACKING ──
// The USD balance is a claim on stablecoin custody. A cross-chain buy SPENDS
// that claim: Solana USDC leaves the user's wallet and they receive a token on
// the destination chain, in their own wallet. That destination token is NOT a
// ledger balance — so a completed trade reduces both the user's balance and
// our custody, together, or the trial balance breaks.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE MUTEX IS THE INTENT'S STATE, NOT THE LEDGER BALANCE.
// ══════════════════════════════════════════════════════════════════════════
// An earlier version gave each outcome its own idempotency key — `settle:`,
// `refund:`, `abandon:`. Those keys do not exclude each other, and USER_LOCKED
// is ONE aggregate account per user (accounts.ts: caip2 ""), not per intent.
// So a double release did not trip the floor at all when the user had another
// intent open — it silently consumed the SIBLING intent's lock, and the damage
// surfaced later as an unrelated intent failing to settle.
//
// Two changes fix that class of bug rather than one instance of it:
//
//  1. EVERY release shares ONE key, `unlock:<intentId>`. Settle, refund and
//     abandon all credit USER_LOCKED by the same amount and differ only in
//     where the counter-leg goes, so at the ledger layer they are the same
//     event and only the first can post.
//
//  2. The ledger post happens ONLY IF a guarded state flip won. `resolve()`
//     does `updateMany({ where: { id, state: { in: expect } } })` first; a
//     rowcount of 0 means another writer already resolved this intent and we
//     must not post anything.
//
// Neither alone is sufficient: (1) without (2) lets two writers race to post
// the same key and one silently no-ops while believing it succeeded; (2)
// without (1) leaves the aggregate-account hole open to a code path that
// forgets to guard.

import { PrismaClient, type IntentState, type Prisma } from "@prisma/client";
import { prisma as sharedPrisma } from "@/lib/prisma";
import { postTransfer } from "@/lib/ledger/postTransfer";
import { externalWorldAccount, userAccount } from "@/lib/ledger/accounts";
import { rawToMicroUsd } from "@/lib/ledger/assets";
import { chainForCaip2, type SigmaChain } from "@/lib/wallets/chains";

type Db = PrismaClient | typeof sharedPrisma;

export type IntentRow = {
  id: string;
  userId: string;
  state: IntentState;
  sellCaip2: string;
  sellRaw: bigint;
  sellDecimals: number;
  lockTransferId: string | null;
  settleTransferId: string | null;
};

/** What actually leaves the user's wallet, in micro-USD. */
export function spentMicroUsd(intent: {
  sellRaw: bigint;
  sellDecimals: number;
}): bigint {
  return rawToMicroUsd(intent.sellRaw, intent.sellDecimals);
}

function sellChainOf(intent: { sellCaip2: string }): SigmaChain {
  const chain = chainForCaip2(intent.sellCaip2);
  if (!chain) {
    throw new Error(`settlement: unsupported sell chain ${intent.sellCaip2}`);
  }
  return chain;
}

/* ──────────────────────────────── lock ─────────────────────────────────── */

export type LockOutcome =
  | { ok: true; transferId: string }
  | { ok: false; reason: "INSUFFICIENT_BALANCE" };

/**
 * Reserve the user's balance before they sign.
 *
 * The balance READ in the quote route is advisory — two concurrent quotes both
 * pass it. This is the enforcement: an atomic transfer whose floor guard
 * rejects the second of two overlapping trades against the same dollars.
 */
export async function lockForIntent(
  intent: Pick<IntentRow, "id" | "userId" | "sellRaw" | "sellDecimals">,
  db: Db = sharedPrisma
): Promise<LockOutcome> {
  const amount = spentMicroUsd(intent);
  const [available, locked] = await Promise.all([
    userAccount(intent.userId, "USER_AVAILABLE"),
    userAccount(intent.userId, "USER_LOCKED"),
  ]);

  const res = await postTransfer({
    kind: "INTENT_LOCK",
    naturalKey: `intent:${intent.id}`,
    idempotencyKey: lockKey(intent.id),
    metadata: { intentId: intent.id },
    legs: [
      { accountId: available, direction: "CREDIT", amountMicroUsd: amount },
      { accountId: locked, direction: "DEBIT", amountMicroUsd: amount },
    ],
  });

  if (res.status === "insufficient_funds") {
    return { ok: false, reason: "INSUFFICIENT_BALANCE" };
  }

  // Denormalised for convenience only. NOTHING may treat this column as the
  // existence test for the lock — see lockExists(). If this write fails after
  // the transfer commits, the lock is still real and must still be releasable.
  await db.crossChainIntent
    .update({
      where: { id: intent.id },
      data: { lockTransferId: res.transferId },
    })
    .catch(() => {
      // Swallowed on purpose: the transfer is committed and authoritative.
      // A missing mirror is recoverable; throwing here would leave the caller
      // believing no lock was taken while the money is committed.
    });

  return { ok: true, transferId: res.transferId };
}

export const lockKey = (intentId: string) => `lock:${intentId}`;
/** ONE key for every release outcome. See the header. */
export const unlockKey = (intentId: string) => `unlock:${intentId}`;

/**
 * Is there a real, committed lock for this intent?
 *
 * Reads the LEDGER, not `CrossChainIntent.lockTransferId`. The column is a
 * denormalised mirror written in a second statement, so a crash between the
 * transfer commit and the mirror write leaves it null while the money is very
 * much committed. Trusting the column there caused the sweeper to skip the
 * release and mark the intent terminal, stranding the funds permanently.
 */
export async function lockExists(
  intentId: string,
  db: Db = sharedPrisma
): Promise<boolean> {
  const row = await db.ledgerTransfer.findUnique({
    where: { idempotencyKey: lockKey(intentId) },
    select: { id: true, status: true },
  });
  return !!row && row.status === "POSTED";
}

/* ─────────────────────────────── release ───────────────────────────────── */

export type ResolveOutcome =
  /** The state flip won and the ledger moved (or was already keyed). */
  | { ok: true; transferId: string | null }
  /** Another writer resolved this intent first. Nothing was posted. */
  | { ok: false; reason: "ALREADY_RESOLVED" };

type ReleaseKind =
  /** The stablecoin left custody — the trade executed. */
  | "INTENT_SETTLE"
  /** The stablecoin left custody but the user holds the wrong asset. */
  | "INTENT_STRAND"
  /** The rail returned the funds on the source chain. Nothing left custody. */
  | "INTENT_REFUND"
  /** Never submitted. Nothing left custody. */
  | "INTENT_ABANDON";

/** Does this outcome mean the money genuinely left our custody? */
function leftCustody(kind: ReleaseKind): boolean {
  return kind === "INTENT_SETTLE" || kind === "INTENT_STRAND";
}

/**
 * Atomically resolve an intent: flip its state, then release the lock.
 *
 * `expect` is the set of states this transition is legal from. If the row is
 * not in one of them, another writer got there first and NOTHING is posted —
 * that is what stops a sweeper and a submit handler both releasing the same
 * lock, and what stops a settle landing on an already-abandoned intent.
 */
export async function resolveIntent(
  intent: IntentRow,
  args: {
    kind: ReleaseKind;
    expect: IntentState[];
    toState: IntentState;
    failureCode?: string | null;
    extra?: Prisma.CrossChainIntentUpdateManyMutationInput;
  },
  db: Db = sharedPrisma
): Promise<ResolveOutcome> {
  // (1) Win the state flip, or stop.
  const flipped = await db.crossChainIntent.updateMany({
    where: { id: intent.id, state: { in: args.expect } },
    data: {
      state: args.toState,
      failureCode: args.failureCode ?? undefined,
      terminalAt: new Date(),
      ...(args.extra ?? {}),
    },
  });
  if (flipped.count === 0) return { ok: false, reason: "ALREADY_RESOLVED" };

  // (2) No lock was ever committed — nothing to release. Reached when the
  // quote route died between creating the row and posting the lock.
  if (!(await lockExists(intent.id, db))) {
    return { ok: true, transferId: null };
  }

  const amount = spentMicroUsd(intent);
  const locked = await userAccount(intent.userId, "USER_LOCKED");
  const counter = leftCustody(args.kind)
    ? await externalWorldAccount(sellChainOf(intent))
    : await userAccount(intent.userId, "USER_AVAILABLE");

  const res = await postTransfer({
    kind: args.kind,
    naturalKey: `intent:${intent.id}`,
    // ONE key for all four outcomes. See the header.
    idempotencyKey: unlockKey(intent.id),
    metadata: { intentId: intent.id, outcome: args.kind },
    legs: [
      { accountId: locked, direction: "CREDIT", amountMicroUsd: amount },
      { accountId: counter, direction: "DEBIT", amountMicroUsd: amount },
    ],
  });

  if (res.status === "insufficient_funds") {
    // We WON the state flip and a lock exists, so USER_LOCKED should hold this
    // amount. Reaching here means the aggregate has been drained by something
    // else — a real accounting fault, not a user-facing condition.
    throw new Error(
      `settlement: intent ${intent.id} won its ${args.kind} flip but ` +
        `USER_LOCKED would go negative. The lock ledger and the intent states ` +
        `are out of sync; needs an operator.`
    );
  }

  await db.crossChainIntent
    .update({
      where: { id: intent.id },
      data: { settleTransferId: res.transferId },
    })
    .catch(() => {});

  return { ok: true, transferId: res.transferId };
}

/* ─────────────────────── convenience wrappers ──────────────────────────── */

export const settleIntent = (i: IntentRow, expect: IntentState[], db?: Db) =>
  resolveIntent(i, { kind: "INTENT_SETTLE", expect, toState: "FILLED" }, db);

export const strandIntent = (
  i: IntentRow,
  expect: IntentState[],
  extra: Prisma.CrossChainIntentUpdateManyMutationInput,
  db?: Db
) =>
  resolveIntent(
    i,
    {
      kind: "INTENT_STRAND",
      expect,
      toState: "PARTIAL",
      failureCode: "DEST_EXECUTION_SHORTFALL",
      extra,
    },
    db
  );

export const refundIntent = (
  i: IntentRow,
  expect: IntentState[],
  failureCode: string,
  db?: Db
) =>
  resolveIntent(
    i,
    { kind: "INTENT_REFUND", expect, toState: "REFUNDED", failureCode },
    db
  );

/**
 * Release a lock for an intent that never reached the chain.
 *
 * `toState` is a parameter because the caller knows why: a quote nobody signed
 * is EXPIRED, a broadcast the network rejected is FAILED. Both must release.
 */
export const abandonIntent = (
  i: IntentRow,
  expect: IntentState[],
  toState: IntentState,
  failureCode: string,
  db?: Db
) =>
  resolveIntent(
    i,
    { kind: "INTENT_ABANDON", expect, toState, failureCode },
    db
  );
