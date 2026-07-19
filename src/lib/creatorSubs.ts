import "server-only";

// Creator subscriptions (badge-billing phase 3) — raw-SQL bridge + the
// entitlement helpers. ALL access to the new tables/columns
// (CreatorSubSettings / CreatorSubscription / CreatorSubPayment,
// Post.audience, Stream.subscriberGateEnabled) goes through here: the
// shared Prisma client is intentionally stale and the DB may not be
// migrated yet, so every accessor probes information_schema (pgProbe)
// and no-ops / returns empties pre-migration — :3060 demos what it can
// and nothing 500s. Coordinated migration:
// docs/badge-system-migration.md. TODO(badge-migration): replace with
// ordinary Prisma access once the client is regenerated.
//
// Entitlement rules (locked decisions):
//   • ENABLING creator subs requires a live badge: GREEN_MATRIX sub
//     (ACTIVE|GRACE_PERIOD) OR ownership of an ACTIVE org. A Delta
//     seat does NOT qualify. Mirrors badges.ts' where-clauses.
//   • VIEWING gated content: the author, plus subscribers whose row is
//     ACTIVE or GRACE_PERIOD (grace keeps content readable — the same
//     perk rule the badge tiers follow).
import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { pgColumnExists, pgTableExists } from "@/lib/pgProbe";

const LIVE = `('ACTIVE'::"SubscriptionStatus", 'GRACE_PERIOD'::"SubscriptionStatus")`;

/** All three creator-sub tables present? (They migrate together.) */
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

/** Batch settings lookup — ONLY enabled creators land in the map. */
export async function getCreatorSubSettingsMap(
  userIds: string[]
): Promise<Map<string, CreatorSubSettingsRow>> {
  const map = new Map<string, CreatorSubSettingsRow>();
  if (userIds.length === 0) return map;
  if (!(await creatorSubsMigrated())) return map;
  try {
    const rows = await prisma.$queryRawUnsafe<
      { userId: string; enabled: boolean; priceUsdCents: number }[]
    >(
      `SELECT "userId", "enabled", "priceUsdCents"
       FROM "CreatorSubSettings" WHERE "userId" = ANY($1::text[])`,
      userIds
    );
    for (const r of rows) {
      map.set(r.userId, {
        enabled: r.enabled,
        priceUsdCents: r.priceUsdCents,
      });
    }
  } catch {
    /* graceful */
  }
  return map;
}

/** Upsert the creator's settings. Returns false pre-migration (callers
 *  answer 503 NOT_MIGRATED). Price changes GRANDFATHER existing subs —
 *  their rows carry the price they were sold at. */
export async function upsertCreatorSubSettings(
  userId: string,
  enabled: boolean,
  priceUsdCents: number
): Promise<boolean> {
  if (!(await creatorSubsMigrated())) return false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "CreatorSubSettings" ("userId", "enabled", "priceUsdCents", "updatedAt")
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT ("userId")
       DO UPDATE SET "enabled" = $2, "priceUsdCents" = $3, "updatedAt" = NOW()`,
      userId,
      enabled,
      priceUsdCents
    );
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
  if (!(await creatorSubsMigrated())) return null;
  try {
    const rows = await prisma.$queryRawUnsafe<CreatorSubRow[]>(
      `SELECT "id", "subscriberId", "creatorId", "status"::text AS "status",
              "priceUsdCents", "currentPeriodEnd", "referrerId"
       FROM "CreatorSubscription"
       WHERE "subscriberId" = $1 AND "creatorId" = $2`,
      subscriberId,
      creatorId
    );
    return rows[0] ?? null;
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
  if (!(await creatorSubsMigrated())) return set;
  try {
    const rows = await prisma.$queryRawUnsafe<{ creatorId: string }[]>(
      `SELECT "creatorId" FROM "CreatorSubscription"
       WHERE "subscriberId" = $1 AND "creatorId" = ANY($2::text[])
         AND "status" IN ${LIVE}`,
      viewerId,
      creatorIds
    );
    for (const r of rows) set.add(r.creatorId);
  } catch {
    /* graceful */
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
  if (!(await creatorSubsMigrated())) return 0;
  try {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT COUNT(*)::bigint AS "n" FROM "CreatorSubscription"
       WHERE "creatorId" = $1 AND "status" IN ${LIVE}`,
      creatorId
    );
    return Number(rows[0]?.n ?? 0n);
  } catch {
    return 0;
  }
}

/** Create or EXTEND (never duplicate — @@unique([subscriberId,
 *  creatorId])) the pair's sub after a verified payment. Early renewal
 *  stacks +1 month on the remaining period; lapsed catch-up rolls from
 *  now. Re-activation clears the status. A NEW purchase re-prices the
 *  row at the creator's current price only when the previous sub fully
 *  lapsed (PAST_DUE/CANCELED/EXPIRED); live renewals keep the
 *  grandfathered price. Returns null pre-migration. */
export async function createOrExtendCreatorSub(opts: {
  subscriberId: string;
  creatorId: string;
  priceUsdCents: number;
  referrerId: string | null;
}): Promise<{ id: string; currentPeriodEnd: Date } | null> {
  if (!(await creatorSubsMigrated())) return null;
  try {
    const existing = await getCreatorSub(opts.subscriberId, opts.creatorId);
    if (existing) {
      const now = new Date();
      const wasLive =
        existing.status === "ACTIVE" || existing.status === "GRACE_PERIOD";
      const base =
        existing.currentPeriodEnd > now
          ? new Date(existing.currentPeriodEnd)
          : now;
      const end = new Date(base);
      end.setMonth(end.getMonth() + 1);
      await prisma.$executeRawUnsafe(
        `UPDATE "CreatorSubscription"
         SET "status" = 'ACTIVE'::"SubscriptionStatus",
             "currentPeriodEnd" = $2,
             "priceUsdCents" = $3,
             "referrerId" = COALESCE($4, "referrerId"),
             "updatedAt" = NOW()
         WHERE "id" = $1`,
        existing.id,
        end,
        wasLive ? existing.priceUsdCents : opts.priceUsdCents,
        opts.referrerId
      );
      return { id: existing.id, currentPeriodEnd: end };
    }
    const id = randomUUID();
    const end = new Date();
    end.setMonth(end.getMonth() + 1);
    await prisma.$executeRawUnsafe(
      `INSERT INTO "CreatorSubscription"
         ("id", "subscriberId", "creatorId", "status", "method",
          "priceUsdCents", "currentPeriodEnd", "referrerId", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 'ACTIVE'::"SubscriptionStatus",
               'SOLANA'::"PaymentMethod", $4, $5, $6, NOW(), NOW())`,
      id,
      opts.subscriberId,
      opts.creatorId,
      opts.priceUsdCents,
      end,
      opts.referrerId
    );
    return { id, currentPeriodEnd: end };
  } catch {
    return null;
  }
}

/** Immediate cancel (USDC has no biller to notify). Idempotent. */
export async function cancelCreatorSub(
  subscriberId: string,
  creatorId: string
): Promise<boolean> {
  if (!(await creatorSubsMigrated())) return false;
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE "CreatorSubscription"
       SET "status" = 'CANCELED'::"SubscriptionStatus", "updatedAt" = NOW()
       WHERE "subscriberId" = $1 AND "creatorId" = $2
         AND "status" IN ${LIVE}`,
      subscriberId,
      creatorId
    );
    return true;
  } catch {
    return false;
  }
}

/* ── Payments ledger ──────────────────────────────────────────────── */

export async function creatorSubPaymentExists(
  txSignature: string
): Promise<boolean> {
  if (!(await creatorSubsMigrated())) return false;
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "CreatorSubPayment" WHERE "txSignature" = $1`,
      txSignature
    );
    return rows.length > 0;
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
  if (!(await creatorSubsMigrated())) return false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "CreatorSubPayment"
         ("id", "subscriptionId", "amountUsdCents", "platformFeeCents",
          "creatorNetCents", "txSignature", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT ("txSignature") DO NOTHING`,
      randomUUID(),
      opts.subscriptionId,
      opts.amountUsdCents,
      opts.platformFeeCents,
      opts.creatorNetCents,
      opts.txSignature
    );
    return true;
  } catch {
    return false;
  }
}

/* ── Post gating ──────────────────────────────────────────────────── */

/** Which of these posts are SUBSCRIBERS-audience. Empty pre-migration
 *  (no gated post can exist before the column does). */
export async function getGatedPostIds(
  postIds: string[]
): Promise<Set<string>> {
  const set = new Set<string>();
  if (postIds.length === 0) return set;
  if (!(await pgColumnExists("Post", "audience"))) return set;
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "Post"
       WHERE "id" = ANY($1::text[]) AND "audience" = 'SUBSCRIBERS'::"PostAudience"`,
      postIds
    );
    for (const r of rows) set.add(r.id);
  } catch {
    /* graceful */
  }
  return set;
}

export async function setPostAudience(
  postId: string,
  audience: "PUBLIC" | "SUBSCRIBERS"
): Promise<boolean> {
  if (!(await pgColumnExists("Post", "audience"))) return false;
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE "Post" SET "audience" = $2::"PostAudience" WHERE "id" = $1`,
      postId,
      audience
    );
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
 * to show on locked cards. Bridge queries are page-scoped and batched;
 * pre-migration everything is empty and redaction is vacuous.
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
  if (!(await pgColumnExists("Stream", "subscriberGateEnabled"))) return set;
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "Stream"
       WHERE "id" = ANY($1::text[]) AND "subscriberGateEnabled" = true`,
      streamIds
    );
    for (const r of rows) set.add(r.id);
  } catch {
    /* graceful */
  }
  return set;
}

export async function setStreamSubscriberGate(
  streamId: string,
  enabled: boolean
): Promise<boolean> {
  if (!(await pgColumnExists("Stream", "subscriberGateEnabled"))) return false;
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE "Stream" SET "subscriberGateEnabled" = $2 WHERE "id" = $1`,
      streamId,
      enabled
    );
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
  if (!(await creatorSubsMigrated())) return { graced: 0, lapsed: 0 };
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  try {
    // Collect the about-to-grace rows first so we can notify.
    const toGrace = await prisma.$queryRawUnsafe<
      { id: string; subscriberId: string }[]
    >(
      `SELECT "id", "subscriberId" FROM "CreatorSubscription"
       WHERE "status" = 'ACTIVE'::"SubscriptionStatus"
         AND "currentPeriodEnd" <= NOW()
       LIMIT 500`
    );
    let graced = 0;
    if (toGrace.length) {
      await prisma.$executeRawUnsafe(
        `UPDATE "CreatorSubscription"
         SET "status" = 'GRACE_PERIOD'::"SubscriptionStatus", "updatedAt" = NOW()
         WHERE "id" = ANY($1::text[])`,
        toGrace.map((r) => r.id)
      );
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
    const lapsed = await prisma.$executeRawUnsafe(
      `UPDATE "CreatorSubscription"
       SET "status" = 'PAST_DUE'::"SubscriptionStatus", "updatedAt" = NOW()
       WHERE "status" = 'GRACE_PERIOD'::"SubscriptionStatus"
         AND "currentPeriodEnd" <= $1`,
      dayAgo
    );
    return { graced, lapsed };
  } catch {
    return { graced: 0, lapsed: 0 };
  }
}
