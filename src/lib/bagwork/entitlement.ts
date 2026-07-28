import "server-only";

// Bag Work — "can this user post a bounty?" (paid subscribers + founders).
//
// There is NO UserBadge table in this app — badge/entitlement state is
// always DERIVED live from Subscription + Organization + OrganizationMember
// (see src/lib/badges.ts). This helper mirrors badges.ts' three badge
// predicates VERBATIM so "I have the checkmark" and "I can post a bounty"
// never diverge. (subscriptionPerks.ts is deliberately NOT the mirror
// anymore: the 2x Diamond multiplier is org-tier-only, while bounty
// posting — like the badge — stays a perk of ALL three paid tiers.)
//
// Access = ANY of:
//   • MATRIX   — Subscription.kind GREEN_MATRIX, status ACTIVE|GRACE_PERIOD ($18/mo)
//   • GOLD_ORG — Organization.ownerId === user, status ACTIVE ($99/mo base)
//   • DELTA    — ACTIVE OrganizationMember of an ACTIVE org ($9/seat/mo)
//   • FOUNDER  — isAdmin / FOUNDER_EMAIL (product decision 2026-07-08: founders
//                bypass the paywall; this is the one non-precedented branch)
//   • WHITELIST — an OrgWhitelistEntry for this user. The founder grants
//                affiliate access by @handle WITHOUT payment; the row is the
//                grant. Mirrored in badges.ts so the Δ mark and the
//                entitlement can never disagree.

import { prisma } from "@/lib/prisma";
import { isAdminUser } from "@/lib/admin";
import type { BagWorkEligibility } from "./types";

export async function canPostBounty(
  userId: string | null | undefined
): Promise<BagWorkEligibility> {
  if (!userId) return { ok: false, reason: "UNAUTHENTICATED" };

  const [user, matrixSub, ownedOrg, membership, whitelisted] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isAdmin: true, email: true },
    }),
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
    prisma.organizationMember.findFirst({
      where: {
        userId,
        status: "ACTIVE",
        organization: { status: "ACTIVE" },
      },
      select: { id: true },
    }),
    prisma.orgWhitelistEntry.findUnique({
      where: { userId },
      select: { id: true },
    }),
  ]);

  // Founder/admin bypass first (product decision), then the paid tiers in
  // the same priority order the badge UI renders them.
  if (isAdminUser(user)) return { ok: true, via: "FOUNDER" };
  if (matrixSub) return { ok: true, via: "MATRIX" };
  if (ownedOrg) return { ok: true, via: "GOLD_ORG" };
  if (membership) return { ok: true, via: "DELTA" };
  // Founder-granted, unpaid. Last so a real paid tier is reported when the
  // user has both — the badge UI keys off `via` for what to render.
  if (whitelisted) return { ok: true, via: "WHITELIST" };

  return { ok: false, reason: "NOT_SUBSCRIBED" };
}
