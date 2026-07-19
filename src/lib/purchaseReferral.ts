import "server-only";

// Per-purchase referral attribution accessors — the badge checkouts let
// the buyer name a referrer PER PURCHASE; that referrer is stored on the
// purchased thing itself (Subscription.referrerId / Organization.referrerId)
// and rides its renewals. The signup Affiliate row keeps recording "who
// referred the signup" (prefill default + signup bonus) but has lost
// payout AUTHORITY for badge subscriptions — payout writers resolve the
// payee via resolvePayoutPayee() below (per-row referrer first, signup
// Affiliate as the legacy fallback).
//
// ⚠️ TODO(referral-migration): every raw-SQL accessor in this file is a
// TEMPORARY bridge. `referrerId` exists in prisma/schema.prisma but the
// SHARED generated client is intentionally stale — regenerating from a
// worktree poisons the client's embedded .env path (hard rule), so
// `npx prisma db push && npx prisma generate` must run FROM THE PRIMARY
// CHECKOUT during a quiet window (exact steps: docs/referral-migration.md).
// Until then:
//   • the generated client rejects `referrerId` in normal queries, so
//     reads/writes go through $queryRawUnsafe/$executeRawUnsafe;
//   • the COLUMN may not exist in the database yet, so every accessor
//     probes information_schema once (cached) and no-ops/nulls out
//     gracefully — nothing may 500 on an un-migrated DB. Pre-migration,
//     first payments still honor the buyer's entered referrer (it rides
//     the request / Stripe metadata); only cross-renewal persistence
//     waits for the column.
// AFTER the migration: replace these with ordinary prisma field access
// and delete the probes.
import { prisma } from "@/lib/prisma";

/** table -> "referrerId column exists" probe result, cached per process. */
const columnReady = new Map<string, Promise<boolean>>();

function referrerColumnExists(table: "Subscription" | "Organization") {
  let probe = columnReady.get(table);
  if (!probe) {
    probe = prisma
      .$queryRawUnsafe<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = $1 AND column_name = 'referrerId'
         ) AS "exists"`,
        table
      )
      .then((rows) => !!rows[0]?.exists)
      .catch(() => false);
    columnReady.set(table, probe);
  }
  return probe;
}

/** Store the purchase-time referrer on a Subscription row. No-ops when
 *  the column hasn't been migrated yet, or referrerId is null. */
export async function setSubscriptionReferrer(
  subscriptionId: string,
  referrerId: string | null | undefined
): Promise<void> {
  if (!referrerId) return;
  if (!(await referrerColumnExists("Subscription"))) return;
  await prisma
    .$executeRawUnsafe(
      `UPDATE "Subscription" SET "referrerId" = $1 WHERE "id" = $2`,
      referrerId,
      subscriptionId
    )
    .catch(() => {});
}

/** The purchase-time referrer stored on a Subscription row, or null
 *  (unset, or pre-migration). */
export async function getSubscriptionReferrer(
  subscriptionId: string
): Promise<string | null> {
  if (!(await referrerColumnExists("Subscription"))) return null;
  try {
    const rows = await prisma.$queryRawUnsafe<{ referrerId: string | null }[]>(
      `SELECT "referrerId" FROM "Subscription" WHERE "id" = $1`,
      subscriptionId
    );
    return rows[0]?.referrerId ?? null;
  } catch {
    return null;
  }
}

/** Store the purchase-time referrer on an Organization row. */
export async function setOrganizationReferrer(
  organizationId: string,
  referrerId: string | null | undefined
): Promise<void> {
  if (!referrerId) return;
  if (!(await referrerColumnExists("Organization"))) return;
  await prisma
    .$executeRawUnsafe(
      `UPDATE "Organization" SET "referrerId" = $1 WHERE "id" = $2`,
      referrerId,
      organizationId
    )
    .catch(() => {});
}

/** The purchase-time referrer stored on an Organization row, or null. */
export async function getOrganizationReferrer(
  organizationId: string
): Promise<string | null> {
  if (!(await referrerColumnExists("Organization"))) return null;
  try {
    const rows = await prisma.$queryRawUnsafe<{ referrerId: string | null }[]>(
      `SELECT "referrerId" FROM "Organization" WHERE "id" = $1`,
      organizationId
    );
    return rows[0]?.referrerId ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve who a payment's AffiliatePayout should pay, in priority order:
 *   1. the referrer named for THIS purchase (request input on the USDC
 *      rails / checkout metadata on Stripe),
 *   2. the referrer stored on the purchased row (previous purchase-time
 *      entry riding the renewals),
 *   3. the signup Affiliate row (LEGACY fallback only — rows/purchases
 *      that never named anyone).
 * Self-referrals are dropped at every level.
 */
export function resolvePayoutPayee(opts: {
  buyerId: string;
  purchaseReferrerId?: string | null;
  storedReferrerId?: string | null;
  signupReferrerId?: string | null;
}): string | null {
  const pick =
    opts.purchaseReferrerId || opts.storedReferrerId || opts.signupReferrerId;
  return pick && pick !== opts.buyerId ? pick : null;
}

/**
 * AffiliatePayout.affiliateId is a REQUIRED FK — every payout must
 * anchor on an Affiliate row. Under per-purchase attribution the payee
 * may differ from (or predate) the buyer's signup Affiliate row, so:
 *   • buyer has an Affiliate row → reuse it as the FK anchor (payeeId
 *     on the payout carries the actual recipient — the schema comment
 *     marks payeeId as the denormalized query/payout field);
 *   • buyer has none → create one pointing at the payee (these buyers
 *     had no signup attribution, so nothing is overwritten — and the
 *     row doubles as the future prefill default).
 * Returns the anchor row's id, or null when anchoring failed (payout
 * caller should then skip rather than 500).
 *
 * ⚠️ Recorded modeling wart (needs a phase-2 schema pass): when the
 * anchor row's referrerId differs from the payout's payeeId, per-
 * AFFILIATE grouping over payouts misattributes — group by payeeId
 * instead. Making AffiliatePayout.affiliateId nullable (or giving it a
 * real per-payout referrer FK) was NOT authorized for this phase.
 */
export async function ensurePayoutAnchor(
  buyerId: string,
  payeeId: string
): Promise<string | null> {
  try {
    const existing = await prisma.affiliate.findUnique({
      where: { referredId: buyerId },
      select: { id: true },
    });
    if (existing) return existing.id;
    const payee = await prisma.user.findUnique({
      where: { id: payeeId },
      select: { referralCode: true },
    });
    if (!payee) return null;
    const created = await prisma.affiliate.upsert({
      where: { referredId: buyerId },
      update: {},
      create: {
        referrerId: payeeId,
        referredId: buyerId,
        code: payee.referralCode,
      },
      select: { id: true },
    });
    return created.id;
  } catch {
    return null;
  }
}
