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

/** One calendar month after `from`, CLAMPED to the target month's last
 *  day. Plain `setMonth(getMonth() + 1)` overflows when the target month
 *  is shorter (Jan 31 → Mar 3, Aug 31 → Oct 1), which stretches period
 *  length to 28–34 days, drifts the anniversary forward on every
 *  month-end renewal, and carries that drift into
 *  runCreatorSubLifecycle's grace/lapse dates (they key off this same
 *  currentPeriodEnd). Time-of-day is preserved. */
function addOneMonth(from: Date): Date {
  const end = new Date(from);
  const day = end.getDate();
  // Park on the 1st first so the month bump itself can't overflow.
  end.setDate(1);
  end.setMonth(end.getMonth() + 1);
  // Day 0 of the FOLLOWING month = last day of the target month.
  const daysInTarget = new Date(
    end.getFullYear(),
    end.getMonth() + 1,
    0
  ).getDate();
  end.setDate(Math.min(day, daysInTarget));
  return end;
}

/** Create or EXTEND (never duplicate — @@unique([subscriberId,
 *  creatorId])) the pair's sub after a verified payment. Early renewal
 *  stacks +1 month on the remaining period; lapsed catch-up rolls from
 *  now. Re-activation clears the status. A NEW purchase re-prices the
 *  row at the creator's current price only when the previous sub fully
 *  lapsed (PAST_DUE/CANCELED/EXPIRED); live renewals keep the
 *  grandfathered price. Returns null when the write couldn't land
 *  (callers answer 503). */
export async function createOrExtendCreatorSub(opts: {
  subscriberId: string;
  creatorId: string;
  priceUsdCents: number;
  referrerId: string | null;
}): Promise<{ id: string; currentPeriodEnd: Date } | null> {
  try {
    const existing = await getCreatorSub(opts.subscriberId, opts.creatorId);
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
      await prisma.creatorSubscription.update({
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
    const created = await prisma.creatorSubscription.create({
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
  } catch {
    return null;
  }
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

export async function insertCreatorSubPayment(opts: {
  subscriptionId: string;
  amountUsdCents: number;
  platformFeeCents: number;
  creatorNetCents: number;
  txSignature: string;
}): Promise<boolean> {
  try {
    // Upsert keyed on the unique signature = the old ON CONFLICT DO
    // NOTHING idempotency (a replayed confirm can't double-ledger).
    await prisma.creatorSubPayment.upsert({
      where: { txSignature: opts.txSignature },
      update: {},
      create: {
        subscriptionId: opts.subscriptionId,
        amountUsdCents: opts.amountUsdCents,
        platformFeeCents: opts.platformFeeCents,
        creatorNetCents: opts.creatorNetCents,
        txSignature: opts.txSignature,
      },
    });
    return true;
  } catch {
    return false;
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
    /* feeds call this — degrade to empty */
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

  for (const p of gatedPosts) {
    if (p.authorId === opts.viewerId) continue; // author reads own
    if (subscribedTo.has(p.authorId)) continue; // live subscriber
    locked.set(p.id, {
      priceUsdCents: settings.get(p.authorId)?.priceUsdCents ?? null,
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

/* ── Renewal lifecycle (cron PASS D) ──────────────────────────────── */

/**
 * Perk-only lifecycle for creator subs, driven from currentPeriodEnd
 * alone (the model deliberately has no grace-deadline column):
 *   ACTIVE + period elapsed          → GRACE_PERIOD (content stays
 *     readable for the 24h catch-up day) + one SUBSCRIPTION_RENEWAL_DUE
 *     notification to the subscriber (the transition itself is the
 *     once-per-period dedupe — no prompt column needed)
 *   GRACE_PERIOD + period +24h past  → PAST_DUE (access ends)
 * Never touches User.frozenAt (nothing here ever freezes anyone).
 */
export async function runCreatorSubLifecycle(): Promise<{
  graced: number;
  lapsed: number;
}> {
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  try {
    // Collect the about-to-grace rows first so we can notify.
    const toGrace = await prisma.creatorSubscription.findMany({
      where: { status: "ACTIVE", currentPeriodEnd: { lte: now } },
      select: { id: true, subscriberId: true },
      take: 500,
    });
    let graced = 0;
    if (toGrace.length) {
      await prisma.creatorSubscription.updateMany({
        where: { id: { in: toGrace.map((r) => r.id) } },
        data: { status: "GRACE_PERIOD" },
      });
      graced = toGrace.length;
      // One renewal nudge per lapse — the status transition dedupes.
      for (const r of toGrace) {
        await prisma.notification
          .create({
            data: {
              recipientId: r.subscriberId,
              actorId: r.subscriberId,
              type: "SUBSCRIPTION_RENEWAL_DUE",
            },
          })
          .catch(() => {});
      }
    }
    const lapsed = await prisma.creatorSubscription.updateMany({
      where: { status: "GRACE_PERIOD", currentPeriodEnd: { lte: dayAgo } },
      data: { status: "PAST_DUE" },
    });
    return { graced, lapsed: lapsed.count };
  } catch {
    return { graced: 0, lapsed: 0 };
  }
}
