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
// CHECKOUT during a quiet window (exact steps: docs/badge-system-migration.md).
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
import { pgEnumValueExists } from "@/lib/pgProbe";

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

/** Mark an org USDC checkout's bookkeeping Subscription row with the
 *  explicit ORG kind (P2 audit cleanup — they used to inherit the
 *  retired ACCESS default). The stale Prisma client rejects unknown
 *  enum values, so this is raw SQL gated on the enum label existing
 *  (added by the consolidated migration); pre-migration it no-ops and
 *  the row keeps the ACCESS default — harmless, badges key on
 *  GREEN_MATRIX only. */
export async function markSubscriptionKindOrg(
  subscriptionId: string
): Promise<void> {
  if (!(await pgEnumValueExists("SubscriptionKind", "ORG"))) return;
  await prisma
    .$executeRawUnsafe(
      `UPDATE "Subscription" SET "kind" = 'ORG'::"SubscriptionKind" WHERE "id" = $1`,
      subscriptionId
    )
    .catch(() => {});
}

/** Ids of Subscriptions whose per-purchase referrer is `referrerId`.
 *  Empty pre-migration (the fallback attribution comes from the signup
 *  Affiliate rows, which callers query normally). */
export async function listSubscriptionsReferredBy(
  referrerId: string
): Promise<string[]> {
  if (!(await referrerColumnExists("Subscription"))) return [];
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "Subscription" WHERE "referrerId" = $1`,
      referrerId
    );
    return rows.map((r) => r.id);
  } catch {
    return [];
  }
}

/** Ids of Organizations whose per-purchase referrer is `referrerId`. */
export async function listOrganizationsReferredBy(
  referrerId: string
): Promise<string[]> {
  if (!(await referrerColumnExists("Organization"))) return [];
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "Organization" WHERE "referrerId" = $1`,
      referrerId
    );
    return rows.map((r) => r.id);
  } catch {
    return [];
  }
}

/** Bulk id -> referrerId map for Subscriptions (missing/unset -> absent
 *  from the map). Empty pre-migration. */
export async function getSubscriptionReferrers(
  ids: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  if (!(await referrerColumnExists("Subscription"))) return map;
  try {
    const rows = await prisma.$queryRawUnsafe<
      { id: string; referrerId: string | null }[]
    >(
      `SELECT "id", "referrerId" FROM "Subscription" WHERE "id" = ANY($1::text[])`,
      ids
    );
    for (const r of rows) if (r.referrerId) map.set(r.id, r.referrerId);
  } catch {
    /* graceful */
  }
  return map;
}

/** Bulk id -> referrerId map for Organizations. */
export async function getOrganizationReferrers(
  ids: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  if (!(await referrerColumnExists("Organization"))) return map;
  try {
    const rows = await prisma.$queryRawUnsafe<
      { id: string; referrerId: string | null }[]
    >(
      `SELECT "id", "referrerId" FROM "Organization" WHERE "id" = ANY($1::text[])`,
      ids
    );
    for (const r of rows) if (r.referrerId) map.set(r.id, r.referrerId);
  } catch {
    /* graceful */
  }
  return map;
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
