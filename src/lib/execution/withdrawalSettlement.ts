// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/intent-watcher.ts, same as settlement.ts.

// Ledger wiring for withdrawals: lock → (settle | release).
//
// ── WHAT A WITHDRAWAL IS, IN LEDGER TERMS ──
// The USD balance is a claim on stablecoin custody, and custody here is the
// user's OWN embedded wallet. A withdrawal moves that stablecoin to an address
// they name, so the claim and the custody must fall together:
//
//   USER_AVAILABLE → USER_LOCKED     (lock, before it can leave: see
//                                     lockForWithdrawal for which moment that is)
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
//  2. The ledger post happens ONLY IF a guarded state flip won, and the two are
//     ONE transaction. A rowcount of 0 means another writer resolved this
//     withdrawal and we post nothing. They used to be two, and a process that
//     died in between left a closed row whose dollars stayed reserved for good:
//     no sweep looks at a closed row. That mattered little while one long-lived
//     watcher did it. A request does it too now, and one can be cut off anywhere.
//
//  3. NO RELEASE WITHOUT PROOF THE TRANSFER IS DEAD. The lock is only returned
//     once the chain says the authored transfer cannot land and did not already
//     land. That gate lives in releaseWithdrawal() — see its docblock for why it
//     stands there and not in the callers.
//
// The keys are namespaced `wlock:`/`wunlock:` rather than reusing `lock:`/
// `unlock:` — cuid()s do not collide across tables in practice, but a shared
// prefix would make a collision silently consume the other table's lock rather
// than fail loudly, and that is not a risk worth carrying for a shorter string.

import { PrismaClient, type Prisma, type Withdrawal, type WithdrawalState } from "@prisma/client";
import { prisma as sharedPrisma } from "@/lib/prisma";
import { postTransfer, type PostResult } from "@/lib/ledger/postTransfer";
import { externalWorldAccount, userAccount } from "@/lib/ledger/accounts";
import { microUsdToRaw } from "@/lib/ledger/assets";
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

/* ───────────────────────── how much it moves ───────────────────────────── */

/**
 * What stands in `Withdrawal.amountRaw`: the amount in the asset's own smallest unit. Where that
 * is too much for the column's 64 bits it is `amountMicroUsd` instead. BNB's dollars have
 * 18 decimals, so there that is anything from $9.23.
 *
 * So it is no number to compare anything with. That is rawAmountOf's.
 */
export function amountRawToStore(amountMicroUsd: bigint, decimals: number): bigint {
  const raw = microUsdToRaw(amountMicroUsd, decimals);
  return raw < 2n ** 63n ? raw : amountMicroUsd;
}

/** ERC20 `transfer(address,uint256)`, whole. */
const TRANSFER_CALL = /^0xa9059cbb[0-9a-f]{64}([0-9a-f]{64})$/i;

/**
 * How much a cash-out moves, in the asset's own smallest unit: on EVM what its calldata says,
 * for those are the bytes that are signed.
 *
 * Null: that is not the dollars the row stands for. Nothing of it may be signed then, and
 * nobody can say which transfer is its own.
 */
export function rawAmountOf(w: Pick<Withdrawal, "caip2" | "payload" | "amountRaw" | "amountMicroUsd" | "decimals">): bigint | null {
  let raw = w.amountRaw;
  if (w.payload && !w.caip2.startsWith("solana:")) {
    const moves = TRANSFER_CALL.exec(String((JSON.parse(w.payload) as { data?: unknown }).data));
    if (!moves) return null;
    raw = BigInt(`0x${moves[1]}`);
  }
  return raw === microUsdToRaw(w.amountMicroUsd, w.decimals) ? raw : null;
}

export const withdrawalLockKey = (id: string) => `wlock:${id}`;
/** ONE key for every release outcome. See the header. */
export const withdrawalUnlockKey = (id: string) => `wunlock:${id}`;

/** Another cash-out of the same person's, as far as it concerns this one. */
export type Twin = { id: string; txId: string | null; state: WithdrawalState; terminalAt: Date | null };

export type LockOutcome =
  | { ok: true; transferId: string }
  | { ok: false; reason: "INSUFFICIENT_BALANCE" }
  /** It was closed before its dollars could be reserved. Nothing was. */
  | { ok: false; reason: "WITHDRAWAL_CLOSED" }
  /** The same money is going to the same place already, as `as`. Nothing was
   *  reserved for this one, and it must not be sent. */
  | { ok: false; reason: "ALREADY_ON_ITS_WAY"; as: Twin };

/** Thrown inside a ledger transaction when the withdrawal has already left the
 *  state the write was for, so the transaction rolls back. Never leaks. */
class MovedOn extends Error {
  constructor(id: string) {
    super(`withdrawal settlement: ${id} has already moved on`);
    this.name = "MovedOn";
  }
}

/** Thrown the same way when another one is already sending this, or has been booked on
 *  this very transfer. Never leaks. */
class HasTwin extends Error {
  constructor(readonly as: Twin) {
    super(`withdrawal settlement: ${as.id} is the same`);
    this.name = "HasTwin";
  }
}

const SEEN = { id: true, txId: true, state: true, terminalAt: true } as const;

/**
 * One at a time for one person, until this transaction ends.
 *
 * Both looks at somebody's other cash-outs start with it. Without it two of them at the
 * same moment would both look, both find nobody, and both go on. It is the
 * transaction-scoped kind: the pooled DATABASE_URL gives a session lock to whoever gets
 * the connection next.
 */
const oneAtATime = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-out:${userId}`}))`;

/** The signed transaction: its own id, known from its bytes, and the bytes. */
export type HandedIn = {
  txId: string;
  payload?: string;
  /** Somebody else has sent it already, and we are only being told. It is written
   *  down whatever else is on its way: its money may be out. */
  outAlready?: boolean;
  /** It has arrived. An older server sent it, and wrote down only that, because it took the
   *  dollars for reserved. */
  unreserved?: boolean;
  /** When it was slid, where that is known to be before it was built. */
  since?: Date;
};

/** What a cash-out sends, and where: two that agree in this are the same wish. */
export type Wish = {
  userId: string;
  caip2: string;
  asset: string;
  destination: string;
  amountMicroUsd: bigint;
};

/** A slide made again a day later is a new wish, whatever became of the first. */
const ONE_WISH_MS = 24 * 60 * 60_000;

/**
 * The same wish as one that was made at `since`: one that is not over yet, or that arrived
 * after that, because whoever made this one had not seen it arrive.
 *
 * Dollars reserved for one that still says SIGNING were reserved because Privy or an
 * older page sends it, on an EVM network, and only then tells us. On Solana nobody but
 * us sends anything, and a row that waits for its signature has sent nothing.
 */
export const sameWish = (w: Wish, since: Date): Prisma.WithdrawalWhereInput => ({
  userId: w.userId,
  caip2: w.caip2,
  asset: w.asset,
  destination: w.destination,
  amountMicroUsd: w.amountMicroUsd,
  createdAt: { gt: new Date(since.getTime() - ONE_WISH_MS) },
  OR: [
    { state: "SUBMITTED" },
    ...(w.caip2.startsWith("solana:") ? [] : [{ state: "SIGNING" as const, lockTransferId: { not: null } }]),
    { state: "CONFIRMED", terminalAt: { gt: since } },
  ],
});

/**
 * Is another cash-out of theirs already sending this?
 *
 * A slide whose answer got lost is made again, on this device or on the next one,
 * and nothing in the transactions tells a second try from a second payment. So
 * while one is on its way, the same amount to the same address IS that one, and so is
 * one that has arrived since this one was slid. Once it has arrived, the same again is
 * a new wish.
 *
 * And two built on one Solana blockhash are one transaction under one signature,
 * which may only ever be booked once.
 *
 * Only their own rows count. A hash that is merely reported (`outAlready`) is
 * nobody's until the chain has been asked, so a stranger's row that names this one
 * says nothing, and neither does one of theirs that sends something else.
 */
async function alone(
  tx: Prisma.TransactionClient,
  w: Wish & { id: string; createdAt: Date },
  sent?: HandedIn
) {
  await oneAtATime(tx, w.userId);
  const same = { caip2: w.caip2, asset: w.asset, destination: w.destination, amountMicroUsd: w.amountMicroUsd };
  const txId = sent && { equals: sent.txId, mode: "insensitive" as const };
  const twin = await tx.withdrawal.findFirst({
    where: {
      id: { not: w.id },
      userId: w.userId,
      OR: [
        ...(txId ? [{ state: "CONFIRMED" as const, txId }] : []),
        ...(sent?.outAlready
          ? [{ state: "SUBMITTED" as const, ...same, txId }]
          : [sameWish(w, sent?.since ?? w.createdAt)]),
      ],
    },
    select: SEEN,
  });
  if (twin) throw new HasTwin(twin);
}

/** One transfer pays for one cash-out. Two of the same amount to the same address look
 *  alike on chain, so the second to be booked on a transfer finds it taken. */
async function notBookedYet(tx: Prisma.TransactionClient, w: { id: string; userId: string }, txId: string) {
  await oneAtATime(tx, w.userId);
  const other = await tx.withdrawal.findFirst({
    where: { id: { not: w.id }, userId: w.userId, state: "CONFIRMED", txId: { equals: txId, mode: "insensitive" } },
    select: SEEN,
  });
  if (other) throw new HasTwin(other);
}

/**
 * Reserve the balance before the transfer can leave.
 *
 * The balance READ in the prepare route is advisory — two concurrent
 * withdrawals both pass it. This is the enforcement: an atomic transfer whose
 * floor guard rejects the second of two overlapping withdrawals against the
 * same dollars.
 *
 * ── WHEN ──
 * Where the server is the one that broadcasts, `sent` is the transaction the user
 * has just signed, and its dollars are reserved in the step that makes the row
 * SUBMITTED under that transaction's id. That commits BEFORE anything goes out, so
 * one withdrawal can send one transaction and no other, and what became of it can be
 * read from the chain whatever happens to this process. Until then it reserves
 * nothing, and one that is never signed holds nobody's dollars.
 *
 * Without `sent` it is the reservation at build time, for a transfer that somebody
 * else broadcasts and only then tells us about (Privy, when it pays the network, and
 * pages from before 2027).
 *
 * NOTE the amount locked is `amountMicroUsd`, the ledger's own unit. What the transfer
 * moves is rawAmountOf's, and has to be the same dollars before anything is signed.
 */
export async function lockForWithdrawal(
  w: Wish & { id: string; createdAt: Date },
  sent?: HandedIn,
  db: Db = sharedPrisma
): Promise<LockOutcome> {
  const goesOut = sent
    ? { state: "SUBMITTED" as const, txId: sent.txId, ...(sent.payload ? { payload: sent.payload } : {}) }
    : {};
  const [available, locked] = await Promise.all([
    userAccount(w.userId, "USER_AVAILABLE"),
    userAccount(w.userId, "USER_LOCKED"),
  ]);

  // Only one that still waits for its signature may take dollars, or one that is on its way
  // without any. If it was closed in the meantime, nothing would ever give them back.
  //
  // The column is a mirror for convenience. NOTHING may treat it as the existence test
  // for the lock — see withdrawalLockExists().
  const takeIt = async (tx: Prisma.TransactionClient, transferId: string) => {
    if (sent?.unreserved) await notBookedYet(tx, w, sent.txId);
    // An older page's on Solana is looked at when it is handed in: nothing is sent before.
    else if (sent || !w.caip2.startsWith("solana:")) await alone(tx, w, sent);
    const waiting = await tx.withdrawal.updateMany({
      where: { id: w.id, state: sent?.unreserved ? "SUBMITTED" : "SIGNING" },
      data: { lockTransferId: transferId, ...goesOut },
    });
    if (waiting.count === 0) throw new MovedOn(w.id);
  };

  let res: PostResult;
  try {
    res = await postTransfer({
      kind: "WITHDRAWAL_LOCK",
      naturalKey: `withdrawal:${w.id}`,
      idempotencyKey: withdrawalLockKey(w.id),
      metadata: { withdrawalId: w.id },
      legs: [
        { accountId: available, direction: "CREDIT", amountMicroUsd: w.amountMicroUsd },
        { accountId: locked, direction: "DEBIT", amountMicroUsd: w.amountMicroUsd },
      ],
      alongside: takeIt,
    });
    if (res.status === "duplicate") {
      // Reserved before, under this same key: at build time, or by an earlier try. Only
      // the row can be behind.
      const { transferId } = res;
      await db.$transaction((tx) => takeIt(tx, transferId));
    }
  } catch (e) {
    if (e instanceof MovedOn) return { ok: false, reason: "WITHDRAWAL_CLOSED" };
    if (e instanceof HasTwin) return { ok: false, reason: "ALREADY_ON_ITS_WAY", as: e.as };
    throw e;
  }

  if (res.status === "insufficient_funds") {
    return { ok: false, reason: "INSUFFICIENT_BALANCE" };
  }
  return { ok: true, transferId: res.transferId };
}

/**
 * Close one that waits for a signature and has nothing reserved. No proof is needed:
 * nobody's dollars are held by it, and what is handed in for it later is refused.
 *
 * False: it does hold dollars, or somebody was first. A lock that is taken between the
 * look and the flip writes itself on the row in its own transaction, so the flip
 * refuses a row that carries one.
 */
export async function closeUnreserved(
  id: string,
  toState: Extract<WithdrawalState, "EXPIRED" | "FAILED">,
  failureCode: string,
  db: Db = sharedPrisma
): Promise<boolean> {
  if (await withdrawalLockExists(id, db)) return false;
  const closed = await db.withdrawal.updateMany({
    where: { id, state: "SIGNING", lockTransferId: null },
    data: { state: toState, failureCode, terminalAt: new Date() },
  });
  return closed.count > 0;
}

/**
 * Is there a real, committed lock for this withdrawal?
 *
 * Reads the LEDGER, not `Withdrawal.lockTransferId`. The column is a
 * denormalised mirror. It commits with the lock now, but rows from before
 * 2026-12-30 wrote it in a second statement, so theirs can be null while the
 * money is very much committed — and a sweeper trusting the column would mark
 * the row terminal and strand the funds permanently.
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
  /** The transfer it was to be settled on is booked on `as`. Nothing was written. */
  | { ok: false; reason: "BOOKED_ON_ANOTHER"; as: Twin }
  /** The transfer can still land (or we cannot prove it cannot). Lock held. */
  | { ok: false; reason: "STILL_LANDABLE" }
  /** It left, and nobody's dollars are reserved for it, so it can't be booked like this. */
  | { ok: false; reason: "NOTHING_RESERVED" };

type ReleaseKind =
  /** The stablecoin left custody — the transfer confirmed on chain. */
  | "WITHDRAWAL_SETTLE"
  /** Nothing left custody. Give the balance back. */
  | "WITHDRAWAL_RELEASE";

/**
 * Resolve a withdrawal: flip its state and release the lock, in one transaction.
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
    /** Only while the row still says exactly this about the transaction. */
    asSeen?: string;
  },
  db: Db = sharedPrisma
): Promise<ResolveOutcome> {
  // chainOf() throws for a caip2 it cannot resolve. Asked first, a legacy or
  // removed chain is a refusal on an untouched row.
  const counterChain =
    args.kind === "WITHDRAWAL_SETTLE" ? chainOf(w) : null;

  /** The guarded flip. Zero rows: somebody else resolved it first. */
  const flip = (
    on: Pick<Prisma.TransactionClient, "withdrawal">,
    settleTransferId: string | null,
    unreserved?: { lockTransferId: null }
  ) =>
    on.withdrawal.updateMany({
      where: {
        id: w.id,
        state: { in: args.expect },
        ...(args.asSeen !== undefined ? { payload: args.asSeen } : {}),
        ...unreserved,
      },
      data: {
        state: args.toState,
        failureCode: args.failureCode ?? undefined,
        terminalAt: new Date(),
        ...(args.txId ? { txId: args.txId } : {}),
        ...(settleTransferId ? { settleTransferId } : {}),
      },
    });

  // ── NOTHING RESERVED, NOTHING TO RELEASE ──
  // Reached when the prepare route died between creating the row and taking the
  // lock. A lock can still be taken between this look and the flip. It writes
  // itself on the row in its own transaction, so the flip refuses a row that
  // carries one, and it is closed the other way, with its dollars.
  if (!(await withdrawalLockExists(w.id, db))) {
    // What has left comes off their balance, and never off nothing.
    if (args.kind === "WITHDRAWAL_SETTLE") return { ok: false, reason: "NOTHING_RESERVED" };
    const flipped = await flip(db, null, { lockTransferId: null });
    if (flipped.count > 0) return { ok: true, transferId: null };
    if (!(await withdrawalLockExists(w.id, db))) {
      return { ok: false, reason: "ALREADY_RESOLVED" };
    }
  }

  const locked = await userAccount(w.userId, "USER_LOCKED");
  const counter =
    counterChain !== null
      ? await externalWorldAccount(counterChain)
      : await userAccount(w.userId, "USER_AVAILABLE");

  let res: PostResult;
  try {
    res = await postTransfer({
      kind: args.kind,
      naturalKey: `withdrawal:${w.id}`,
      // ONE key for both outcomes. See the header.
      idempotencyKey: withdrawalUnlockKey(w.id),
      metadata: { withdrawalId: w.id, outcome: args.kind },
      legs: [
        { accountId: locked, direction: "CREDIT", amountMicroUsd: w.amountMicroUsd },
        { accountId: counter, direction: "DEBIT", amountMicroUsd: w.amountMicroUsd },
      ],
      alongside: async (tx, transferId) => {
        if (args.kind === "WITHDRAWAL_SETTLE" && args.txId) await notBookedYet(tx, w, args.txId);
        const flipped = await flip(tx, transferId);
        if (flipped.count === 0) throw new MovedOn(w.id);
      },
    });
  } catch (e) {
    if (e instanceof MovedOn) return { ok: false, reason: "ALREADY_RESOLVED" };
    if (e instanceof HasTwin) return { ok: false, reason: "BOOKED_ON_ANOTHER", as: e.as };
    throw e;
  }

  if (res.status === "insufficient_funds") {
    // A lock exists, so USER_LOCKED should hold this amount. Reaching here means
    // the aggregate has been drained by something else — a real accounting
    // fault, not a user-facing condition.
    throw new Error(
      `withdrawal settlement: ${w.id} has a lock but its ${args.kind} would ` +
        `take USER_LOCKED below zero. The lock ledger and the withdrawal ` +
        `states are out of sync; needs an operator.`
    );
  }
  if (res.status === "duplicate") {
    // The release is in the books already and only the row is behind: an
    // operator posted it by hand. The books are right, so the row follows them.
    const flipped = await flip(db, res.transferId);
    if (flipped.count === 0) return { ok: false, reason: "ALREADY_RESOLVED" };
  }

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
 * Can the transfer this withdrawal authored still land, as far as a caller knows that
 * has not asked the chain?
 *
 * TRUE (keep the lock) for every EVM row and for every Solana row that has a deadline
 * stamped, i.e. for every one a transaction was ever built for. There is no RPC call in
 * here. A false "still landable" makes somebody wait for the next look; a false "safe"
 * gives dollars back for a transfer that then confirms.
 *
 * EVM has no blockhash deadline, and a transfer that Privy or an older page sends is out
 * before we hear of it. Nothing cheap proves otherwise, so whoever releases one has asked
 * the chain first and says so with `provenDead`.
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

  // The height alone is no proof either. It says whether the bytes can land from now on,
  // and not whether they did, inside the window that has just closed. That takes a look
  // through the wallet's history (landedScan.ts), which is advanceWithdrawal.ts's.
  return true;
}

/**
 * Give the balance back for a withdrawal that never reached the chain.
 *
 * `toState` is a parameter because the caller knows why: a build nobody signed
 * is EXPIRED, a broadcast the network rejected is FAILED. Both must release.
 *
 * ── THE GATE STANDS HERE, NOT IN THE CALLERS ──
 * A release without proof gives dollars back for a transfer that may still arrive, and
 * it takes the row out of the states that are looked at again, so nothing would ever put
 * that right. In here no caller can leave the question out. Refusing is safe: the row
 * stays as it is, and the next look that can prove it releases it.
 */
export const releaseWithdrawal = async (
  w: WithdrawalRow,
  expect: WithdrawalState[],
  toState: Extract<WithdrawalState, "EXPIRED" | "FAILED">,
  failureCode: string,
  db?: Db,
  /** `provenDead` is set by a caller that has ALREADY proven on chain that
   *  nothing landed and nothing can (advanceWithdrawal.ts, and the submit route
   *  where the network turned the bytes away). `asSeen`: the proof holds only
   *  while nobody has sent those bytes again, which is written on the row before
   *  it is done. */
  opts?: { provenDead?: boolean; asSeen?: string }
): Promise<ResolveOutcome> => {
  if (!opts?.provenDead && (await withdrawalStillLandable(w))) {
    return { ok: false, reason: "STILL_LANDABLE" };
  }
  return resolveWithdrawal(
    w,
    { kind: "WITHDRAWAL_RELEASE", expect, toState, failureCode, asSeen: opts?.asSeen },
    db
  );
};
