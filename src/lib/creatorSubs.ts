import { addOneMonth } from "@/lib/utils";
import "server-only";

// Creator subscriptions (badge-billing phase 3) — data access + the
// entitlement helpers for CreatorSubSettings / CreatorSubscription /
// CreatorSubPayment, Post.audience and Stream.subscriberGateEnabled.
//
// MIGRATION LANDED (2026-07-19): the coordinated schema migration +
// client regeneration ran (docs/badge-system-migration.md), so this is
// ordinary Prisma access now — the raw-SQL/probe bridge is retired.
// TWO defenses deliberately remain (runtime protection, not type
// workarounds):
//   • creatorSubsMigrated() — one cached table probe gating the WRITE
//     entry points' 503 NOT_MIGRATED contract, so a fresh environment
//     whose DB hasn't been pushed yet degrades honestly instead of
//     500ing;
//   • try/catch graceful returns on READ paths that feed page renders
//     (a creator-subs hiccup must never take a feed down with it).
//
// Entitlement rules (locked decisions):
//   • ENABLING creator subs requires a live badge: GREEN_MATRIX sub
//     (ACTIVE|GRACE_PERIOD) OR ownership of an ACTIVE org. A Delta
//     seat does NOT qualify. Mirrors badges.ts' where-clauses.
//   • VIEWING gated content: the author, plus subscribers whose row is
//     ACTIVE or GRACE_PERIOD (grace keeps content readable — the same
//     perk rule the badge tiers follow).
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { pgTableExists } from "@/lib/pgProbe";

const LIVE_STATUSES = ["ACTIVE", "GRACE_PERIOD"] as const;

/** Health gate for the 503 NOT_MIGRATED contract on write entry
 *  points — kept post-migration as fresh-environment protection. */
export function creatorSubsMigrated(): Promise<boolean> {
  return pgTableExists("CreatorSubSettings");
}

/* ── Entitlement: who may ENABLE creator subs ─────────────────────── */

/** Live Matrix badge OR ACTIVE-org owner — mirrors badges.ts. Delta
 *  seats deliberately do NOT qualify (locked decision). */
export async function canEnableCreatorSubs(userId: string): Promise<boolean> {
  const [matrix, ownedOrg] = await Promise.all([
    prisma.subscription.findFirst({
      where: {
        userId,
        kind: "GREEN_MATRIX",
        status: { in: ["ACTIVE", "GRACE_PERIOD"] },
      },
      select: { id: true },
    }),
    prisma.organization.findFirst({
      where: { ownerId: userId, status: "ACTIVE" },
      select: { id: true },
    }),
  ]);
  return !!matrix || !!ownedOrg;
}

/** Batch form of canEnableCreatorSubs for page renders: the subset of
 *  `userIds` that hold a live Matrix badge or own an ACTIVE org. Degrades
 *  to an empty set (= "not purchasable") on a read failure. */
export async function entitledCreatorIds(userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (userIds.length === 0) return out;
  try {
    const [matrix, orgs] = await Promise.all([
      prisma.subscription.findMany({
        where: {
          userId: { in: userIds },
          kind: "GREEN_MATRIX",
          status: { in: ["ACTIVE", "GRACE_PERIOD"] },
        },
        select: { userId: true },
      }),
      prisma.organization.findMany({
        where: { ownerId: { in: userIds }, status: "ACTIVE" },
        select: { ownerId: true },
      }),
    ]);
    for (const m of matrix) out.add(m.userId);
    for (const o of orgs) out.add(o.ownerId);
  } catch {
    /* feeds call this — degrade to empty */
  }
  return out;
}

/* ── Settings ─────────────────────────────────────────────────────── */

export interface CreatorSubSettingsRow {
  enabled: boolean;
  priceUsdCents: number;
}

export async function getCreatorSubSettings(
  userId: string
): Promise<CreatorSubSettingsRow | null> {
  const map = await getCreatorSubSettingsMap([userId]);
  return map.get(userId) ?? null;
}

/** Batch settings lookup — ONLY configured creators land in the map. */
export async function getCreatorSubSettingsMap(
  userIds: string[]
): Promise<Map<string, CreatorSubSettingsRow>> {
  const map = new Map<string, CreatorSubSettingsRow>();
  if (userIds.length === 0) return map;
  try {
    const rows = await prisma.creatorSubSettings.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, enabled: true, priceUsdCents: true },
    });
    for (const r of rows) {
      map.set(r.userId, { enabled: r.enabled, priceUsdCents: r.priceUsdCents });
    }
  } catch {
    /* feeds call this — degrade to empty */
  }
  return map;
}

/** Upsert the creator's settings. Returns false when the tables aren't
 *  migrated (callers answer 503 NOT_MIGRATED) or the write failed.
 *  Price changes GRANDFATHER existing subs — their rows carry the
 *  price they were sold at. */
export async function upsertCreatorSubSettings(
  userId: string,
  enabled: boolean,
  priceUsdCents: number
): Promise<boolean> {
  if (!(await creatorSubsMigrated())) return false;
  try {
    await prisma.creatorSubSettings.upsert({
      where: { userId },
      update: { enabled, priceUsdCents },
      create: { userId, enabled, priceUsdCents },
    });
    return true;
  } catch {
    return false;
  }
}

/* ── Subscriptions ────────────────────────────────────────────────── */

export interface CreatorSubRow {
  id: string;
  subscriberId: string;
  creatorId: string;
  status: string;
  priceUsdCents: number;
  currentPeriodEnd: Date;
  referrerId: string | null;
}

export async function getCreatorSub(
  subscriberId: string,
  creatorId: string
): Promise<CreatorSubRow | null> {
  try {
    return await prisma.creatorSubscription.findUnique({
      where: { subscriberId_creatorId: { subscriberId, creatorId } },
      select: {
        id: true,
        subscriberId: true,
        creatorId: true,
        status: true,
        priceUsdCents: true,
        currentPeriodEnd: true,
        referrerId: true,
      },
    });
  } catch {
    return null;
  }
}

/** The subset of `creatorIds` the viewer holds a LIVE sub to. */
export async function getActiveCreatorSubsFor(
  viewerId: string,
  creatorIds: string[]
): Promise<Set<string>> {
  const set = new Set<string>();
  if (creatorIds.length === 0) return set;
  try {
    const rows = await prisma.creatorSubscription.findMany({
      where: {
        subscriberId: viewerId,
        creatorId: { in: creatorIds },
        status: { in: [...LIVE_STATUSES] },
      },
      select: { creatorId: true },
    });
    for (const r of rows) set.add(r.creatorId);
  } catch {
    /* feeds call this — degrade to empty (locked stays locked) */
  }
  return set;
}

/** THE entitlement check: the creator themself, or a live subscriber
 *  (ACTIVE|GRACE — grace keeps content readable, perk rule). */
export async function isSubscriber(
  viewerId: string | null | undefined,
  creatorId: string
): Promise<boolean> {
  if (!viewerId) return false;
  if (viewerId === creatorId) return true;
  const live = await getActiveCreatorSubsFor(viewerId, [creatorId]);
  return live.has(creatorId);
}

export async function countActiveSubscribers(
  creatorId: string
): Promise<number> {
  try {
    return await prisma.creatorSubscription.count({
      where: { creatorId, status: { in: [...LIVE_STATUSES] } },
    });
  } catch {
    return 0;
  }
}


/** The already-read subscription row a payment is being applied to. */
type ExistingSubRow = {
  id: string;
  status: string;
  priceUsdCents: number;
  currentPeriodEnd: Date;
};

/** Create or EXTEND (never duplicate — @@unique([subscriberId,
 *  creatorId])) the pair's sub after a verified payment. Early renewal
 *  stacks +1 month on the remaining period; lapsed catch-up rolls from
 *  now. Re-activation clears the status. A NEW purchase re-prices the
 *  row at the creator's current price only when the previous sub fully
 *  lapsed (PAST_DUE/CANCELED/EXPIRED); live renewals keep the
 *  grandfathered price.
 *
 *  TRANSACTION-SCOPED AND NOT EXPORTED, on purpose. Moving the period
 *  is only ever correct TOGETHER WITH the ledger row that paid for it,
 *  so the sole way to reach it is applyCreatorSubPayment, which commits
 *  both or neither. It also THROWS instead of returning null: a
 *  swallowed failure here would let a caller commit half the work,
 *  which is exactly the hole this shape closes. `existing` is passed in
 *  (read by the caller inside the same transaction) so the caller can
 *  put the ledger insert BEFORE the extension on the renewal path. */
async function createOrExtendCreatorSub(
  tx: Prisma.TransactionClient,
  existing: ExistingSubRow | null,
  opts: {
    subscriberId: string;
    creatorId: string;
    priceUsdCents: number;
    referrerId: string | null;
  }
): Promise<{ id: string; currentPeriodEnd: Date }> {
  if (existing) {
    const now = new Date();
    const wasLive = (LIVE_STATUSES as readonly string[]).includes(
      existing.status
    );
    const base =
      existing.currentPeriodEnd > now
        ? new Date(existing.currentPeriodEnd)
        : now;
    const end = addOneMonth(base);
    await tx.creatorSubscription.update({
      where: { id: existing.id },
      data: {
        status: "ACTIVE",
        currentPeriodEnd: end,
        priceUsdCents: wasLive ? existing.priceUsdCents : opts.priceUsdCents,
        ...(opts.referrerId ? { referrerId: opts.referrerId } : {}),
      },
    });
    return { id: existing.id, currentPeriodEnd: end };
  }
  const end = addOneMonth(new Date());
  const created = await tx.creatorSubscription.create({
    data: {
      subscriberId: opts.subscriberId,
      creatorId: opts.creatorId,
      status: "ACTIVE",
      method: "SOLANA",
      priceUsdCents: opts.priceUsdCents,
      currentPeriodEnd: end,
      referrerId: opts.referrerId,
    },
    select: { id: true },
  });
  return { id: created.id, currentPeriodEnd: end };
}

/** Immediate cancel (USDC has no biller to notify). Idempotent. */
export async function cancelCreatorSub(
  subscriberId: string,
  creatorId: string
): Promise<boolean> {
  try {
    await prisma.creatorSubscription.updateMany({
      where: {
        subscriberId,
        creatorId,
        status: { in: [...LIVE_STATUSES] },
      },
      data: { status: "CANCELED" },
    });
    return true;
  } catch {
    return false;
  }
}

/* ── Payments ledger ──────────────────────────────────────────────── */

export async function creatorSubPaymentExists(
  txSignature: string
): Promise<boolean> {
  try {
    const row = await prisma.creatorSubPayment.findUnique({
      where: { txSignature },
      select: { id: true },
    });
    return !!row;
  } catch {
    return false;
  }
}

/** Write the ledger row for a verified payment. TRANSACTION-SCOPED,
 *  NOT EXPORTED, and a plain `create` — never an upsert.
 *
 *  It MUST throw on a duplicate txSignature. The previous shape was
 *  `upsert({ where: { txSignature }, update: {} })`, i.e. ON CONFLICT
 *  DO NOTHING: it turned the @unique index into a silent no-op, so the
 *  index could protect the LEDGER but was structurally incapable of
 *  gating the ENTITLEMENT beside it. A create raises P2002 instead,
 *  which aborts the surrounding transaction and rolls the period move
 *  back with it — the CalloutReward `@@unique([calloutId, multiple])`
 *  rule, where the constraint is the backstop that makes the resolver's
 *  idempotency true rather than merely intended. */
async function insertCreatorSubPayment(
  tx: Prisma.TransactionClient,
  opts: {
    subscriptionId: string;
    amountUsdCents: number;
    platformFeeCents: number;
    creatorNetCents: number;
    txSignature: string;
  }
): Promise<void> {
  await tx.creatorSubPayment.create({
    data: {
      subscriptionId: opts.subscriptionId,
      amountUsdCents: opts.amountUsdCents,
      platformFeeCents: opts.platformFeeCents,
      creatorNetCents: opts.creatorNetCents,
      txSignature: opts.txSignature,
    },
  });
}

/** Outcome of applying ONE verified on-chain payment. */
export type ApplyCreatorSubPaymentResult =
  /** This call moved the period AND wrote the ledger row. */
  | { status: "APPLIED"; subscription: { id: string; currentPeriodEnd: Date } }
  /** The signature is already ledgered — nothing was written now, and
   *  nothing needed to be. The honest idempotent no-op. */
  | { status: "ALREADY_APPLIED" }
  /** Nothing committed. The caller MUST fail the request: the payment
   *  is unrecorded and the period did NOT move, so a retry of the same
   *  signature is safe and is the correct next step. */
  | { status: "WRITE_FAILED" };

/**
 * THE ONLY WAY A CREATOR SUB IS EVER EXTENDED: the entitlement (period
 * move) and the ledger row commit in ONE transaction, or neither does.
 *
 * WHY THIS SHAPE. CreatorSubPayment.txSignature is @unique, which by
 * itself only backstops the LEDGER. The entitlement used to be written
 * FIRST, in a separate statement, and the ledger insert's return value
 * was discarded — so a ledger write that failed after the period had
 * already moved left NO guard row behind, and a retry of the very same
 * signature bought a second free month. Two concurrent confirms of one
 * signature both extended, for the same reason. Wrapping both in
 * `$transaction` makes the unique index gate the entitlement too:
 * whichever writer loses the index race aborts, and its extension is
 * rolled back with it.
 *
 * The renewal path additionally writes the LEDGER ROW FIRST, before a
 * single day is added — so the loser of a race blocks on the index
 * before touching the subscription at all. A first purchase cannot use
 * that order (the ledger row references the subscription id), and does
 * not need to: atomicity covers it, and @@unique([subscriberId,
 * creatorId]) gates the create itself.
 *
 * READ COMMITTED is sufficient here — unlike the super-chat confirm,
 * which needs SERIALIZABLE precisely because SuperChat.txHash has no
 * unique index to lose the race on.
 *
 * Residual (documented, not silently swallowed): two DIFFERENT verified
 * signatures for the same pair racing a FIRST purchase — the loser
 * aborts on @@unique([subscriberId, creatorId]) and returns
 * WRITE_FAILED. Nothing is lost: its signature is still unconsumed, and
 * the client's retry finds the row and extends correctly. That errs
 * toward "not applied", the safe direction; the old code's error was
 * "applied twice".
 */
export async function applyCreatorSubPayment(opts: {
  subscriberId: string;
  creatorId: string;
  priceUsdCents: number;
  referrerId: string | null;
  platformFeeCents: number;
  creatorNetCents: number;
  txSignature: string;
}): Promise<ApplyCreatorSubPaymentResult> {
  try {
    const subscription = await prisma.$transaction(async (tx) => {
      // Read inside the transaction so the branch decision and the
      // write it drives see one snapshot.
      const existing = await tx.creatorSubscription.findUnique({
        where: {
          subscriberId_creatorId: {
            subscriberId: opts.subscriberId,
            creatorId: opts.creatorId,
          },
        },
        select: {
          id: true,
          status: true,
          priceUsdCents: true,
          currentPeriodEnd: true,
        },
      });

      if (existing) {
        // RENEWAL — ledger first, so the signature is claimed before
        // the period can move.
        await insertCreatorSubPayment(tx, {
          subscriptionId: existing.id,
          amountUsdCents: opts.priceUsdCents,
          platformFeeCents: opts.platformFeeCents,
          creatorNetCents: opts.creatorNetCents,
          txSignature: opts.txSignature,
        });
        return await createOrExtendCreatorSub(tx, existing, opts);
      }

      // FIRST PURCHASE — the sub must exist for the ledger row to
      // reference it, so order flips and atomicity does the work.
      const created = await createOrExtendCreatorSub(tx, null, opts);
      await insertCreatorSubPayment(tx, {
        subscriptionId: created.id,
        amountUsdCents: opts.priceUsdCents,
        platformFeeCents: opts.platformFeeCents,
        creatorNetCents: opts.creatorNetCents,
        txSignature: opts.txSignature,
      });
      return created;
    });
    return { status: "APPLIED", subscription };
  } catch (e) {
    // NOTHING COMMITTED — the rollback took the period move with it.
    // Classify after the fact (the super-chat confirm's pattern): if a
    // ledger row now owns this signature, some transaction committed it
    // together with its entitlement, so the payment IS applied and the
    // honest answer is the idempotent no-op. Otherwise this is a real
    // failure and it must surface — never a silent ok.
    if (await creatorSubPaymentExists(opts.txSignature)) {
      return { status: "ALREADY_APPLIED" };
    }
    console.error(
      "[creator-subs] apply failed — nothing written, retry is safe:",
      (e as Error).message
    );
    return { status: "WRITE_FAILED" };
  }
}

/* ── Post gating ──────────────────────────────────────────────────── */

/** Which of these posts are SUBSCRIBERS-audience. */
export async function getGatedPostIds(
  postIds: string[]
): Promise<Set<string>> {
  const set = new Set<string>();
  if (postIds.length === 0) return set;
  try {
    const rows = await prisma.post.findMany({
      where: { id: { in: postIds }, audience: "SUBSCRIBERS" },
      select: { id: true },
    });
    for (const r of rows) set.add(r.id);
  } catch {
    // FAIL CLOSED. This set drives redaction of SUBSCRIBERS-only posts, so
    // returning an empty set on error meant "nothing is gated" — a transient
    // query failure silently served every creator's PAID post body and media
    // to everyone. Treating the whole candidate list as gated over-redacts a
    // page in that rare case (recoverable, and visible to the user), which is
    // strictly better than giving paid content away irreversibly.
    for (const id of postIds) set.add(id);
  }
  return set;
}

export async function setPostAudience(
  postId: string,
  audience: "PUBLIC" | "SUBSCRIBERS"
): Promise<boolean> {
  try {
    await prisma.post.update({ where: { id: postId }, data: { audience } });
    return true;
  } catch {
    return false;
  }
}

/**
 * Batch gate resolution for the fetch-layer redaction: for a page of
 * posts, resolve (a) which are SUBSCRIBERS-audience at all (the
 * "Subscribers" pill on readable cards), (b) which of those the VIEWER
 * may not read in full (locked → body/media redacted), (c) the price
 * to show on locked cards. Batched, page-scoped.
 */
export async function resolvePostGates(opts: {
  viewerId: string | null;
  posts: { id: string; authorId: string }[];
}): Promise<{
  /** Every SUBSCRIBERS-audience post in the page. */
  gatedIds: Set<string>;
  /** postId -> lock info for posts the viewer may NOT read in full. */
  /** priceUsdCents is null when the creator is NOT currently selling
   *  (subs disabled, never configured, or their badge lapsed) — the wall
   *  then shows no price and no Subscribe CTA, since checkout would refuse. */
  locked: Map<string, { priceUsdCents: number | null }>;
}> {
  const locked = new Map<string, { priceUsdCents: number | null }>();
  if (opts.posts.length === 0) return { gatedIds: new Set(), locked };
  const gatedIds = await getGatedPostIds(opts.posts.map((p) => p.id));
  if (gatedIds.size === 0) return { gatedIds, locked };

  const gatedPosts = opts.posts.filter((p) => gatedIds.has(p.id));
  const authorIds = [...new Set(gatedPosts.map((p) => p.authorId))];
  const foreignAuthors = authorIds.filter((a) => a !== opts.viewerId);
  const [subscribedTo, settings] = await Promise.all([
    opts.viewerId
      ? getActiveCreatorSubsFor(opts.viewerId, foreignAuthors)
      : Promise.resolve(new Set<string>()),
    getCreatorSubSettingsMap(foreignAuthors),
  ]);
  const selling = foreignAuthors.filter((a) => settings.get(a)?.enabled);
  const entitled = await entitledCreatorIds(selling);

  for (const p of gatedPosts) {
    if (p.authorId === opts.viewerId) continue; // author reads own
    if (subscribedTo.has(p.authorId)) continue; // live subscriber
    const s = settings.get(p.authorId);
    locked.set(p.id, {
      // Only a price the checkout would actually honour — a disabled or
      // lapsed creator's posts used to show "$X/mo · Subscribe" behind a
      // checkout that then refused (409).
      priceUsdCents: s?.enabled && entitled.has(p.authorId) ? s.priceUsdCents : null,
    });
  }
  return { gatedIds, locked };
}

/* ── Stream gating ────────────────────────────────────────────────── */

export async function getStreamSubscriberGates(
  streamIds: string[]
): Promise<Set<string>> {
  const set = new Set<string>();
  if (streamIds.length === 0) return set;
  try {
    const rows = await prisma.stream.findMany({
      where: { id: { in: streamIds }, subscriberGateEnabled: true },
      select: { id: true },
    });
    for (const r of rows) set.add(r.id);
  } catch {
    /* room lists call this — degrade to empty */
  }
  return set;
}

export async function setStreamSubscriberGate(
  streamId: string,
  enabled: boolean
): Promise<boolean> {
  try {
    await prisma.stream.update({
      where: { id: streamId },
      data: { subscriberGateEnabled: enabled },
    });
    return true;
  } catch {
    return false;
  }
}

/* ── Recurring monthly billing (creator-subs renewals cron) ───────── */

/** One day in ms — the prompt lead time AND the grace window. */
export const CREATOR_SUB_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * PASS A of the creator-sub renewals cron: the T-24h "your monthly
 * payment is due" nudge.
 *
 * ⚠️ THERE IS NO AUTO-DEBIT, AND THIS FUNCTION DELIBERATELY DOES NOT
 * INVENT ONE. Creator subs are USDC-only (createOrExtendCreatorSub
 * hard-codes method SOLANA) and the platform holds no custody of and no
 * SPL delegate authority over a subscriber's wallet — the only rails
 * that exist server-side are OUTBOUND hot wallets (referral payouts,
 * the Vault dispenser). So the monthly charge works exactly like the
 * Matrix badge's SOLANA tier does in
 * /api/subscriptions/cron/renewals PASS A: we notify the subscriber
 * 24h out and they pay through the existing checkout. Nothing here
 * moves money or writes a CreatorSubPayment row — a payment row is only
 * ever created against a verified on-chain signature.
 *
 * IDEMPOTENCY (no schema change available): CreatorSubscription has no
 * `renewalPromptedAt` column, so the once-per-period key is the
 * notification row itself — (recipientId = subscriber, actorId =
 * creator, type SUBSCRIPTION_RENEWAL_DUE, createdAt >= periodEnd-24h).
 * That window is exactly this period's prompt window, and the previous
 * period's prompt is ~a month older, so it can never match. actorId is
 * the CREATOR (not the subscriber, as the grace nudge below uses) so
 * the key is per subscriber-creator PAIR — a fan subscribed to two
 * creators due the same day still gets both nudges.
 * Residual risk: read-then-write, so two cron invocations running
 * literally concurrently could both insert one nudge. The blast radius
 * is a duplicate NOTIFICATION — never a duplicate charge, never a
 * period move. The DB-level backstop is a `renewalPromptedAt` column
 * (SQL in the cron route's header); do not add it here.
 */
export async function sendCreatorSubRenewalPrompts(
  limit = 500,
  // { rethrow: true } → a failed scan THROWS instead of reading as an empty
  // one. The creator-subs cron needs that: its 500 RENEWALS_FAILED branch is
  // what fires the alert, and an all-zero 200 is the silent-health failure
  // its own header was written about.
  opts?: { rethrow?: boolean }
): Promise<{
  scanned: number;
  prompted: number;
  alreadyPrompted: number;
}> {
  const now = new Date();
  const horizon = new Date(now.getTime() + CREATOR_SUB_DAY_MS);
  try {
    const due = await prisma.creatorSubscription.findMany({
      where: {
        // ACTIVE only: a GRACE_PERIOD row by definition has
        // currentPeriodEnd <= now and already got its lapse nudge from
        // runCreatorSubLifecycle, so it can't match this window anyway.
        // CANCELED / PAST_DUE / EXPIRED are never scanned — cancelling
        // stops every future nudge and every future charge, full stop.
        status: "ACTIVE",
        currentPeriodEnd: { gt: now, lte: horizon },
      },
      select: { id: true, subscriberId: true, creatorId: true, currentPeriodEnd: true },
      take: limit,
    });

    let prompted = 0;
    let alreadyPrompted = 0;
    for (const sub of due) {
      // Self-subs can't exist (checkout rejects SELF_SUB) but a
      // self-notification would be nonsense — skip defensively.
      if (sub.subscriberId === sub.creatorId) continue;
      const windowStart = new Date(
        sub.currentPeriodEnd.getTime() - CREATOR_SUB_DAY_MS
      );
      try {
        const existing = await prisma.notification.findFirst({
          where: {
            recipientId: sub.subscriberId,
            actorId: sub.creatorId,
            type: "SUBSCRIPTION_RENEWAL_DUE",
            createdAt: { gte: windowStart },
          },
          select: { id: true },
        });
        if (existing) {
          alreadyPrompted++;
          continue;
        }
        await prisma.notification.create({
          data: {
            recipientId: sub.subscriberId,
            actorId: sub.creatorId,
            type: "SUBSCRIPTION_RENEWAL_DUE",
          },
        });
        prompted++;
      } catch (e) {
        console.error(
          "[creator-subs/renewals] prompt failed for sub",
          sub.id,
          (e as Error).message
        );
      }
    }
    return { scanned: due.length, prompted, alreadyPrompted };
  } catch (e) {
    if (opts?.rethrow) throw e;
    return { scanned: 0, prompted: 0, alreadyPrompted: 0 };
  }
}

/* ── Renewal lifecycle (cron PASS D) ──────────────────────────────── */

/**
 * Perk-only lifecycle for creator subs, driven from currentPeriodEnd
 * alone (the model deliberately has no grace-deadline column):
 *   ACTIVE + period elapsed          → GRACE_PERIOD (content stays
 *     readable for the 24h catch-up day) + one SUBSCRIPTION_RENEWAL_DUE
 *     notification to the subscriber (the transition itself is the
 *     once-per-period dedupe — no prompt column needed)
 *   GRACE_PERIOD + period +24h past  → PAST_DUE (access ends)
 * Never touches User.frozenAt (nothing here ever freezes anyone), and
 * an unpaid month NEVER deletes or cancels the row — a later payment
 * revives it through createOrExtendCreatorSub.
 *
 * IDEMPOTENCY: every write is a CONDITIONAL update whose WHERE clause
 * includes the status it is moving OUT of, so a second run (or a retry
 * after a crash, or an overlap with /api/subscriptions/cron/renewals
 * PASS D, which calls this same function) matches zero rows. The
 * per-row updateMany below is a compare-and-swap: only the invocation
 * whose update reports count === 1 owns the transition and sends the
 * nudge, so concurrent runs cannot double-notify.
 */
export async function runCreatorSubLifecycle(
  // { rethrow: true } → a failure THROWS (the creator-subs cron, which must
  // answer 500). Omitted → swallowed to zeros, which is what the badge
  // renewals cron's PASS D wants so a creator-sub fault cannot fail the
  // badge passes that already committed.
  opts?: { rethrow?: boolean }
): Promise<{
  graced: number;
  lapsed: number;
}> {
  const now = new Date();
  const dayAgo = new Date(now.getTime() - CREATOR_SUB_DAY_MS);
  try {
    // Collect the about-to-grace rows first so we can notify.
    const toGrace = await prisma.creatorSubscription.findMany({
      where: { status: "ACTIVE", currentPeriodEnd: { lte: now } },
      // creatorId is load-bearing, not decoration: the notification
      // renderer distinguishes a CREATOR sub from a BADGE sub by
      // `actorId !== recipientId` (the badge/org crons set actor = the
      // recipient). Emitting actor = subscriber here made this row
      // indistinguishable from a badge notice, so a fan whose creator sub
      // lapsed was told "your Sigma badge renews in 24h" and deep-linked
      // to the $18 Matrix checkout they never bought.
      select: { id: true, subscriberId: true, creatorId: true },
      take: 500,
    });
    let graced = 0;
    for (const r of toGrace) {
      // CAS: re-assert ACTIVE inside the write. A concurrent runner
      // that already flipped this row gets count 0 and stays silent.
      const claimed = await prisma.creatorSubscription.updateMany({
        where: { id: r.id, status: "ACTIVE", currentPeriodEnd: { lte: now } },
        data: { status: "GRACE_PERIOD" },
      });
      if (claimed.count !== 1) continue;
      graced++;
      // One renewal nudge per lapse — the won transition is the dedupe.
      await prisma.notification
        .create({
          data: {
            recipientId: r.subscriberId,
            // The CREATOR, so the renderer routes this to their profile
            // (where the manage/cancel sheet lives) instead of /renew.
            actorId: r.creatorId,
            type: "SUBSCRIPTION_RENEWAL_DUE",
          },
        })
        .catch(() => {});
    }
    const lapsed = await prisma.creatorSubscription.updateMany({
      where: { status: "GRACE_PERIOD", currentPeriodEnd: { lte: dayAgo } },
      data: { status: "PAST_DUE" },
    });
    return { graced, lapsed: lapsed.count };
  } catch (e) {
    if (opts?.rethrow) throw e;
    return { graced: 0, lapsed: 0 };
  }
}
