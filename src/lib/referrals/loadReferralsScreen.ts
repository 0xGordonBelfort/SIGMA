import "server-only";

// loadReferralsScreen — the BADGE-side referral data, assembled once.
//
// This was the body of /referrals/page.tsx and is now shared, because the
// Rewards tab on /portfolio needs exactly the same figures (founder
// 2026-10-13). Two call sites copying ~100 lines of attribution Prisma is how
// the two surfaces would quietly start disagreeing about what a creator has
// earned — and the attribution rules below are subtle enough that a drift
// would be hard to spot.
//
// The TOKEN-side (DEX referral program) is NOT here: ReferralsScreen fetches
// it client-side from /api/wallet/referrals-summary, and that stays true on
// both surfaces.
import { prisma } from "@/lib/prisma";
import { referralLink } from "@/lib/appOrigin";
import { affiliateCutCents, SUBSCRIPTION_PRICE_USD } from "@/lib/stripe";
import { hasReferralProgramAccess } from "@/lib/referral";
import {
  listSubscriptionsReferredBy,
  listOrganizationsReferredBy,
  getSubscriptionReferrers,
  getOrganizationReferrers,
} from "@/lib/purchaseReferral";
import type { BadgeReferralRow } from "@/components/referrals/ReferralsScreen";

const ORG_BASE_USD = 99;
const ORG_SEAT_USD = 9;

export interface ReferralsScreenData {
  referralUrl: string | null;
  programAccess: boolean;
  badgeMonthlyUsd: number;
  badgeRows: BadgeReferralRow[];
  pendingCents: number;
  paidCents: number;
  /** Claimed rows whose transfer outcome is not yet settled (`processing`):
   *  in flight, or an unknown-outcome claim awaiting review. Reported on
   *  its own so accrued money never disappears from every total. */
  processingCents: number;
}

export async function loadReferralsScreen(me: {
  id: string;
  referralCode: string | null;
}): Promise<ReferralsScreenData> {


  const [affiliates, namedSubIds, namedOrgIds, pendingAgg, paidAgg, processingAgg] =
    await Promise.all([
      prisma.affiliate.findMany({
        where: { referrerId: me.id },
        select: { referredId: true },
      }),
      listSubscriptionsReferredBy(me.id),
      listOrganizationsReferredBy(me.id),
      prisma.affiliatePayout.aggregate({
        where: { payeeId: me.id, status: "pending" },
        _sum: { amountUsdCents: true },
      }),
      prisma.affiliatePayout.aggregate({
        where: { payeeId: me.id, status: "paid" },
        _sum: { amountUsdCents: true },
      }),
      prisma.affiliatePayout.aggregate({
        where: { payeeId: me.id, status: "processing" },
        _sum: { amountUsdCents: true },
      }),
    ]);
  const referredIds = affiliates.map((a) => a.referredId);
  const referredSet = new Set(referredIds);

  // Candidate rows: anything a referred user owns (legacy-fallback
  // candidates) plus anything whose per-purchase referrer names me.
  const [subs, orgs] = await Promise.all([
    prisma.subscription.findMany({
      where: {
        kind: "GREEN_MATRIX",
        status: { in: ["ACTIVE", "GRACE_PERIOD"] },
        OR: [{ userId: { in: referredIds } }, { id: { in: namedSubIds } }],
      },
      select: {
        id: true,
        userId: true,
        status: true,
        user: {
          select: { username: true, displayName: true, avatarUrl: true },
        },
      },
    }),
    prisma.organization.findMany({
      where: {
        status: "ACTIVE",
        OR: [{ ownerId: { in: referredIds } }, { id: { in: namedOrgIds } }],
      },
      select: {
        id: true,
        name: true,
        ownerId: true,
        owner: {
          select: { username: true, displayName: true, avatarUrl: true },
        },
        _count: { select: { members: { where: { status: "ACTIVE" } } } },
      },
    }),
  ]);

  // Attribution filter: the row's OWN referrer wins; a row without one
  // falls back to "did I refer the buyer at signup". A row whose
  // per-purchase referrer names someone ELSE never counts for me even
  // if I referred the signup.
  const [subRefs, orgRefs] = await Promise.all([
    getSubscriptionReferrers(subs.map((s) => s.id)),
    getOrganizationReferrers(orgs.map((o) => o.id)),
  ]);

  const badgeRows: BadgeReferralRow[] = [];
  const seenMatrixUsers = new Set<string>();
  for (const s of subs) {
    const attributed =
      subRefs.get(s.id) ?? (referredSet.has(s.userId) ? me.id : null);
    if (attributed !== me.id) continue;
    // One live row per user (dup rows across renew cycles collapse).
    if (seenMatrixUsers.has(s.userId)) continue;
    seenMatrixUsers.add(s.userId);
    badgeRows.push({
      key: `sub-${s.id}`,
      username: s.user.username,
      displayName: s.user.displayName ?? null,
      avatarUrl: s.user.avatarUrl ?? null,
      tier: "MATRIX",
      status: s.status === "GRACE_PERIOD" ? "GRACE_PERIOD" : "ACTIVE",
      monthlyUsd:
        affiliateCutCents(SUBSCRIPTION_PRICE_USD * 100, "membership") / 100,
    });
  }
  for (const o of orgs) {
    const attributed =
      orgRefs.get(o.id) ?? (referredSet.has(o.ownerId) ? me.id : null);
    if (attributed !== me.id) continue;
    const seats = o._count.members;
    badgeRows.push({
      key: `org-${o.id}`,
      username: o.owner.username,
      displayName: o.owner.displayName ?? null,
      avatarUrl: o.owner.avatarUrl ?? null,
      tier: "GOLD",
      status: "ACTIVE",
      orgName: o.name,
      seats,
      monthlyUsd:
        affiliateCutCents((ORG_BASE_USD + seats * ORG_SEAT_USD) * 100, "org") /
        100,
    });
  }

  const badgeMonthlyUsd = badgeRows.reduce((s, r) => s + r.monthlyUsd, 0);

  // Entitlement — same source as the badges. The link is only built when
  // the program is unlocked; a locked viewer still sees every earned figure
  // (perk-only lapse: accrual stops, earnings stay).
  const programAccess = await hasReferralProgramAccess(me.id);
  // Origin guarded like appOrigin (a dev NEXT_PUBLIC_APP_URL never wins).
  const referralUrl =
    programAccess && me.referralCode ? await referralLink(me.referralCode) : null;

    return {
    referralUrl,
    programAccess,
    badgeMonthlyUsd,
    badgeRows,
    pendingCents: pendingAgg._sum.amountUsdCents ?? 0,
    paidCents: paidAgg._sum.amountUsdCents ?? 0,
    processingCents: processingAgg._sum.amountUsdCents ?? 0,
  };
}
