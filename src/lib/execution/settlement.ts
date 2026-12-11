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
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { embeddedFeeMicroUsd, feeLegRecordOf } from "@/lib/execution/feeLeg";

type Db = PrismaClient | typeof sharedPrisma;

export type IntentRow = {
  /** Sigma's cross-chain fee for this order, micro-USD. 0 on legacy rows. */
  feeMicroUsd?: bigint | null;
  /**
   * The row's `quote` JSON. Read for ONE thing: its `feeLeg` record
   * (feeLeg.ts), which says whether the signed bytes also moved the fee to
   * the fee treasury. Optional because rows predating the leg — and callers
   * that only abandon — have none; absent reads as "booked, not collected",
   * which settles exactly as before. Every caller that settles passes the
   * full row (intent-watcher.ts: a bare findMany, no select).
   */
  quote?: unknown;
  /** The landed source transaction, recorded on a collected fee's posting. */
  sourceTxId?: string | null;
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

export type ReleaseKind =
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
 * SOURCE_CONFIRMED, BRIDGE_PENDING, DEST_PENDING (intent-watcher.ts:172) — and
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

export type ReleaseLeg = {
  accountId: string;
  direction: "DEBIT" | "CREDIT";
  amountMicroUsd: bigint;
};

/**
 * The legs of ONE release, by outcome. Pure — resolveIntent resolves the
 * account ids and posts these; the CI gate executes every branch
 * (scripts/verify-stock-spot-buy.ts). In this ledger a DEBIT raises a
 * balance and a CREDIT lowers it; believed custody on a chain is minus that
 * chain's EXTERNAL_WORLD balance (prisma/sql/003-ledger.sql).
 *
 * ── A FEE COLLECTED ON CHAIN LEFT CUSTODY TOO (feeLeg.ts) ──
 * When the landed bytes also moved the fee to the fee treasury, the buyer's
 * wallet is lower by spent + fee, and the treasury is not a deposit wallet
 * reconcile counts. So EXTERNAL_WORLD takes spent + fee — otherwise every
 * collected fee would read as a CRITICAL custody shortfall. The fee is still
 * BOOKED (PLATFORM_FEE DEBIT, as always) and its collection is journalled as
 * the matching PLATFORM_FEE CREDIT in the same transfer: the shard nets to
 * zero, so PLATFORM_FEE's balance keeps meaning "booked fees whose USDC still
 * sits in users' wallets", and the pair is the permanent record of a fee
 * earned and collected (platformFeeCollectedTotal sums those CREDITs).
 *
 * ⚠️ REFUND WITH A COLLECTED FEE KEEPS THE FEE. Unreachable today — the leg is
 * requested only for same-chain stock buys, which settle from their own
 * landed transaction and never reach a rail refund — but the books must
 * follow the chain if it ever happens: the fee is in the treasury, and
 * returning it would need the treasury's key. Whether a cross-chain order
 * whose fill failed should be refunded its fee is the founder's call when a
 * cross-chain leg is switched on.
 */
export function releaseLegsFor(
  kind: ReleaseKind,
  amounts: { reserved: bigint; spent: bigint; fee: bigint; feeCollected: boolean },
  acct: { locked: string; available: string; external?: string; platformFee?: string }
): ReleaseLeg[] {
  const { reserved, spent, fee, feeCollected } = amounts;
  const need = (id: string | undefined, what: string): string => {
    if (!id) throw new Error(`settlement: a ${kind} release needs the ${what} account`);
    return id;
  };
  const fromLocked: ReleaseLeg = { accountId: acct.locked, direction: "CREDIT", amountMicroUsd: reserved };
  const outOfCustody = (amount: bigint): ReleaseLeg => ({
    accountId: need(acct.external, "EXTERNAL_WORLD"),
    direction: "DEBIT",
    amountMicroUsd: amount,
  });
  const booked = (): ReleaseLeg => ({
    accountId: need(acct.platformFee, "PLATFORM_FEE"),
    direction: "DEBIT",
    amountMicroUsd: fee,
  });
  const collected = (): ReleaseLeg => ({
    accountId: need(acct.platformFee, "PLATFORM_FEE"),
    direction: "CREDIT",
    amountMicroUsd: fee,
  });

  if (kind === "INTENT_SETTLE" || kind === "INTENT_STRAND") {
    // Money left AND we performed the service: the fee becomes revenue.
    // Note `reserved - fee === spent`, so external is debited exactly what
    // moved on chain — the refund branch below mirrors that deliberately.
    if (fee === 0n) return [fromLocked, outOfCustody(spent)];
    if (!feeCollected) return [fromLocked, outOfCustody(spent), booked()];
    return [fromLocked, outOfCustody(spent + fee), booked(), collected()];
  }
  if (kind === "INTENT_REFUND") {
    // Money left, service NOT performed: the notional is booked out of custody
    // (the watcher's inbound credit is its matching half) and the fee returns —
    // unless the landed bytes already paid it to the treasury (see above).
    if (fee === 0n) return [fromLocked, outOfCustody(spent)];
    if (!feeCollected) {
      return [fromLocked, outOfCustody(spent), { accountId: acct.available, direction: "DEBIT", amountMicroUsd: fee }];
    }
    return [fromLocked, outOfCustody(spent + fee), booked(), collected()];
  }
  // INTENT_ABANDON — never reached the chain. Nothing left custody; the whole
  // reservation, fee included, returns to spendable.
  return [fromLocked, { accountId: acct.available, direction: "DEBIT", amountMicroUsd: reserved }];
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
  // ── (0) ANYTHING THAT CAN THROW RESOLVES BEFORE THE ROW IS TOUCHED ──
  // The flip commits on its own and the ledger post is a separate transaction,
  // so a throw in between leaves a TERMINAL intent whose lock was never
  // released — the user's notional and fee sit in USER_LOCKED with nothing able
  // to re-select the row. sellChainOf() throws on a caip2 it cannot resolve and
  // used to run only at leg-construction time, well after the flip. Resolving
  // it up front makes that a clean refusal on an untouched row. See the sibling
  // note in withdrawalSettlement.resolveWithdrawal.
  sellChainOf(intent);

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
  const spent = spentMicroUsd(intent); // what actually moved on chain
  const availableAcct = await userAccount(intent.userId, "USER_AVAILABLE");

  // ── WAS THE FEE COLLECTED ON CHAIN, IN THE SAME TRANSACTION? (feeLeg.ts) ──
  // Only the row's own record can say so — written at quote time beside the
  // hash of the very bytes that landed — never the environment, which is the
  // watcher's, not the quote route's. Every settling caller has proven those
  // bytes landed and succeeded (the watcher's message-hash binding), and a
  // successful transaction ran every instruction in it, the leg included: so
  // an embedded record on a landed row IS a collected fee. The watcher also
  // reads the treasury's gain from the landed meta, but only as an alarm — a
  // measurement artifact must never re-book money the chain provably moved.
  // An ABANDON never landed, so nothing it carried moved, the leg included.
  const record = feeLegRecordOf(intent.quote);
  const feeCollected = args.kind !== "INTENT_ABANDON" && embeddedFeeMicroUsd(intent.quote, fee) !== null;

  const usesExternal = args.kind !== "INTENT_ABANDON";
  const usesPlatformFee =
    fee > 0n &&
    (args.kind === "INTENT_SETTLE" || args.kind === "INTENT_STRAND" || feeCollected);
  const legs = releaseLegsFor(
    args.kind,
    { reserved, spent, fee, feeCollected },
    {
      locked,
      available: availableAcct,
      external: usesExternal ? await externalWorldAccount(sellChainOf(intent)) : undefined,
      platformFee: usesPlatformFee ? await platformFeeAccount(intent.id) : undefined,
    }
  );

  const res = await postTransfer({
    kind: args.kind,
    naturalKey: `intent:${intent.id}`,
    // ONE key for all four outcomes. See the header.
    idempotencyKey: unlockKey(intent.id),
    metadata: {
      intentId: intent.id,
      outcome: args.kind,
      feeMicroUsd: fee.toString(),
      // "embedded" / "booked" from the row's record; "none" before the leg existed.
      ...(record ? { feeLeg: record.status } : {}),
      // The evidence of collection, with no schema change: the treasury
      // account it reached and the landed transaction that moved it.
      ...(feeCollected && record?.status === "embedded"
        ? {
            feeCollected: {
              raw: record.raw,
              mint: record.mint,
              treasuryAta: record.treasuryAta,
              signature: intent.sourceTxId ?? null,
            },
          }
        : {}),
    },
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
 * scan, which lives in the sweeper (sweepAbandoned already runs
 * findLandedByMessageHash and recovers to SOURCE_SUBMITTED instead of
 * releasing). So a request-path caller may release ONLY an intent with no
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
