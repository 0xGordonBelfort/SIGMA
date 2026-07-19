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
// MIGRATION LANDED (2026-07-19): the coordinated schema migration +
// client regeneration ran (docs/badge-system-migration.md), so these are
// ordinary Prisma queries now — the raw-SQL/probe bridge that carried
// the pre-migration window is retired. The graceful failure modes stay
// on purpose: referral attribution is ADVISORY, and neither a read
// hiccup nor a write failure may take down the payment path (or a feed
// render) that called it.
import { prisma } from "@/lib/prisma";

/** Mark an org USDC checkout's bookkeeping Subscription row with the
 *  explicit ORG kind (they used to inherit the retired ACCESS default).
 *  Best-effort: a failure never blocks the payment that called us. */
export async function markSubscriptionKindOrg(
  subscriptionId: string
): Promise<void> {
  await prisma.subscription
    .update({ where: { id: subscriptionId }, data: { kind: "ORG" } })
    .catch(() => {});
}

/** Ids of Subscriptions whose per-purchase referrer is `referrerId`. */
export async function listSubscriptionsReferredBy(
  referrerId: string
): Promise<string[]> {
  try {
    const rows = await prisma.subscription.findMany({
      where: { referrerId },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  } catch {
    return [];
  }
}

/** Ids of Organizations whose per-purchase referrer is `referrerId`. */
export async function listOrganizationsReferredBy(
  referrerId: string
): Promise<string[]> {
  try {
    const rows = await prisma.organization.findMany({
      where: { referrerId },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  } catch {
    return [];
  }
}

/** Bulk id -> referrerId map for Subscriptions (unset -> absent). */
export async function getSubscriptionReferrers(
  ids: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  try {
    const rows = await prisma.subscription.findMany({
      where: { id: { in: ids } },
      select: { id: true, referrerId: true },
    });
    for (const r of rows) if (r.referrerId) map.set(r.id, r.referrerId);
  } catch {
    /* advisory read — degrade to empty */
  }
  return map;
}

/** Bulk id -> referrerId map for Organizations. */
export async function getOrganizationReferrers(
  ids: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  try {
    const rows = await prisma.organization.findMany({
      where: { id: { in: ids } },
      select: { id: true, referrerId: true },
    });
    for (const r of rows) if (r.referrerId) map.set(r.id, r.referrerId);
  } catch {
    /* advisory read — degrade to empty */
  }
  return map;
}

/** Store the purchase-time referrer on a Subscription row. No-ops on
 *  null (nothing to record); failures are swallowed (advisory write —
 *  never blocks the payment path that called it). */
export async function setSubscriptionReferrer(
  subscriptionId: string,
  referrerId: string | null | undefined
): Promise<void> {
  if (!referrerId) return;
  await prisma.subscription
    .update({ where: { id: subscriptionId }, data: { referrerId } })
    .catch(() => {});
}

/** The purchase-time referrer stored on a Subscription row, or null. */
export async function getSubscriptionReferrer(
  subscriptionId: string
): Promise<string | null> {
  try {
    const row = await prisma.subscription.findUnique({
      where: { id: subscriptionId },
      select: { referrerId: true },
    });
    return row?.referrerId ?? null;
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
  await prisma.organization
    .update({ where: { id: organizationId }, data: { referrerId } })
    .catch(() => {});
}

/** The purchase-time referrer stored on an Organization row, or null. */
export async function getOrganizationReferrer(
  organizationId: string
): Promise<string | null> {
  try {
    const row = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { referrerId: true },
    });
    return row?.referrerId ?? null;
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
