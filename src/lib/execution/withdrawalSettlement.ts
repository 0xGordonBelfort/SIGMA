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
//  THE SAME THREE RULES AS settlement.ts, FOR THE SAME REASONS.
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
//  3. NO RELEASE WITHOUT PROOF THE TRANSFER IS DEAD. The lock is only returned
//     once the chain says the authored transfer cannot land and did not already
//     land. That gate lives in releaseWithdrawal() — see its docblock for the
//     user-triggerable double-spend it closes, and why putting it in the
//     callers instead does not work.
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
  /** Solana only: the height past which the built bytes can no longer land.
   *  Null on EVM, which has no blockhash deadline — see releaseWithdrawal. */
  lastValidBlockHeight: bigint | null;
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
  | { ok: false; reason: "ALREADY_RESOLVED" }
  /** The transfer can still land (or we cannot prove it cannot). Lock held. */
  | { ok: false; reason: "STILL_LANDABLE" };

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
  // ── (0) ANYTHING THAT CAN THROW RESOLVES BEFORE THE ROW IS TOUCHED ──
  // The flip commits on its own and the ledger post is a separate transaction,
  // so a throw in between leaves a TERMINAL row whose lock was never released:
  // USER_LOCKED holds the user's money forever, no query re-selects a terminal
  // row, trial balance stays 0 because the money is still on the books, and the
  // only trace is one console.error in the sidecar.
  //
  // chainOf() is written to throw for a caip2 it cannot resolve, and it used to
  // run AFTER the flip — the one instance of this that needs no timing at all,
  // just a legacy or removed chain on a row. Resolving it here turns that case
  // into a clean refusal with the row untouched and retryable. The transient
  // half of the window (a postTransfer write-conflict or timeout) cannot be
  // closed this way and is counted by checkStuckOperations instead.
  const counterChain =
    args.kind === "WITHDRAWAL_SETTLE" ? chainOf(w) : null;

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
    counterChain !== null
      ? await externalWorldAccount(counterChain)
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
 * Can the transfer this withdrawal authored still land?
 *
 * Returns TRUE (keep the lock) for every EVM row and for every Solana row that
 * has a deadline stamped — i.e. for everything a request handler can be holding
 * except a row for which no transaction was ever authored. There is no RPC call
 * left in here: the height comparison it used to make could not answer the
 * question that matters, so it was removed rather than kept as decoration.
 *
 * The cost of a false "still landable" is that the user waits for the sweeper;
 * the cost of a false "safe" is that the ledger hands the money back for a
 * transfer that then confirms.
 *
 * ── WHY EVERY EVM ROW IS "LANDABLE" HERE ──
 * EVM has no blockhash deadline, and Privy BROADCASTS before /submit is ever
 * called — so by the time any request-path caller wants to release, the
 * transfer may already be mined. Nothing cheap can prove otherwise. The only
 * caller that legitimately releases an EVM row is the sweeper, which pages the
 * Transfer logs for the built (asset, to, value, from) and only then concludes
 * absence; it says so with `provenDead`.
 */
export async function withdrawalStillLandable(
  w: Pick<WithdrawalRow, "caip2" | "lastValidBlockHeight">
): Promise<boolean> {
  if (!w.caip2.startsWith("solana:")) return true;
  const lvbh = w.lastValidBlockHeight;
  // No deadline stamped means no transaction was ever authored for this row,
  // so there are no signed bytes in anyone's hands and releasing is safe. This
  // is the ONLY case a request-path caller may release on Solana.
  if (lvbh === null || lvbh === undefined) return false;

  // ══════════════════════════════════════════════════════════════════════
  //  HEIGHT ALONE IS NOT PROOF. IT NEVER WAS.
  // ══════════════════════════════════════════════════════════════════════
  // This used to compare the chain head against lvbh and permit a release the
  // moment the blockhash died. That answers "can these bytes land FROM NOW
  // ON", which is not the question — the transfer may have landed INSIDE the
  // window that just closed, which is exactly the case landedScan.ts exists
  // for. The file header three screens up already stated the rule as "cannot
  // land AND DID NOT ALREADY LAND"; this function only ever implemented the
  // first half, so the header was a promise the code did not keep.
  //
  // Proving the second half needs a signature-history scan per wallet, which
  // belongs in the sweeper (it has the Connection, the batch context and the
  // budget), not in a request handler. So a request-path caller can no longer
  // release a Solana row that has a deadline stamped: it gets STILL_LANDABLE,
  // the row stays SIGNING, and advanceWithdrawals releases it once it has
  // scanned. Same shape the EVM branch already had, now uniform.
  //
  // Failure direction: the user waits for the sweeper (seconds after expiry)
  // instead of getting an instant release that can hand back money already
  // spent. The withdrawal UI already renders that case — it reports
  // balanceReleased:false and says the amount frees up shortly.
  return true;
}

/**
 * Give the balance back for a withdrawal that never reached the chain.
 *
 * `toState` is a parameter because the caller knows why: a build nobody signed
 * is EXPIRED, a broadcast the network rejected is FAILED. Both must release.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THE LANDABILITY GATE LIVES HERE, NOT IN THE CALLERS
 * ══════════════════════════════════════════════════════════════════════════
 * settlement.ts learned this on the intent side and withdrawals never got the
 * same treatment: `advanceWithdrawals` checked the chain before releasing, but
 * the gate lived only in the sweeper, so every other release path bypassed it —
 * and two of them are reachable by the user on demand:
 *
 *   1. POST /api/withdrawals            -> balance LOCKED, transfer authored
 *   2. EVM: Privy broadcasts it immediately and the transfer confirms
 *   3. wait out the 90s quote TTL (the attacker controls the clock)
 *   4. POST /api/withdrawals/:id/submit -> QUOTE_EXPIRED released the lock
 *   5. the USDC is gone AND the balance is whole again. Repeat.
 *
 * The Solana variant is BROADCAST_REJECTED: a transient rejection (a lagging
 * node, "Blockhash not found") is not proof the bytes are dead, and the user
 * still holds them.
 *
 * Relying on the sweeper as the backstop does not work either, and that is the
 * subtle half: releasing moves the row OUT of `SIGNING`, which is the only
 * state the sweeper selects. The bad release deletes its own safety net.
 *
 * So it is enforced here, where a release cannot happen without it. Refusing is
 * safe: the row stays SIGNING and the sweeper releases the lock the moment it
 * can prove the transfer is dead, so the user waits rather than loses the
 * protection.
 */
export const releaseWithdrawal = async (
  w: WithdrawalRow,
  expect: WithdrawalState[],
  toState: Extract<WithdrawalState, "EXPIRED" | "FAILED">,
  failureCode: string,
  db?: Db,
  /** Set by a caller that has ALREADY proven on chain that nothing landed —
   *  today only the sweeper (paged EVM Transfer logs, or a Solana history scan
   *  plus the height comparison). */
  opts?: { provenDead?: boolean }
): Promise<ResolveOutcome> => {
  if (!opts?.provenDead && (await withdrawalStillLandable(w))) {
    return { ok: false, reason: "STILL_LANDABLE" };
  }
  return resolveWithdrawal(
    w,
    { kind: "WITHDRAWAL_RELEASE", expect, toState, failureCode },
    db
  );
};
