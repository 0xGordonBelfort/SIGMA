// GET /api/me/subscriptions — the viewer's badge-tier standing, in one
// minimal JSON blob. Consumers: BadgesModal ("already active" state)
// and the wallet-panel Membership tab (renewal dates, price, method,
// cancel/renew affordances).
//
// Shape:
//   {
//     matrix: {                       // live GREEN_MATRIX sub
//       id, status,                   // ACTIVE | GRACE_PERIOD
//       method,                       // STRIPE | SOLANA
//       currentPeriodEnd,             // ISO
//       priceUsd,                     // 18 (env-driven)
//       cancelPending,                // STRIPE cancel-at-period-end requested
//       renewalDue,                   // manual-pay attention needed (SOLANA
//                                     //   <24h to period end, or grace)
//     } | null,
//     goldOrg: {                      // org the viewer OWNS (ACTIVE or
//       id, slug, name, badgeUrl,     //   PAST_DUE — the tab must show an
//       status,                       //   overdue org, not hide it)
//       seats, monthlyUsd,            // ACTIVE seats · $99 + $9 × seats
//       method,                       // "stripe" | "usdc"
//       currentPeriodEnd,             // ISO | null
//       renewalDue,                   // usdc org PAST_DUE or <7d to end
//     } | null,
//     deltaSeat: { slug, name, badgeUrl } | null,  // ACTIVE seat, ACTIVE org
//     diamondMultiplier: 1 | 2        // org tiers only (perk rules)
//   }
//
// "Live" mirrors the checkout guards: ACTIVE or GRACE_PERIOD. The
// multiplier derives from ACTIVE-org ownership / seat presence — by
// construction identical to subscriptionPerks.getDiamondMultiplier
// (Matrix deliberately does NOT contribute; PAST_DUE orgs don't either).
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SUBSCRIPTION_PRICE_USD } from "@/lib/stripe";

const DAY_MS = 24 * 60 * 60 * 1000;
const ORG_RENEWAL_WINDOW_MS = 7 * DAY_MS;
const ORG_BASE_USD = 99;
const ORG_SEAT_USD = 9;

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const now = Date.now();
  const [matrix, ownedOrg, seat] = await Promise.all([
    prisma.subscription.findFirst({
      where: {
        userId: user.id,
        kind: "GREEN_MATRIX",
        status: { in: ["ACTIVE", "GRACE_PERIOD"] },
      },
      // Oldest live row wins — same tiebreak as enforceSingleLiveMatrixSub.
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        method: true,
        currentPeriodEnd: true,
        canceledAt: true,
      },
    }),
    prisma.organization.findFirst({
      where: { ownerId: user.id, status: { in: ["ACTIVE", "PAST_DUE"] } },
      // ACTIVE preferred over PAST_DUE when the viewer owns several
      // (enum order: ... ACTIVE < PAST_DUE alphabetically — "ACTIVE"
      // sorts first either way).
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        slug: true,
        name: true,
        badgeUrl: true,
        status: true,
        stripeSubscriptionId: true,
        currentPeriodEnd: true,
        _count: { select: { members: { where: { status: "ACTIVE" } } } },
      },
    }),
    prisma.organizationMember.findFirst({
      where: {
        userId: user.id,
        status: "ACTIVE",
        organization: { status: "ACTIVE" },
      },
      select: {
        organization: { select: { slug: true, name: true, badgeUrl: true } },
      },
    }),
  ]);

  const orgSeats = ownedOrg?._count.members ?? 0;
  const orgUsdc = !!ownedOrg && !ownedOrg.stripeSubscriptionId;

  return NextResponse.json({
    matrix: matrix
      ? {
          id: matrix.id,
          status: matrix.status,
          method: matrix.method,
          currentPeriodEnd: matrix.currentPeriodEnd.toISOString(),
          priceUsd: SUBSCRIPTION_PRICE_USD,
          // Cancel-at-period-end requested: the row stays ACTIVE with
          // canceledAt stamped, and the paid remainder is still honored.
          // Not method-scoped — the USDC rail defers the same way now, so
          // keying this on STRIPE would leave a pending USDC cancel invisible
          // and keep offering the Cancel button to someone who already used it.
          cancelPending: !!matrix.canceledAt,
          // Manual-pay attention: USDC subs don't auto-renew.
          renewalDue:
            matrix.method === "SOLANA" &&
            (matrix.status === "GRACE_PERIOD" ||
              matrix.currentPeriodEnd.getTime() - now < DAY_MS),
        }
      : null,
    goldOrg: ownedOrg
      ? {
          id: ownedOrg.id,
          slug: ownedOrg.slug,
          name: ownedOrg.name,
          badgeUrl: ownedOrg.badgeUrl,
          status: ownedOrg.status,
          seats: orgSeats,
          monthlyUsd: ORG_BASE_USD + orgSeats * ORG_SEAT_USD,
          method: orgUsdc ? "usdc" : "stripe",
          currentPeriodEnd: ownedOrg.currentPeriodEnd?.toISOString() ?? null,
          renewalDue:
            orgUsdc &&
            (ownedOrg.status === "PAST_DUE" ||
              (ownedOrg.currentPeriodEnd !== null &&
                ownedOrg.currentPeriodEnd.getTime() - now <
                  ORG_RENEWAL_WINDOW_MS)),
        }
      : null,
    deltaSeat: seat?.organization ?? null,
    diamondMultiplier: ownedOrg?.status === "ACTIVE" || seat ? 2 : 1,
  });
}
