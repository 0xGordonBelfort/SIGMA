// Helper for fetching badges shown next to a username throughout the UI.
//
// Visibility rules (single source of truth — every render path goes through
// this function):
//
//   FOUNDER  → gold check + the founder's custom uploaded badge.
//              Only granted when User.email matches FOUNDER_EMAIL exactly.
//              isAdmin alone is NOT enough (admins can be moderators without
//              being the founder).
//   ORG      → organization membership badge.
//              Only granted when BOTH the OrganizationMember and the
//              Organization itself are status: "ACTIVE" — i.e. the org has
//              paid for the badge program. Inactive / unpaid orgs render
//              no badges on their members.
//
// All other users render no badges. There is no third "verified" path —
// individual subscriptions don't unlock checkmarks on Sigma; you either
// founded the platform or paid into an organization's badge program.
import { prisma } from "@/lib/prisma";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { FOUNDER_EMAIL } from "@/lib/admin";

export async function getBadgesForUsers(
  userIds: string[]
): Promise<Map<string, UserBadge[]>> {
  if (userIds.length === 0) return new Map();

  // Pull org memberships + the user rows themselves (so we can see who's the founder)
  const [memberships, users] = await Promise.all([
    prisma.organizationMember.findMany({
      where: {
        userId: { in: userIds },
        status: "ACTIVE",
        organization: { status: "ACTIVE" },
      },
      select: {
        userId: true,
        organization: {
          select: { slug: true, name: true, badgeUrl: true },
        },
      },
    }),
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: {
        id: true,
        email: true,
        isAdmin: true,
        founderBadgeUrl: true,
      },
    }),
  ]);

  const map = new Map<string, UserBadge[]>();

  // Founder badge — gold check + custom image. Strictly identified by
  // FOUNDER_EMAIL. isAdmin is intentionally NOT a path here so promoted
  // moderators don't accidentally surface a founder checkmark to viewers.
  for (const u of users) {
    const isFounder =
      !!u.email && u.email.toLowerCase() === FOUNDER_EMAIL;
    if (isFounder) {
      const arr = map.get(u.id) ?? [];
      arr.push({
        kind: "FOUNDER",
        orgSlug: "_founder",
        orgName: "Founder",
        badgeUrl: u.founderBadgeUrl ?? null,
        goldCheck: true,
      });
      map.set(u.id, arr);
    }
  }

  // Org membership badges — no gold check on individual members
  for (const m of memberships) {
    const arr = map.get(m.userId) ?? [];
    arr.push({
      kind: "ORG",
      orgSlug: m.organization.slug,
      orgName: m.organization.name,
      badgeUrl: m.organization.badgeUrl,
    });
    map.set(m.userId, arr);
  }

  return map;
}

export async function getBadgesForUser(userId: string): Promise<UserBadge[]> {
  const map = await getBadgesForUsers([userId]);
  return map.get(userId) ?? [];
}

/**
 * Build the badge displayed next to an organization's NAME (e.g. on /orgs/[slug]
 * or anywhere we show the org itself, not a member of it). Orgs always get the
 * gold check + their own badge.
 */
export function buildOrgBadge(org: {
  slug: string;
  name: string;
  badgeUrl: string | null;
}): UserBadge {
  return {
    kind: "ORG",
    orgSlug: org.slug,
    orgName: org.name,
    badgeUrl: org.badgeUrl,
    goldCheck: true,
  };
}
