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

// The ledger's only write path. Nothing else may INSERT a LedgerEntry or move
// a LedgerAccount balance.
//
// ── SIX RULES, EACH LEARNED THE HARD WAY ──
//
// 1. THROW, NEVER RETURN, TO ABORT.
//    A Prisma interactive `$transaction` COMMITS when the callback returns and
//    rolls back only when it THROWS. A `return { error }` inside the callback
//    commits every write made so far. That is how you debit a global budget and
//    then "decline" the operation, permanently.
//
// 2. THE FLOOR CHECK IS PART OF THE UPDATE, NOT A READ BEFORE IT.
//    `SELECT balance; if (ok) UPDATE` is a lost-update race: two concurrent
//    spends both read the old balance and both pass. The guarded UPDATE below
//    does check-and-decrement in ONE statement, and a rowcount of 0 IS the
//    rejection. (The repo's existing `greenDiamonds` column is exactly the
//    read-then-write pattern this replaces.)
//
// 3. LOCK ACCOUNTS IN A DETERMINISTIC ORDER.
//    Two transfers touching the same two accounts in opposite orders deadlock.
//    Legs are sorted by accountId before any UPDATE, so every transaction in
//    the system acquires row locks in the same sequence.
//
// 4. IDEMPOTENCY IS A UNIQUE INDEX, NOT A LOOKUP.
//    "Check if it exists, then insert" is the same race as rule 2. The unique
//    index on idempotencyKey means a concurrent double-credit is a P2002 the
//    database raises, not a race the application has to win.
//
// 5. A WRITE CONFLICT IS P2034.
//    Prisma 5.22 surfaces write conflicts and deadlocks in an interactive
//    transaction as PrismaClientKnownRequestError code "P2034" — NOT as a
//    SQLSTATE ("40001"/"40P01") in meta.code. Branching on the SQLSTATE means
//    the retry never fires.
//
// 6. NET THE LEGS PER ACCOUNT BEFORE CHECKING THE FLOOR.
//    Checking per leg makes the result depend on the order the caller listed
//    them. See the comment at the netting loop.
//
// CONNECTION NOTE: this runs on the POOLED `DATABASE_URL`. Do not "fix" it to
// use DIRECT_URL — that host is AAAA-only (IPv6) and Vercel has no IPv6 egress,
// so every request-path ledger write would fail in production.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type TransferLeg = {
  accountId: string;
  direction: "DEBIT" | "CREDIT";
  /** MUST be positive. Sign is carried by `direction`, never by the amount. */
  amountMicroUsd: bigint;
};

export type PostTransferInput = {
  kind: string;
  /** The real-world event, without a retry counter. See LedgerTransfer.naturalKey. */
  naturalKey?: string | null;
  attempt?: number;
  /** Globally unique. Conventionally `<naturalKey>#<attempt>`. */
  idempotencyKey: string;
  legs: TransferLeg[];
  metadata?: Prisma.InputJsonValue;
  /** Set only when this transfer reverses another. */
  reversalOfId?: string | null;
  /**
   * Transfer ids to flip to REVERSED **inside this same transaction**.
   *
   * This exists because the status is NOT merely an operator index, despite an
   * earlier comment here saying so: creditDepositPending's liveness test is
   * `prior.find(p => p.status === "POSTED")`. If the compensating entries commit
   * but the status flip does not, the reorged deposit still looks live and can
   * never be re-credited. Flipping it in a second transaction made that gap
   * reachable — and unrecoverable, because a re-drive returns `duplicate` and
   * skipped the flip entirely.
   */
  markReversed?: string[];
  /**
   * A write that must commit WITH these entries, or not at all.
   *
   * It runs inside the same transaction, once the transfer row exists (its id
   * is handed over) and before any balance moves. Throw to abort: by rule 1
   * the whole transfer rolls back, and the caller gets the error as thrown.
   *
   * WHY: an order's state flip and the transfer it stands for used to be two
   * transactions. A request killed between them left an order marked FILLED
   * whose dollars stayed in USER_LOCKED, and nothing ever selected it again.
   *
   * Not run when the key already exists. `duplicate` means nothing of this call
   * was written, this included, so the caller decides what is still missing.
   * Don't write a unique column in here: a clash on it would be read as a clash
   * on the idempotency key (see isUniqueViolation).
   */
  alongside?: (
    tx: Prisma.TransactionClient,
    transferId: string
  ) => Promise<void>;
};

export type PostResult =
  | { status: "posted"; transferId: string }
  /** The idempotency key already existed. Nothing was written. */
  | { status: "duplicate"; transferId: string }
  /** A floored account would have gone negative. Nothing was written. */
  | { status: "insufficient_funds"; accountId: string };

/** Signals rule 2's rejection across the transaction boundary so the callback
 *  THROWS (rule 1) and Postgres rolls back. Never leaks to callers. */
class InsufficientFunds extends Error {
  constructor(readonly accountId: string) {
    super(`ledger: insufficient funds in ${accountId}`);
    this.name = "InsufficientFunds";
  }
}

const MAX_WRITE_CONFLICT_RETRIES = 4;

function isWriteConflict(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034"
  );
}

function isUniqueViolation(e: unknown, field: string): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (e.code !== "P2002") return false;
  const t = e.meta?.target;
  if (Array.isArray(t)) return t.some((x) => String(x).includes(field));
  if (typeof t === "string") return t.includes(field);
  // Target unknown — assume it is ours rather than crashing a money path.
  return true;
}

/**
 * Apply a balanced set of entries atomically.
 *
 * Validates in-process before touching the database, because a malformed
 * transfer that reaches Postgres would be caught by the trigger in
 * prisma/sql/003-ledger.sql as a raw exception with a much worse message.
 */
export async function postTransfer(
  input: PostTransferInput
): Promise<PostResult> {
  if (input.legs.length < 2) {
    throw new Error("ledger: a transfer needs at least two legs");
  }

  let debits = 0n;
  let credits = 0n;
  for (const leg of input.legs) {
    if (leg.amountMicroUsd <= 0n) {
      throw new Error(
        "ledger: leg amounts must be positive; direction carries the sign"
      );
    }
    if (leg.direction === "DEBIT") debits += leg.amountMicroUsd;
    else credits += leg.amountMicroUsd;
  }
  if (debits !== credits) {
    throw new Error(
      `ledger: unbalanced transfer (debits ${debits} != credits ${credits})`
    );
  }

  // Rule 3 — deterministic lock order. Sorting a COPY: mutating the caller's
  // array would be a surprising side effect in a shared money helper.
  const legs = [...input.legs].sort((a, b) =>
    a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0
  );

  for (let attempt = 0; attempt <= MAX_WRITE_CONFLICT_RETRIES; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const transfer = await tx.ledgerTransfer.create({
            data: {
              kind: input.kind,
              naturalKey: input.naturalKey ?? null,
              attempt: input.attempt ?? 0,
              idempotencyKey: input.idempotencyKey,
              reversalOfId: input.reversalOfId ?? null,
              metadata: input.metadata,
            },
            select: { id: true },
          });

          await tx.ledgerEntry.createMany({
            data: legs.map((l) => ({
              transferId: transfer.id,
              accountId: l.accountId,
              direction: l.direction,
              amountMicroUsd: l.amountMicroUsd,
            })),
          });

          // Before the balances, so a caller whose order has already been
          // closed by somebody else rolls back without waiting on an account.
          if (input.alongside) await input.alongside(tx, transfer.id);

          // Rule 6 — NET the legs per account before applying.
          //
          // Applying the floor check per LEG makes the outcome depend on the
          // order the caller happened to list them: a transfer that both debits
          // and credits the same account by 100 against a balance of 0 succeeds
          // if the debit is applied first and is rejected if the credit is,
          // even though the net effect is zero either way. Netting first makes
          // the guard a statement about the transfer, not about leg ordering.
          const netByAccount = new Map<string, bigint>();
          for (const leg of legs) {
            const delta =
              leg.direction === "DEBIT"
                ? leg.amountMicroUsd
                : -leg.amountMicroUsd;
            netByAccount.set(
              leg.accountId,
              (netByAccount.get(leg.accountId) ?? 0n) + delta
            );
          }

          // Rule 2 + rule 3 — guarded atomic check-and-decrement, one account at
          // a time, in a deterministic (sorted) order.
          for (const accountId of [...netByAccount.keys()].sort()) {
            const delta = netByAccount.get(accountId)!;
            // A net-zero touch moves nothing; skip the row lock entirely.
            if (delta === 0n) continue;

            const updated = await tx.$executeRaw`
              UPDATE "LedgerAccount"
                 SET "balanceMicroUsd" = "balanceMicroUsd" + ${delta}::bigint,
                     "updatedAt" = NOW()
               WHERE "id" = ${accountId}
                 AND (
                   NOT "hasFloor"
                   OR "balanceMicroUsd" + ${delta}::bigint >= 0
                 );`;

            // Zero rows == the guard rejected it (or the account is missing).
            // Rule 1: throw so the whole transfer rolls back.
            if (updated === 0) throw new InsufficientFunds(accountId);
          }

          // Atomic with the entries above — see markReversed's docblock.
          if (input.markReversed?.length) {
            await tx.ledgerTransfer.updateMany({
              where: { id: { in: input.markReversed } },
              data: { status: "REVERSED" },
            });
          }

          return { status: "posted" as const, transferId: transfer.id };
        },
        {
          // READ COMMITTED is sufficient BECAUSE the balance move is a single
          // guarded UPDATE — Postgres re-evaluates the WHERE clause against the
          // committed row after blocking on the lock, so the floor check cannot
          // be defeated by a concurrent writer. SERIALIZABLE would add
          // 40001 aborts and retry cost for no additional safety here.
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          timeout: 10_000,
        }
      );
    } catch (e) {
      if (e instanceof InsufficientFunds) {
        return { status: "insufficient_funds", accountId: e.accountId };
      }

      if (isUniqueViolation(e, "idempotencyKey")) {
        // Rule 4 — someone already posted this exact event. Return THEIR
        // transfer id so the caller can link to it; nothing was written here.
        const existing = await prisma.ledgerTransfer.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
          select: { id: true },
        });
        if (existing) return { status: "duplicate", transferId: existing.id };
        // Unique violation but the row is gone: only possible if it was rolled
        // back between our failure and this read.
        //
        // ⚠️ THIS DOES NOT RETRY, AND THIS COMMENT USED TO SAY "fall through
        // and retry". There is no `continue` here. Control falls to
        // isWriteConflict() below, which is strictly `code === "P2034"` and so
        // is false for the P2002 we are holding, and the `throw e` at the end
        // of this catch rethrows.
        //
        // Rethrowing is the deliberate outcome, not an oversight: nothing was
        // written, the idempotency key still protects a re-drive, and the
        // caller gets a loud failure instead of a silent one. Do NOT "fix" this
        // by adding a `continue`. isUniqueViolation() returns true when
        // e.meta.target is UNKNOWN (see its last line), so a P2002 raised by
        // some OTHER unique index would re-enter the attempt loop, fail the
        // same way five times, and finally surface as "gave up after N write
        // conflicts" — an error message naming a cause that never happened.
      }

      if (isWriteConflict(e) && attempt < MAX_WRITE_CONFLICT_RETRIES) {
        // Exponential backoff with a deterministic jitter derived from the
        // idempotency key — Math.random() would make the retry pattern
        // untestable, and two retrying workers should not resonate.
        const jitter = input.idempotencyKey.charCodeAt(0) % 17;
        await new Promise((r) => setTimeout(r, 2 ** attempt * 25 + jitter));
        continue;
      }

      throw e;
    }
  }

  throw new Error(
    `ledger: gave up after ${MAX_WRITE_CONFLICT_RETRIES} write conflicts ` +
      `on ${input.idempotencyKey}`
  );
}

/**
 * Reverse a posted transfer by mirroring its entries.
 *
 * ⚠️ NO CALLERS (verified 2026-08-29, repo-wide grep). This is a DEAD export,
 * kept for its reasoning rather than because anything runs it. The reorg path
 * does not come through here: reverseDeposit in src/lib/ledger/deposits.ts nets
 * the finalize and the pending credit into ONE balanced transfer and calls
 * postTransfer directly — read its "ONE TRANSFER, NOT TWO" block for why two
 * separate reverseTransfer() calls were removed. scripts/reverse-undelivered-
 * withdrawal.ts also calls postTransfer directly. Editing this function changes
 * nothing that executes; change reverseDeposit, and keep this in step with it
 * or retire it deliberately.
 *
 * Append-only: the original entries are never touched.
 *
 * ⚠️ THE STATUS FLIP IS NOT "PURELY AN OPERATOR INDEX", WHICH IS WHAT THIS
 * DOCBLOCK USED TO SAY — and it is the one claim markReversed's docblock at the
 * top of this file exists to refute. creditDepositPending's liveness test is
 * `prior.find(p => p.status === "POSTED")`, so a reorged deposit whose
 * compensating entries committed WITHOUT the flip still reads as live and can
 * never be re-credited. That is why the flip is passed as `markReversed` below,
 * atomic with the entries, instead of being done in a second transaction.
 *
 * The reversal's idempotency key is derived from the ORIGINAL TRANSFER ID, not
 * from the natural key. That distinction is what lets a reorged-out deposit be
 * re-observed and re-credited later: the re-credit uses `<naturalKey>#<attempt+1>`,
 * a key nothing has claimed, so it is NOT deduplicated into a no-op. Keying the
 * reversal on the natural key instead would make the honest re-credit collide
 * with the reversal and silently destroy the user's money.
 */
export async function reverseTransfer(
  transferId: string,
  reason: string
): Promise<PostResult> {
  const original = await prisma.ledgerTransfer.findUnique({
    where: { id: transferId },
    include: { entries: true },
  });
  if (!original) throw new Error(`ledger: no transfer ${transferId}`);

  const existing = await prisma.ledgerTransfer.findUnique({
    where: { idempotencyKey: `rev:${transferId}` },
    select: { id: true },
  });
  if (existing) {
    // Already reversed. Repair the status if a previous run committed the
    // entries but not the flip — this is reachable in older data, and leaving
    // it unrepaired means the original still reads as live and can never be
    // re-credited.
    if (original.status !== "REVERSED") {
      await prisma.ledgerTransfer.update({
        where: { id: transferId },
        data: { status: "REVERSED" },
      });
    }
    return { status: "duplicate", transferId: existing.id };
  }

  return postTransfer({
    kind: `REVERSAL:${original.kind}`,
    // No naturalKey: a reversal is not an observation of a chain event, and
    // giving it one would make it compete with real observations.
    naturalKey: null,
    idempotencyKey: `rev:${transferId}`,
    reversalOfId: transferId,
    // Atomic with the compensating entries. See markReversed's docblock.
    markReversed: [transferId],
    metadata: { reason, reversedKind: original.kind },
    legs: original.entries.map((e) => ({
      accountId: e.accountId,
      // Mirror: every debit becomes a credit and vice versa.
      direction:
        e.direction === "DEBIT" ? ("CREDIT" as const) : ("DEBIT" as const),
      amountMicroUsd: e.amountMicroUsd,
    })),
  });
}
