// Helper for fetching badges shown next to a username throughout the UI.
//
// Visibility rules (single source of truth — every render path goes through
// this function):
//
//   FOUNDER      → gold check + the founder's custom uploaded badge.
//                  Only granted when User.email matches FOUNDER_EMAIL exactly.
//                  isAdmin alone is NOT enough (admins can be moderators
//                  without being the founder).
//   ORG owner    → gold check ($99/mo org base subscription). Granted to the
//                  Organization.ownerId of every ACTIVE org, alongside the
//                  org's custom image badge.
//   DELTA        → Δ team-seat mark ($9/seat/mo). Granted when BOTH the
//                  OrganizationMember and the Organization itself are
//                  status: "ACTIVE" — i.e. the org has paid for the badge
//                  program AND the seat. Members keep the org's custom image
//                  badge next to the Δ; they do NOT get the gold check (that
//                  is owner-only). Inactive / unpaid orgs render no badges
//                  on their members.
//   GREEN_MATRIX → hollow matrix-green checkmark ($18/mo personal Matrix
//                  subscription). Granted while the user has a Subscription
//                  of kind GREEN_MATRIX in ACTIVE or GRACE_PERIOD status.
//   PLATFORM_DELTA → Δ-family mark for one of the fixed platform slots
//                  (Sigma itself, or the second company). Founder-GRANTED,
//                  never billed — there is no subscription behind it. A user
//                  can hold one per slot, so this source is the reason the Δ
//                  family renders more than one mark (see MAX_DELTAS in
//                  BadgeIcon).
//
// All other users render no badges. (The old rule that individual
// subscriptions never unlock checkmarks is repealed — the Matrix tier is
// exactly that; see the badge-revenue directive.)
import { prisma } from "@/lib/prisma";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { FOUNDER_EMAIL } from "@/lib/admin";
import {
  getPlatformDeltasForUsers,
  type PlatformDeltaSlotKey,
} from "@/lib/platformDelta";

/** One platform-Δ mark as returned by getPlatformDeltasForUsers. Spelled out
 *  here only so the defensive `.catch` below can hand back a same-shaped empty
 *  Map instead of widening the tuple element to `Map<unknown, unknown>`. */
type PlatformDeltaMark = {
  slot: PlatformDeltaSlotKey;
  label: string;
  badgeUrl: string | null;
};

/** Stable per-slot sentinel slug. UserBadge has no id, and BadgeIcon keys on
 *  `kind:orgSlug` — so the two slots MUST derive distinct slugs or React sees
 *  a duplicate key and BadgeRow's dedupe drops the second grant. Underscore
 *  prefix matches the other synthetic slugs (`_founder`, `_matrix`). */
function platformDeltaSlug(slot: PlatformDeltaSlotKey): string {
  return `_delta_${slot.toLowerCase()}`;
}

export async function getBadgesForUsers(
  userIds: string[]
): Promise<Map<string, UserBadge[]>> {
  if (userIds.length === 0) return new Map();

  // One batched query per badge source — org memberships, owned orgs,
  // live Matrix subscriptions, the user rows themselves (so we can
  // see who's the founder), and the granted platform Δs. Never per-user loops.
  const [memberships, ownedOrgs, matrixSubs, users, platformDeltas] =
    await Promise.all([
      prisma.organizationMember.findMany({
        where: {
          userId: { in: userIds },
          status: "ACTIVE",
          organization: { status: "ACTIVE" },
        },
        select: {
          userId: true,
          organization: {
            select: { slug: true, name: true, badgeUrl: true, ownerId: true },
          },
        },
      }),
      prisma.organization.findMany({
        where: { ownerId: { in: userIds }, status: "ACTIVE" },
        select: { slug: true, name: true, badgeUrl: true, ownerId: true },
      }),
      prisma.subscription.findMany({
        where: {
          userId: { in: userIds },
          kind: "GREEN_MATRIX",
          status: { in: ["ACTIVE", "GRACE_PERIOD"] },
        },
        select: { userId: true },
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
      // Granted platform Δs. Its own module because the grant tables ship
      // behind a migration that is not applied yet — a missing table must
      // degrade to "nobody holds a platform Δ", never blank out every other
      // badge on the page. getBadgesForUsers is on the feed hot path
      // (src/lib/posts.ts), so this stays inside the same fan-out.
      getPlatformDeltasForUsers(userIds).catch(
        () => new Map<string, PlatformDeltaMark[]>()
      ),
    ]);

  const map = new Map<string, UserBadge[]>();

  // Founder badge — gold check + custom image. Strictly identified by
  // FOUNDER_EMAIL. isAdmin is intentionally NOT a path here so promoted
  // moderators don't accidentally surface a founder checkmark to viewers.
  // Owners of an ACTIVE org, precomputed so the founder branch below can see
  // whether a REAL org will already contribute a gold check.
  const activeOrgOwnerIds = new Set(ownedOrgs.map((o) => o.ownerId));

  for (const u of users) {
    const isFounder =
      !!u.email && u.email.toLowerCase() === FOUNDER_EMAIL;
    if (isFounder) {
      const arr = map.get(u.id) ?? [];
      // The founder who ALSO owns an active org used to get TWO gold checks
      // — one synthetic "_founder" badge and one from the org — so the
      // checkmark rendered twice. The org is the better source (it carries a
      // real slug/name/badgeUrl), so when one exists the founder entry keeps
      // its custom image but yields the check to it. With no org, the
      // founder badge is the only source and keeps the check.
      // When the founder owns an ACTIVE org, that org is the authoritative
      // source of BOTH the gold check and the platform image — so the
      // synthetic "_founder" entry is skipped entirely rather than merely
      // losing its check. Emitting it anyway added a THIRD glyph (the
      // founder's custom image, itself a Δ), which is how the row rendered
      // "Δ · gold · Δ". With no org the founder entry is the only badge
      // source and is kept, check included.
      if (activeOrgOwnerIds.has(u.id)) continue;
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

  // Org OWNER badges — the $99 base subscription buys the gold check for
  // the org AND its owner. Rendered as gold check + the org's image badge.
  for (const o of ownedOrgs) {
    const arr = map.get(o.ownerId) ?? [];
    arr.push({
      kind: "ORG",
      orgSlug: o.slug,
      orgName: o.name,
      badgeUrl: o.badgeUrl,
      goldCheck: true,
    });
    map.set(o.ownerId, arr);
  }

  // Org membership badges — paid $9 seats get the Δ team mark plus the
  // org's custom image badge. No gold check on members (owner-only).
  // Per the frozen badge contract, EVERY ACTIVE member of an ACTIVE org
  // gets the Δ — including an owner who also holds a paid member seat
  // (their seat is billed like anyone else's, so the Δ renders next to
  // their gold check rather than being silently swallowed).
  for (const m of memberships) {
    const arr = map.get(m.userId) ?? [];
    arr.push({
      kind: "DELTA",
      orgSlug: m.organization.slug,
      orgName: m.organization.name,
      badgeUrl: m.organization.badgeUrl,
    });
    map.set(m.userId, arr);
  }

  // Platform Δ badges — founder-granted, one per fixed slot, no billing
  // behind them. Emitted as their own kind rather than folded into DELTA so
  // BadgeIcon can paint the platform mark (green Σ / the slot's uploaded art)
  // instead of the amber paid-seat triangle. Array position here is not the
  // render order — BadgeRow re-sorts the Δ family and puts platform grants
  // first — but keeping them adjacent to the org Δs keeps the family readable.
  for (const [userId, marks] of platformDeltas) {
    if (marks.length === 0) continue; // don't seed empty arrays into the map
    const arr = map.get(userId) ?? [];
    for (const m of marks) {
      const orgSlug = platformDeltaSlug(m.slot);
      // One mark per slot: a repeated slot would collide on BadgeIcon's
      // `kind:orgSlug` React key.
      const already = arr.some(
        (b) => b.kind === "PLATFORM_DELTA" && b.orgSlug === orgSlug
      );
      if (already) continue;
      arr.push({
        kind: "PLATFORM_DELTA",
        orgSlug,
        orgName: m.label,
        badgeUrl: m.badgeUrl,
      });
    }
    map.set(userId, arr);
  }

  // Matrix subscriber badges — the $18/mo personal tier's hollow
  // matrix-green checkmark. Pure seal, no image.
  for (const s of matrixSubs) {
    const arr = map.get(s.userId) ?? [];
    // A user can hold several GREEN_MATRIX rows across renew cycles in
    // theory; one badge is enough.
    if (!arr.some((b) => b.kind === "GREEN_MATRIX")) {
      arr.push({
        kind: "GREEN_MATRIX",
        orgSlug: "_matrix",
        orgName: "Matrix subscriber",
        badgeUrl: null,
      });
    }
    map.set(s.userId, arr);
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
