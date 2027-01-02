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
//  2. The ledger post happens ONLY IF a guarded state flip wins. The flip is
//     `updateMany({ where: { id, state: { in: expect } } })`; a rowcount of 0
//     means another writer already resolved this intent, and nothing is posted.
//
// Neither alone is sufficient: (1) without (2) lets two writers race to post
// the same key and one silently no-ops while believing it succeeded; (2)
// without (1) leaves the aggregate-account hole open to a code path that
// forgets to guard.
//
// ── AND THE TWO ARE ONE TRANSACTION (2026-12-29) ──
// They used to be two. The flip committed first, so a process that died before
// the post left a terminal order whose dollars stayed in USER_LOCKED, and every
// sweep looks at open orders only. That mattered little while one long-lived
// watcher did the settling. Orders are settled by request handlers too now, and
// a request can be cut off anywhere. So the flip runs INSIDE the ledger
// transaction (postTransfer's `alongside`): both happen, or neither does.
//
// Taking the lock is guarded the same way, from the other side: a lock commits
// only while its order still waits for a signature, so an order that has just
// been closed can never pick one up afterwards.

import { PrismaClient, type IntentState, type Prisma } from "@prisma/client";
import { prisma as sharedPrisma } from "@/lib/prisma";
import { postTransfer, type PostResult } from "@/lib/ledger/postTransfer";
import {
  externalWorldAccount,
  platformFeeAccount,
  userAccount,
} from "@/lib/ledger/accounts";
import { rawToMicroUsd } from "@/lib/ledger/assets";
import { chainForCaip2, type SigmaChain } from "@/lib/wallets/chains";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { collectedFee } from "@/lib/execution/feeLeg";

type Db = PrismaClient | typeof sharedPrisma;

export type IntentRow = {
  /** Sigma's cross-chain fee for this order, micro-USD. 0 on legacy rows. */
  feeMicroUsd?: bigint | null;
  /** Says whether that fee left the wallet together with the order (feeLeg.ts).
   *  Required, so that no caller can leave it out and have a fee that is in the
   *  treasury booked as one that still sits in the user's wallet. */
  quote: unknown;
  id: string;
  userId: string;
  state: IntentState;
  sellCaip2: string;
  sellRaw: bigint;
  sellDecimals: number;
  lockTransferId: string | null;
  settleTransferId: string | null;
  /**
   * Solana: the last block height at which the BUILT transaction can still
   * land. Required by abandonIntent's release gate — see the docblock there,
   * and the much longer one on CrossChainIntent.lastValidBlockHeight.
   *
   * Optional because rows predating the field (and EVM intents, which have no
   * blockhash) carry null. `undefined` is treated as "unknown", which
   * stillLandable() resolves the same way as null: nothing to wait for.
   */
  lastValidBlockHeight?: bigint | null;
};

/** What actually leaves the user's wallet, in micro-USD. */
export function spentMicroUsd(intent: {
  sellRaw: bigint;
  sellDecimals: number;
}): bigint {
  return rawToMicroUsd(intent.sellRaw, intent.sellDecimals);
}

/** Sigma's fee on this order. Absent/null on rows written before the
 *  cross-chain tier existed, which must read as zero rather than throw. */
export function feeOf(intent: { feeMicroUsd?: bigint | null }): bigint {
  return intent.feeMicroUsd ?? 0n;
}

/** What the user must have reserved: the trade plus our fee. */
export function reservedMicroUsd(intent: {
  sellRaw: bigint;
  sellDecimals: number;
  feeMicroUsd?: bigint | null;
}): bigint {
  return spentMicroUsd(intent) + feeOf(intent);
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
  | { ok: false; reason: "INSUFFICIENT_BALANCE" }
  /** The order was closed before its dollars could be reserved. Nothing was. */
  | { ok: false; reason: "ORDER_CLOSED" };

/** Thrown inside a ledger transaction when the order has already left the state
 *  the write was for, so the transaction rolls back. Never leaks to callers. */
class OrderMovedOn extends Error {
  constructor(intentId: string) {
    super(`settlement: order ${intentId} has already moved on`);
    this.name = "OrderMovedOn";
  }
}

/**
 * Reserve the user's balance before they sign.
 *
 * The balance READ in the quote route is advisory — two concurrent quotes both
 * pass it. This is the enforcement: an atomic transfer whose floor guard
 * rejects the second of two overlapping trades against the same dollars.
 */
export async function lockForIntent(
  // feeMicroUsd is REQUIRED here, not picked from the optional IntentRow field.
  // It was optional for one revision and the caller simply did not pass it — the
  // lock reserved the notional alone, and settle would then have demanded
  // notional + fee from USER_LOCKED and thrown an accounting fault on every
  // cross-chain trade. A required parameter makes that a compile error.
  intent: Pick<IntentRow, "id" | "userId" | "sellRaw" | "sellDecimals"> & {
    feeMicroUsd: bigint;
  },
  db: Db = sharedPrisma
): Promise<LockOutcome> {
  const amount = reservedMicroUsd(intent);
  const [available, locked] = await Promise.all([
    userAccount(intent.userId, "USER_AVAILABLE"),
    userAccount(intent.userId, "USER_LOCKED"),
  ]);

  let res: PostResult;
  try {
    res = await postTransfer({
      kind: "INTENT_LOCK",
      naturalKey: `intent:${intent.id}`,
      idempotencyKey: lockKey(intent.id),
      metadata: { intentId: intent.id },
      // Reserve the FEE alongside the notional. Locking only the notional would
      // let a user commit every dollar they have and leave the fee unpayable at
      // settle — the fee is part of what the order costs them, so it is part of
      // what gets held.
      legs: [
        { accountId: available, direction: "CREDIT", amountMicroUsd: amount },
        { accountId: locked, direction: "DEBIT", amountMicroUsd: amount },
      ],
      // Only an order that still waits for its signature may take dollars. If
      // it was closed in the meantime, nothing would ever give them back.
      //
      // The column is a mirror for convenience. NOTHING may treat it as the
      // existence test for the lock — see lockExists().
      alongside: async (tx, transferId) => {
        const waiting = await tx.crossChainIntent.updateMany({
          where: { id: intent.id, state: "SIGNING" },
          data: { lockTransferId: transferId },
        });
        if (waiting.count === 0) throw new OrderMovedOn(intent.id);
      },
    });
  } catch (e) {
    if (e instanceof OrderMovedOn) return { ok: false, reason: "ORDER_CLOSED" };
    throw e;
  }

  if (res.status === "insufficient_funds") {
    return { ok: false, reason: "INSUFFICIENT_BALANCE" };
  }
  if (res.status === "duplicate") {
    // Locked before, under this same key. Only the mirror can be behind, and a
    // missing mirror is recoverable, so it must not look like a missing lock.
    await db.crossChainIntent
      .update({ where: { id: intent.id }, data: { lockTransferId: res.transferId } })
      .catch(() => {});
  }

  return { ok: true, transferId: res.transferId };
}

export const lockKey = (intentId: string) => `lock:${intentId}`;
/** ONE key for every release outcome. See the header. */
export const unlockKey = (intentId: string) => `unlock:${intentId}`;

/**
 * Is there a real, committed lock for this intent?
 *
 * Reads the LEDGER, not `CrossChainIntent.lockTransferId`. The column is a
 * denormalised mirror. It commits with the lock now, but rows from before
 * 2026-12-29 wrote it in a second statement, so theirs can be null while the
 * money is very much committed. Trusting the column there caused the sweeper to
 * skip the release and mark the intent terminal, stranding the funds.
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

/**
 * Close an order that has just been written down when another one already stands
 * for the very same bytes. True: it was, and nobody may sign it.
 *
 * An order is found on chain by its bytes, so one transaction would close both:
 * one purchase, paid for twice. What Sigma builds is made unique as it is built
 * (jupiter.ts). An order Jupiter pays for is Jupiter's to the last byte, and
 * nothing says that two of them for the same amount in the same moment differ.
 *
 * Asked once the row exists. Of two written at once at least one then finds the
 * other, which a look beforehand would not promise.
 */
export async function closeIfShared(
  order: { id: string; userId: string; builtMessageHash: string | null },
  db: Db = sharedPrisma
): Promise<boolean> {
  if (!order.builtMessageHash) return false;
  const other = await db.crossChainIntent.findFirst({
    where: { userId: order.userId, builtMessageHash: order.builtMessageHash, id: { not: order.id } },
    select: { id: true },
  });
  if (!other) return false;
  await db.crossChainIntent.updateMany({
    where: { id: order.id, state: "SIGNING" },
    data: { state: "FAILED", failureCode: "SAME_BYTES_AS_ANOTHER", terminalAt: new Date() },
  });
  return true;
}

/* ─────────────────────────────── release ───────────────────────────────── */

export type ResolveOutcome =
  /** The state flip won and the ledger moved (or was already keyed). */
  | { ok: true; transferId: string | null }
  /** Another writer resolved this intent first. Nothing was posted. */
  | { ok: false; reason: "ALREADY_RESOLVED" }
  /**
   * The user's SIGNED transaction can still land on chain, so the lock must
   * stay. Nothing was posted. Callers should tell the user their balance frees
   * up shortly — the sweeper releases it once the blockhash is dead.
   */
  | { ok: false; reason: "STILL_LANDABLE" };

type ReleaseKind =
  /** The stablecoin left custody — the trade executed. */
  | "INTENT_SETTLE"
  /** The stablecoin left custody but the user holds the wrong asset. */
  | "INTENT_STRAND"
  /** The rail returned the funds on the source chain. Nothing left custody. */
  | "INTENT_REFUND"
  /** Never submitted. Nothing left custody. */
  | "INTENT_ABANDON";

/**
 * Does this outcome mean the money genuinely left our custody?
 *
 * ── WHY INTENT_REFUND IS IN THIS SET, THOUGH ITS NAME SUGGESTS OTHERWISE ──
 * A refund is only ever reached from OPEN_STATES — SOURCE_SUBMITTED,
 * SOURCE_CONFIRMED, BRIDGE_PENDING, DEST_PENDING (advanceIntent.ts) — and
 * every one of those means the SOURCE TRANSACTION ALREADY LANDED. The
 * stablecoin physically left the user's wallet into the rail's escrow. The
 * watcher's comment at that call site said "Nothing left custody"; it was
 * describing the intent, not the chain.
 *
 * Treating it as "nothing left" posted USER_LOCKED -> USER_AVAILABLE, and then
 * the rail returned the same USDC to the user's own wallet — which the deposit
 * watcher, which has NO knowledge of intents whatsoever (grep it: no "intent",
 * no "refund"), credits again as an ordinary deposit. The user's balance rose
 * by twice the refund against custody that only rose once:
 *
 *   $100 -> quote a $50 buy      AVAILABLE $50 / LOCKED $50
 *   source tx lands              $50 USDC leaves the wallet (custody -$50)
 *   no taker; rail cancels       old: LOCKED->AVAILABLE  => AVAILABLE $100
 *   refund arrives in wallet     watcher credits +$50    => AVAILABLE $150
 *
 * No attacker required — ordering a thin token reproduces it at will.
 *
 * Booking the outbound leg here (USER_LOCKED -> EXTERNAL_WORLD) makes the
 * watcher's inbound credit the MATCHING half of a round trip that is now fully
 * visible, exactly the shape INTENT_STRAND already uses. Final balance $100.
 *
 * ⚠️ THE ASSUMPTION THIS RESTS ON, stated so it can be checked rather than
 * rediscovered: the rail returns the funds to a wallet the deposit watcher
 * WATCHES — the user's own sender address on the source chain (deBridge's
 * srcChainOrderAuthorityAddress; Relay's escrow unwinds to the sender). If a
 * rail is ever added that refunds somewhere else, this line silently stops
 * crediting the user at all, which is the opposite and worse failure. Any new
 * provider must be checked against this before it ships.
 */
export function leftCustody(kind: ReleaseKind): boolean {
  return (
    kind === "INTENT_SETTLE" ||
    kind === "INTENT_STRAND" ||
    kind === "INTENT_REFUND"
  );
}

/**
 * Resolve an intent: flip its state and release the lock, in one transaction.
 *
 * `expect` is the set of states this transition is legal from. If the row is
 * not in one of them, another writer got there first and NOTHING is posted —
 * that is what stops a sweeper and a submit handler both releasing the same
 * lock, and what stops a settle landing on an already-abandoned intent.
 *
 * `extra` is written with the flip: what an order delivered belongs to the same
 * moment as the state that says it did.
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
  // A chain this module does not know is a refusal on an untouched row.
  const sellChain = sellChainOf(intent);

  /** The guarded flip. Zero rows: somebody else resolved this order first. */
  const flip = (
    on: Pick<Prisma.TransactionClient, "crossChainIntent">,
    settleTransferId: string | null,
    unreserved?: { lockTransferId: null }
  ) =>
    on.crossChainIntent.updateMany({
      where: { id: intent.id, state: { in: args.expect }, ...unreserved },
      data: {
        state: args.toState,
        failureCode: args.failureCode ?? undefined,
        terminalAt: new Date(),
        ...(args.extra ?? {}),
        ...(settleTransferId ? { settleTransferId } : {}),
      },
    });

  // ── NOTHING RESERVED, NOTHING TO RELEASE ──
  // Reached by a sale (it spends a coin the user holds on chain, not their
  // balance) and by an order whose quote died before it took its lock.
  //
  // A lock can be taken between the look and the flip. It writes itself on the
  // row in its own transaction, so the flip refuses a row that carries one, and
  // the order is closed the other way, with its dollars.
  if (!(await lockExists(intent.id, db))) {
    const flipped = await flip(db, null, { lockTransferId: null });
    if (flipped.count > 0) return { ok: true, transferId: null };
    if (!(await lockExists(intent.id, db))) {
      return { ok: false, reason: "ALREADY_RESOLVED" };
    }
  }

  // Everything reserved comes out of USER_LOCKED, fee included.
  const reserved = reservedMicroUsd(intent);
  const fee = feeOf(intent);
  const locked = await userAccount(intent.userId, "USER_LOCKED");
  // ── THE FEE IS EARNED ONLY WHEN THE TRADE HAPPENS ──
  // On settle the notional leaves custody and the fee becomes revenue. On the
  // failure paths the fee goes BACK to the user, because we did not perform the
  // service — charging for an order that never executed would be indefensible.
  //
  // ── AND "DID THE MONEY LEAVE?" IS A SEPARATE QUESTION FROM "DID WE EARN?" ──
  // These two were previously the same boolean, which is why REFUND could not
  // be expressed. A refund is only reachable from OPEN_STATES (intent-watcher
  // .ts:172 — SOURCE_SUBMITTED / SOURCE_CONFIRMED / BRIDGE_PENDING /
  // DEST_PENDING), all of which mean the SOURCE TRANSACTION ALREADY LANDED: the
  // stablecoin physically left the user's wallet into the rail's escrow. But no
  // service was performed, so the fee must still come back.
  //
  // Booking it as "nothing left custody" is what created a real double-credit.
  // The rail returns the USDC to the user's own wallet, and the deposit watcher
  // — which has NO knowledge of intents whatsoever (grep it: no "intent", no
  // "refund") — credits it again as an ordinary deposit:
  //
  //   $100 -> quote a $50 buy     AVAILABLE $50 / LOCKED $50
  //   source tx lands             $50 leaves the wallet (custody -$50)
  //   no taker; rail cancels      old: LOCKED->AVAILABLE   => AVAILABLE $100
  //   refund lands in wallet      watcher credits +$50     => AVAILABLE $150
  //
  // No attacker required; ordering a thin token reproduces it at will.
  //
  // ⚠️ ASSUMPTION, stated so it can be checked rather than rediscovered: the
  // rail refunds to a wallet the deposit watcher WATCHES — the user's own
  // sender address on the source chain (deBridge's srcChainOrderAuthority
  // Address; Relay's escrow unwinds to the sender). A future rail that refunds
  // elsewhere would leave the user uncredited entirely, which is the opposite
  // and worse failure. Check any new provider against this before shipping it.
  //
  // ── A FEE THAT LEFT WITH THE ORDER IS OUT OF CUSTODY WHATEVER BECAME OF IT ──
  // Where the transaction also paid the fee (feeLeg.ts), the wallet is lower by
  // spent + fee the moment it lands, and none of these accounts can bring it back:
  //  • the fee stands as earned AND as collected, a DEBIT and a CREDIT of
  //    PLATFORM_FEE in one transfer. That account goes on saying what it always
  //    did, the fees whose dollars still sit in users' wallets, and the CREDITs are
  //    the record of what reached the treasury (platformFeeCollectedTotal);
  //  • on a refund it cannot be returned here: a balance without dollars behind it
  //    is a hole in custody. It comes off the fee of their next order instead
  //    (tradeFee.ts, feeCreditOf).
  // An order that never reached the chain took nothing along, the fee included.
  const spent = spentMicroUsd(intent); // what actually moved on chain
  const collected = args.kind === "INTENT_ABANDON" ? 0n : collectedFee(intent);
  const availableAcct = await userAccount(intent.userId, "USER_AVAILABLE");
  const CREDIT = "CREDIT" as const;
  const DEBIT = "DEBIT" as const;
  const fromLocked = {
    accountId: locked,
    direction: CREDIT,
    amountMicroUsd: reserved,
  };

  let legs: Array<{ accountId: string; direction: typeof CREDIT | typeof DEBIT; amountMicroUsd: bigint }>;
  if (collected > 0n) {
    const fees = await platformFeeAccount(intent.id);
    legs = [
      fromLocked,
      { accountId: await externalWorldAccount(sellChain), direction: DEBIT, amountMicroUsd: spent + collected },
      { accountId: fees, direction: DEBIT, amountMicroUsd: collected },
      { accountId: fees, direction: CREDIT, amountMicroUsd: collected },
    ];
  } else if (args.kind === "INTENT_SETTLE" || args.kind === "INTENT_STRAND") {
    // Money left AND we performed the service: the fee becomes revenue.
    // Note `reserved - fee === spent`, so external is debited exactly what
    // moved on chain — the refund branch below mirrors that deliberately.
    const external = await externalWorldAccount(sellChain);
    legs =
      fee > 0n
        ? [
            fromLocked,
            { accountId: external, direction: DEBIT, amountMicroUsd: spent },
            {
              accountId: await platformFeeAccount(intent.id),
              direction: DEBIT,
              amountMicroUsd: fee,
            },
          ]
        : [fromLocked, { accountId: external, direction: DEBIT, amountMicroUsd: spent }];
  } else if (args.kind === "INTENT_REFUND") {
    // Money left, service NOT performed: the notional is booked out of custody
    // (the watcher's inbound credit is its matching half) and the fee returns.
    const external = await externalWorldAccount(sellChain);
    legs =
      fee > 0n
        ? [
            fromLocked,
            { accountId: external, direction: DEBIT, amountMicroUsd: spent },
            { accountId: availableAcct, direction: DEBIT, amountMicroUsd: fee },
          ]
        : [fromLocked, { accountId: external, direction: DEBIT, amountMicroUsd: spent }];
  } else {
    // INTENT_ABANDON — never reached the chain. Nothing left custody; the whole
    // reservation, fee included, returns to spendable.
    legs = [
      fromLocked,
      { accountId: availableAcct, direction: DEBIT, amountMicroUsd: reserved },
    ];
  }

  let res: PostResult;
  try {
    res = await postTransfer({
      kind: args.kind,
      naturalKey: `intent:${intent.id}`,
      // ONE key for all four outcomes. See the header.
      idempotencyKey: unlockKey(intent.id),
      metadata: {
        intentId: intent.id,
        outcome: args.kind,
        feeMicroUsd: fee.toString(),
        ...(collected > 0n ? { feeCollected: true } : {}),
      },
      legs,
      alongside: async (tx, transferId) => {
        if ((await flip(tx, transferId)).count === 0) {
          throw new OrderMovedOn(intent.id);
        }
      },
    });
  } catch (e) {
    if (e instanceof OrderMovedOn) return { ok: false, reason: "ALREADY_RESOLVED" };
    throw e;
  }

  if (res.status === "insufficient_funds") {
    // A lock exists, so USER_LOCKED should hold this amount. Reaching here means
    // the aggregate has been drained by something else — a real accounting
    // fault, not a user-facing condition. Nothing was written, the row's state
    // included, so the order stays where a sweep still finds it.
    throw new Error(
      `settlement: intent ${intent.id} cannot be released (${args.kind}): ` +
        `USER_LOCKED would go negative. The lock ledger and the intent states ` +
        `are out of sync; needs an operator.`
    );
  }

  if (res.status === "duplicate") {
    // The release is in the books already and only the row is behind: an
    // operator posted it by hand. The books are right, so the row follows them.
    if ((await flip(db, res.transferId)).count === 0) {
      return { ok: false, reason: "ALREADY_RESOLVED" };
    }
  }

  return { ok: true, transferId: res.transferId };
}

/* ─────────────────────── convenience wrappers ──────────────────────────── */

export const settleIntent = (
  i: IntentRow,
  expect: IntentState[],
  /** What arrived and in which transaction: written with the state. */
  extra?: Prisma.CrossChainIntentUpdateManyMutationInput,
  db?: Db
) =>
  resolveIntent(i, { kind: "INTENT_SETTLE", expect, toState: "FILLED", extra }, db);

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
 * Can the user's signed transaction still land?
 *
 * Solana signs against a blockhash that dies at `lastValidBlockHeight`. Until
 * the chain passes that height the bytes the user holds remain perfectly
 * broadcastable by anyone, to any public RPC.
 *
 * FAILS CLOSED. An RPC error returns `true` (treat as landable) so the lock is
 * kept rather than released on a guess. The cost of a false "still landable"
 * is that the user waits for the sweeper; the cost of a false "safe" is that
 * the ledger hands the money back on a trade that then executes.
 */
export async function stillLandable(i: IntentRow): Promise<boolean> {
  const lvbh = i.lastValidBlockHeight;
  if (lvbh === null || lvbh === undefined) return false; // no Solana tx was built
  // ⚠️ NO SOLANA_RPC_URL FALLBACK. THIS COMPARISON IS CLUSTER-SPECIFIC.
  //
  // .env pins SOLANA_RPC_URL to DEVNET for the app's own DEX, and a block
  // height from one cluster says nothing about another. This chain originally
  // ended in SOLANA_RPC_URL and the gate read DEVNET's height — which is
  // currently ~477,000,000 against mainnet's ~420,000,000. Every comparison
  // therefore evaluated `477M <= <mainnet height>` = false, i.e. "not
  // landable", i.e. RELEASE. The guard was inert in the single direction that
  // costs money, and would have looked completely fine in review.
  //
  // Caught only by running it against the real environment: Prisma auto-loads
  // .env, so the devnet value was present exactly as it is in production.
  // Testing the arithmetic alone would have passed.
  //
  // The public mainnet endpoint is the last resort rather than devnet: it is
  // rate-limited but CORRECT, and a rate-limit error fails closed below.
  const url = mainnetRpcUrl();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBlockHeight", params: [{ commitment: "confirmed" }] }),
      signal: AbortSignal.timeout(8_000),
    });
    const json = (await res.json()) as { result?: number; error?: unknown };
    if (typeof json.result !== "number") return true;
    return BigInt(json.result) <= lvbh;
  } catch {
    return true;
  }
}

/**
 * May a REQUEST-PATH caller release this intent's lock?
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  HEIGHT ALONE IS NOT PROOF — THE SAME LESSON AS withdrawalStillLandable.
 * ══════════════════════════════════════════════════════════════════════════
 * stillLandable() answers "can these bytes land FROM NOW ON". It cannot answer
 * "did they already land", and the ~60-90s window it watches expire is exactly
 * the window in which a user can broadcast out-of-band. So once the blockhash
 * dies, stillLandable() returns false and every request-path caller — cancel,
 * and both of submit's failure branches — would release a lock for a trade
 * that may already have executed and delivered tokens.
 *
 * The withdrawal side was hardened against precisely this; the intent side was
 * left on the height test. Proving the second half needs a signature-history
 * scan, which lives in sweepIntent (advanceIntent.ts): it compares the height,
 * scans the chain, and recovers to SOURCE_SUBMITTED instead of releasing. A
 * caller that has not been through it may release ONLY an intent with no
 * deadline stamped — meaning no Solana transaction was ever built, so no
 * signed bytes exist anywhere.
 *
 * Failure direction: the user waits for the sweeper rather than getting an
 * instant release that can hand back money already spent. Both submit branches
 * and the cancel route already render `released.ok === false` honestly ("your
 * balance frees up automatically in about a minute").
 */
function requestPathMayRelease(i: IntentRow): boolean {
  return i.lastValidBlockHeight === null || i.lastValidBlockHeight === undefined;
}

/**
 * Release a lock for an intent that never reached the chain.
 *
 * `toState` is a parameter because the caller knows why: a quote nobody signed
 * is EXPIRED, a broadcast the network rejected is FAILED. Both must release.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THE BLOCK-HEIGHT GATE LIVES HERE, NOT IN THE CALLERS
 * ══════════════════════════════════════════════════════════════════════════
 * The sweeper checked `head <= lastValidBlockHeight` before releasing, and the
 * CrossChainIntent.lastValidBlockHeight docblock explains exactly why. But the
 * gate lived only in the sweeper, so every other release
 * path bypassed it — and one of them is reachable by the user on demand:
 *
 *   1. POST /api/intents/quote  -> balance LOCKED, signed-ready tx returned
 *   2. sign locally; do NOT submit through our API
 *   3. POST /api/intents/:id/cancel -> lock released instantly, no height check
 *   4. broadcast the still-valid signed tx to any public RPC
 *   5. the trade executes AND the dollars are back in the balance
 *
 * That is a user-triggerable double-spend, one API call wide. submit's
 * QUOTE_EXPIRED path had the same hole (the 90s quote TTL expires while a
 * ~60-90s blockhash is still alive — the windows overlap by design), and so
 * did BROADCAST_REJECTED, where a TRANSIENT rejection (a lagging node, a
 * "Blockhash not found") leaves bytes the user can simply re-broadcast.
 *
 * Putting the check in each caller would fix today's three and lose to the
 * fourth one written next month. It is enforced here so a release cannot
 * happen without it. Refusing is safe: the sweeper still releases the lock the
 * moment the blockhash dies, so the user waits seconds instead of losing the
 * protection.
 */
export const abandonIntent = async (
  i: IntentRow,
  expect: IntentState[],
  toState: IntentState,
  failureCode: string,
  db?: Db,
  /** Set by a caller that has ALREADY compared the chain head for this row AND
   *  scanned for a landed source tx. Two watcher paths qualify: sweepAbandoned
   *  (SIGNING, bulk head) and the SOURCE_TX_DROPPED branch of advance(). */
  opts?: { blockHeightAlreadyChecked?: boolean }
): Promise<ResolveOutcome> => {
  // ⚠️ THE FLAG NAMES ONLY HALF OF WHAT IT ASSERTS, AND THE HALF IT OMITS IS
  // THE ONE THAT COSTS MONEY. A caller may set it only after comparing the
  // chain head for this row AND scanning the sender's history for a source tx
  // that already landed. The height proves the future; the scan proves the
  // past. Setting it on the height alone is how SOURCE_TX_DROPPED shipped a
  // release that a client could trigger with a signature it invented.
  //
  // Any other caller is a request handler with neither, so it may only release
  // an intent that never had a transaction built — see requestPathMayRelease.
  if (!opts?.blockHeightAlreadyChecked && !requestPathMayRelease(i)) {
    return { ok: false, reason: "STILL_LANDABLE" };
  }
  return resolveIntent(
    i,
    { kind: "INTENT_ABANDON", expect, toState, failureCode },
    db
  );
};
