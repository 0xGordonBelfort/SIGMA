// Subscription perks — the 2x Diamond rewards multiplier carried by the
// ORG badge tiers only:
//
//   • Gold  — OWNER of an ACTIVE organization ($99/mo base)
//   • Delta — ACTIVE member of an ACTIVE organization ($9/seat/mo)
//
// The personal GREEN_MATRIX tier ($18/mo) deliberately does NOT grant
// the multiplier — it buys the hollow matrix-green badge only (product
// decision, badge-billing phase 1, 2026-07). Don't re-add a Matrix
// predicate here without an explicit product go.
//
// Either org perk doubles the user's Diamond Points; they do NOT stack
// (owner + seat is still 2x, not 4x). Everyone else earns at 1x.
//
// The batched form runs a FIXED number of queries (2) regardless of how
// many userIds are passed — leaderboard-scale callers pay the same query
// budget as a single-profile lookup. Keep it that way: never add a
// per-user loop here.
//
// NOTE: deliberately no `import "server-only"` — this module is imported
// by src/lib/points.ts, which client components also import for the
// POINTS table / formatPoints helpers. The prisma import tree-shakes out
// of client bundles the same way it already does for points.ts itself.
import { prisma } from "@/lib/prisma";

/** Multiplier applied to a subscribed user's Diamond Points total. */
export const SUBSCRIBER_DIAMOND_MULTIPLIER = 2;

/**
 * Batched multiplier lookup: userId -> 2 for users covered by an ORG
 * badge tier (Gold owner / Delta seat), 1 otherwise — a GREEN_MATRIX
 * subscription alone stays at 1. Every requested id is present in the
 * result. Exactly 2 queries, independent of userIds.length.
 */
export async function getDiamondMultipliers(
  userIds: string[]
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (userIds.length === 0) return map;
  for (const id of userIds) map.set(id, 1);

  const [ownedOrgs, memberships] = await Promise.all([
    // 1) Owners of orgs whose base subscription is paid up.
    prisma.organization.findMany({
      where: { ownerId: { in: userIds }, status: "ACTIVE" },
      select: { ownerId: true },
    }),
    // 2) Paid seats: ACTIVE membership in an ACTIVE org.
    prisma.organizationMember.findMany({
      where: {
        userId: { in: userIds },
        status: "ACTIVE",
        organization: { status: "ACTIVE" },
      },
      select: { userId: true },
    }),
  ]);

  for (const o of ownedOrgs) map.set(o.ownerId, SUBSCRIBER_DIAMOND_MULTIPLIER);
  for (const m of memberships) map.set(m.userId, SUBSCRIBER_DIAMOND_MULTIPLIER);

  return map;
}

/** Single-user convenience wrapper over the batched lookup. */
export async function getDiamondMultiplier(userId: string): Promise<number> {
  const map = await getDiamondMultipliers([userId]);
  return map.get(userId) ?? 1;
}
