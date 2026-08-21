// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/intent-watcher.ts, same as settlement.ts.

// Ledger wiring for withdrawals: lock → (settle | release).
//
// ── WHAT A WITHDRAWAL IS, IN LEDGER TERMS ──
// The USD balance is a claim on stablecoin custody, and custody here is the
// user's OWN embedded wallet. A withdrawal moves that stablecoin to an address
// they name, so the claim and the custody must fall together:
//
//   USER_AVAILABLE → USER_LOCKED     (lock, at build time)
//   USER_LOCKED    → EXTERNAL_WORLD  (settle, once the transfer confirms)
//
// or, if it never lands:
//
//   USER_LOCKED    → USER_AVAILABLE  (release)
//
// ══════════════════════════════════════════════════════════════════════════
//  THE SAME TWO RULES AS settlement.ts, FOR THE SAME REASONS.
// ══════════════════════════════════════════════════════════════════════════
// USER_LOCKED is ONE aggregate account per user, not one per withdrawal. So
// giving each outcome its own idempotency key would let a double release
// silently consume a SIBLING withdrawal's (or intent's) lock, surfacing later
// as an unrelated operation failing to settle. Therefore:
//
//  1. EVERY release shares ONE key, `wunlock:<id>`. Settle and release credit
//     USER_LOCKED by the same amount and differ only in the counter-leg, so at
//     the ledger layer they are the same event and only the first can post.
//
//  2. The ledger post happens ONLY IF a guarded state flip won. A rowcount of
//     0 means another writer resolved this withdrawal and we post nothing.
//
// The keys are namespaced `wlock:`/`wunlock:` rather than reusing `lock:`/
// `unlock:` — cuid()s do not collide across tables in practice, but a shared
// prefix would make a collision silently consume the other table's lock rather
// than fail loudly, and that is not a risk worth carrying for a shorter string.

import { PrismaClient, type WithdrawalState } from "@prisma/client";
import { prisma as sharedPrisma } from "@/lib/prisma";
import { postTransfer } from "@/lib/ledger/postTransfer";
import { externalWorldAccount, userAccount } from "@/lib/ledger/accounts";
import { chainForCaip2, type SigmaChain } from "@/lib/wallets/chains";

type Db = PrismaClient | typeof sharedPrisma;

export type WithdrawalRow = {
  id: string;
  userId: string;
  state: WithdrawalState;
  caip2: string;
  amountMicroUsd: bigint;
  lockTransferId: string | null;
  settleTransferId: string | null;
};

/** Throw rather than default. A withdrawal whose chain we cannot name must not
 *  quietly settle against some other chain's EXTERNAL_WORLD account — that
 *  would misattribute custody and hide the real shortfall from the
 *  per-chain reconciler. Mirrors sellChainOf() in settlement.ts. */
function chainOf(w: { caip2: string }): SigmaChain {
  const chain = chainForCaip2(w.caip2);
  if (!chain) {
    throw new Error(`withdrawal settlement: unsupported chain ${w.caip2}`);
  }
  return chain;
}

export const withdrawalLockKey = (id: string) => `wlock:${id}`;
/** ONE key for every release outcome. See the header. */
export const withdrawalUnlockKey = (id: string) => `wunlock:${id}`;

export type LockOutcome =
  | { ok: true; transferId: string }
  | { ok: false; reason: "INSUFFICIENT_BALANCE" };

/**
 * Reserve the balance before the user signs.
 *
 * The balance READ in the prepare route is advisory — two concurrent
 * withdrawals both pass it. This is the enforcement: an atomic transfer whose
 * floor guard rejects the second of two overlapping withdrawals against the
 * same dollars.
 *
 * NOTE the amount locked is `amountMicroUsd`, which for Solana USDC equals
 * amountRaw exactly (both 6dp). It is passed explicitly rather than derived so
 * that an 18-decimal exit later cannot silently reuse a 6dp assumption.
 */
export async function lockForWithdrawal(
  w: Pick<WithdrawalRow, "id" | "userId" | "amountMicroUsd">,
  db: Db = sharedPrisma
): Promise<LockOutcome> {
  const [available, locked] = await Promise.all([
    userAccount(w.userId, "USER_AVAILABLE"),
    userAccount(w.userId, "USER_LOCKED"),
  ]);

  const res = await postTransfer({
    kind: "WITHDRAWAL_LOCK",
    naturalKey: `withdrawal:${w.id}`,
    idempotencyKey: withdrawalLockKey(w.id),
    metadata: { withdrawalId: w.id },
    legs: [
      { accountId: available, direction: "CREDIT", amountMicroUsd: w.amountMicroUsd },
      { accountId: locked, direction: "DEBIT", amountMicroUsd: w.amountMicroUsd },
    ],
  });

  if (res.status === "insufficient_funds") {
    return { ok: false, reason: "INSUFFICIENT_BALANCE" };
  }

  // Denormalised for convenience only. NOTHING may treat this column as the
  // existence test for the lock — see withdrawalLockExists(). If this write
  // fails after the transfer commits, the lock is still real and must still be
  // releasable.
  await db.withdrawal
    .update({ where: { id: w.id }, data: { lockTransferId: res.transferId } })
    .catch(() => {});

  return { ok: true, transferId: res.transferId };
}

/**
 * Is there a real, committed lock for this withdrawal?
 *
 * Reads the LEDGER, not `Withdrawal.lockTransferId`. That column is a
 * denormalised mirror written in a second statement, so a crash between the
 * transfer commit and the mirror write leaves it null while the money is very
 * much committed — and a sweeper trusting the column would mark the row
 * terminal and strand the funds permanently.
 */
export async function withdrawalLockExists(
  id: string,
  db: Db = sharedPrisma
): Promise<boolean> {
  const row = await db.ledgerTransfer.findUnique({
    where: { idempotencyKey: withdrawalLockKey(id) },
    select: { id: true, status: true },
  });
  return !!row && row.status === "POSTED";
}

export type ResolveOutcome =
  | { ok: true; transferId: string | null }
  | { ok: false; reason: "ALREADY_RESOLVED" };

type ReleaseKind =
  /** The stablecoin left custody — the transfer confirmed on chain. */
  | "WITHDRAWAL_SETTLE"
  /** Nothing left custody. Give the balance back. */
  | "WITHDRAWAL_RELEASE";

/**
 * Atomically resolve a withdrawal: flip its state, then release the lock.
 *
 * `expect` is the set of states this transition is legal from. If the row is
 * not in one of them, another writer got there first and NOTHING is posted —
 * that is what stops the sweeper and the submit handler both releasing the
 * same lock.
 */
export async function resolveWithdrawal(
  w: WithdrawalRow,
  args: {
    kind: ReleaseKind;
    expect: WithdrawalState[];
    toState: WithdrawalState;
    failureCode?: string | null;
    txId?: string | null;
  },
  db: Db = sharedPrisma
): Promise<ResolveOutcome> {
  // (1) Win the state flip, or stop.
  const flipped = await db.withdrawal.updateMany({
    where: { id: w.id, state: { in: args.expect } },
    data: {
      state: args.toState,
      failureCode: args.failureCode ?? undefined,
      terminalAt: new Date(),
      ...(args.txId ? { txId: args.txId } : {}),
    },
  });
  if (flipped.count === 0) return { ok: false, reason: "ALREADY_RESOLVED" };

  // (2) No lock was ever committed — nothing to release. Reached when the
  // prepare route died between creating the row and posting the lock.
  if (!(await withdrawalLockExists(w.id, db))) {
    return { ok: true, transferId: null };
  }

  const locked = await userAccount(w.userId, "USER_LOCKED");
  const counter =
    args.kind === "WITHDRAWAL_SETTLE"
      ? await externalWorldAccount(chainOf(w))
      : await userAccount(w.userId, "USER_AVAILABLE");

  const res = await postTransfer({
    kind: args.kind,
    naturalKey: `withdrawal:${w.id}`,
    // ONE key for both outcomes. See the header.
    idempotencyKey: withdrawalUnlockKey(w.id),
    metadata: { withdrawalId: w.id, outcome: args.kind },
    legs: [
      { accountId: locked, direction: "CREDIT", amountMicroUsd: w.amountMicroUsd },
      { accountId: counter, direction: "DEBIT", amountMicroUsd: w.amountMicroUsd },
    ],
  });

  if (res.status === "insufficient_funds") {
    // We WON the state flip and a lock exists, so USER_LOCKED should hold this
    // amount. Reaching here means the aggregate has been drained by something
    // else — a real accounting fault, not a user-facing condition.
    throw new Error(
      `withdrawal settlement: ${w.id} won its ${args.kind} flip but ` +
        `USER_LOCKED would go negative. The lock ledger and the withdrawal ` +
        `states are out of sync; needs an operator.`
    );
  }

  await db.withdrawal
    .update({ where: { id: w.id }, data: { settleTransferId: res.transferId } })
    .catch(() => {});

  return { ok: true, transferId: res.transferId };
}

/* ─────────────────────── convenience wrappers ──────────────────────────── */

/** The transfer confirmed on chain. The dollars are gone, for real. */
export const settleWithdrawal = (
  w: WithdrawalRow,
  expect: WithdrawalState[],
  txId: string,
  db?: Db
) =>
  resolveWithdrawal(
    w,
    { kind: "WITHDRAWAL_SETTLE", expect, toState: "CONFIRMED", txId },
    db
  );

/**
 * Give the balance back for a withdrawal that never reached the chain.
 *
 * `toState` is a parameter because the caller knows why: a build nobody signed
 * is EXPIRED, a broadcast the network rejected is FAILED. Both must release.
 */
export const releaseWithdrawal = (
  w: WithdrawalRow,
  expect: WithdrawalState[],
  toState: Extract<WithdrawalState, "EXPIRED" | "FAILED">,
  failureCode: string,
  db?: Db
) =>
  resolveWithdrawal(
    w,
    { kind: "WITHDRAWAL_RELEASE", expect, toState, failureCode },
    db
  );
