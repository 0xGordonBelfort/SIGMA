// Subscription perks — the 2x Diamond rewards multiplier shared by all
// three paid badge tiers:
//
//   • GREEN_MATRIX personal sub ($18/mo) in ACTIVE or GRACE_PERIOD status
//   • OWNER of an ACTIVE organization ($99/mo base)
//   • ACTIVE member of an ACTIVE organization ($9/seat/mo)
//
// Any one of them doubles the user's Diamond Points; they do NOT stack
// (owner + matrix is still 2x, not 4x). Everyone else earns at 1x.
//
// The batched form runs a FIXED number of queries (3) regardless of how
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
 * Batched multiplier lookup: userId -> 2 for users covered by ANY paid
 * badge tier, 1 otherwise. Every requested id is present in the result.
 * Exactly 3 queries, independent of userIds.length.
 */
export async function getDiamondMultipliers(
  userIds: string[]
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (userIds.length === 0) return map;
  for (const id of userIds) map.set(id, 1);

  const [matrixSubs, ownedOrgs, memberships] = await Promise.all([
    // 1) Live personal Matrix subscriptions (grace window still counts —
    //    the perk dies only when the sub actually lapses).
    prisma.subscription.findMany({
      where: {
        userId: { in: userIds },
        kind: "GREEN_MATRIX",
        status: { in: ["ACTIVE", "GRACE_PERIOD"] },
      },
      select: { userId: true },
    }),
    // 2) Owners of orgs whose base subscription is paid up.
    prisma.organization.findMany({
      where: { ownerId: { in: userIds }, status: "ACTIVE" },
      select: { ownerId: true },
    }),
    // 3) Paid seats: ACTIVE membership in an ACTIVE org.
    prisma.organizationMember.findMany({
      where: {
        userId: { in: userIds },
        status: "ACTIVE",
        organization: { status: "ACTIVE" },
      },
      select: { userId: true },
    }),
  ]);

  for (const s of matrixSubs) map.set(s.userId, SUBSCRIBER_DIAMOND_MULTIPLIER);
  for (const o of ownedOrgs) map.set(o.ownerId, SUBSCRIBER_DIAMOND_MULTIPLIER);
  for (const m of memberships) map.set(m.userId, SUBSCRIBER_DIAMOND_MULTIPLIER);

  return map;
}

/** Single-user convenience wrapper over the batched lookup. */
export async function getDiamondMultiplier(userId: string): Promise<number> {
  const map = await getDiamondMultipliers([userId]);
  return map.get(userId) ?? 1;
}
