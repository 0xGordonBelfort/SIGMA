// /referrals — the dedicated Referrals screen (the wallet bubble's
// Referrals button navigates here; it used to be a bare redirect alias
// to /profile/{username}/referrals, which stays up for profile viewing).
//
// Server component: resolves the session, assembles the BADGE-side data
// (per-purchase attribution via Subscription/Organization.referrerId
// through the raw-SQL bridge, signup Affiliate rows as the legacy
// fallback — pre-migration the bridge returns nothing and attribution
// is exactly the old signup-based behavior), plus the viewer's pending/
// paid AffiliatePayout totals. The TOKEN-side (DEX referral program) is
// fetched client-side from the existing /api/wallet/referrals-summary.
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { affiliateCutCents, SUBSCRIPTION_PRICE_USD } from "@/lib/stripe";
import { hasReferralProgramAccess } from "@/lib/referral";
import {
  listSubscriptionsReferredBy,
  listOrganizationsReferredBy,
  getSubscriptionReferrers,
  getOrganizationReferrers,
} from "@/lib/purchaseReferral";
import {
  ReferralsScreen,
  type BadgeReferralRow,
} from "@/components/referrals/ReferralsScreen";

export const dynamic = "force-dynamic";

const ORG_BASE_USD = 99;
const ORG_SEAT_USD = 9;

export default async function ReferralsPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/");

  const [affiliates, namedSubIds, namedOrgIds, pendingAgg, paidAgg] =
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
  const referralUrl = programAccess
    ? `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/signup?ref=${me.referralCode}`
    : null;

  return (
    <ReferralsScreen
      referralUrl={referralUrl}
      programAccess={programAccess}
      badgeMonthlyUsd={badgeMonthlyUsd}
      badgeRows={badgeRows}
      pendingCents={pendingAgg._sum.amountUsdCents ?? 0}
      paidCents={paidAgg._sum.amountUsdCents ?? 0}
    />
  );
}
