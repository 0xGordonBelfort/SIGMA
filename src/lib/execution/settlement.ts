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
import {
  externalWorldAccount,
  platformFeeAccount,
  userAccount,
} from "@/lib/ledger/accounts";
import { rawToMicroUsd } from "@/lib/ledger/assets";
import { chainForCaip2, type SigmaChain } from "@/lib/wallets/chains";

type Db = PrismaClient | typeof sharedPrisma;

export type IntentRow = {
  /** Sigma's cross-chain fee for this order, micro-USD. 0 on legacy rows. */
  feeMicroUsd?: bigint | null;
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
  | { ok: false; reason: "INSUFFICIENT_BALANCE" };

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

  const res = await postTransfer({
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

  // Everything reserved comes out of USER_LOCKED, fee included.
  const reserved = reservedMicroUsd(intent);
  const fee = feeOf(intent);
  const locked = await userAccount(intent.userId, "USER_LOCKED");
  const left = leftCustody(args.kind);
  const counter = left
    ? await externalWorldAccount(sellChainOf(intent))
    : await userAccount(intent.userId, "USER_AVAILABLE");

  // ── THE FEE IS EARNED ONLY WHEN THE TRADE HAPPENS ──
  // On settle the notional leaves custody and the fee becomes revenue: three
  // legs, still balanced. On ABANDON / REFUND / STRAND the whole reservation —
  // fee included — goes back to USER_AVAILABLE in two legs, because we did not
  // perform the service. Charging for an order that never executed would be
  // indefensible, and splitting the fee out on those paths would do exactly
  // that.
  const chargeFee = left && fee > 0n;
  const legs = chargeFee
    ? [
        { accountId: locked, direction: "CREDIT" as const, amountMicroUsd: reserved },
        { accountId: counter, direction: "DEBIT" as const, amountMicroUsd: reserved - fee },
        {
          accountId: await platformFeeAccount(intent.id),
          direction: "DEBIT" as const,
          amountMicroUsd: fee,
        },
      ]
    : [
        { accountId: locked, direction: "CREDIT" as const, amountMicroUsd: reserved },
        { accountId: counter, direction: "DEBIT" as const, amountMicroUsd: reserved },
      ];

  const res = await postTransfer({
    kind: args.kind,
    naturalKey: `intent:${intent.id}`,
    // ONE key for all four outcomes. See the header.
    idempotencyKey: unlockKey(intent.id),
    metadata: { intentId: intent.id, outcome: args.kind, feeMicroUsd: fee.toString() },
    legs,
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
  const url =
    process.env.SOLANA_MAINNET_RPC_URL ??
    process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL ??
    "https://api.mainnet-beta.solana.com";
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
 * Release a lock for an intent that never reached the chain.
 *
 * `toState` is a parameter because the caller knows why: a quote nobody signed
 * is EXPIRED, a broadcast the network rejected is FAILED. Both must release.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  THE BLOCK-HEIGHT GATE LIVES HERE, NOT IN THE CALLERS
 * ══════════════════════════════════════════════════════════════════════════
 * scripts/intent-watcher.ts:548 checked `head <= lastValidBlockHeight` before
 * releasing, and the CrossChainIntent.lastValidBlockHeight docblock explains
 * exactly why. But the gate lived only in the sweeper, so every other release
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
  /** Set by a caller that has ALREADY compared the chain head for this row —
   *  today only the sweeper, which checks in bulk against one fetched head. */
  opts?: { blockHeightAlreadyChecked?: boolean }
): Promise<ResolveOutcome> => {
  if (!opts?.blockHeightAlreadyChecked && (await stillLandable(i))) {
    return { ok: false, reason: "STILL_LANDABLE" };
  }
  return resolveIntent(
    i,
    { kind: "INTENT_ABANDON", expect, toState, failureCode },
    db
  );
};
