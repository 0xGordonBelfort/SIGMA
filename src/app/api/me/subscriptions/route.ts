// GET /api/me/subscriptions — the viewer's badge-tier standing, in one
// minimal JSON blob. This is the real status endpoint BadgesModal uses
// for its "already active" state (it used to infer that from the
// checkout route's 409, which only worked after a failed purchase
// attempt).
//
// Shape:
//   {
//     matrix: { status, method, currentPeriodEnd } | null,   // live GREEN_MATRIX sub
//     goldOrg: { slug, name } | null,                        // ACTIVE org the viewer OWNS
//     deltaSeat: { slug, name } | null,                      // ACTIVE seat in an ACTIVE org
//     diamondMultiplier: 1 | 2                               // org tiers only (perk rules)
//   }
//
// "Live" mirrors the checkout guards: ACTIVE or GRACE_PERIOD. The
// multiplier is derived from goldOrg/deltaSeat presence — by
// construction identical to subscriptionPerks.getDiamondMultiplier
// (Matrix deliberately does NOT contribute).
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const [matrix, ownedOrg, seat] = await Promise.all([
    prisma.subscription.findFirst({
      where: {
        userId: user.id,
        kind: "GREEN_MATRIX",
        status: { in: ["ACTIVE", "GRACE_PERIOD"] },
      },
      // Oldest live row wins — same tiebreak as enforceSingleLiveMatrixSub.
      orderBy: { createdAt: "asc" },
      select: { status: true, method: true, currentPeriodEnd: true },
    }),
    prisma.organization.findFirst({
      where: { ownerId: user.id, status: "ACTIVE" },
      select: { slug: true, name: true },
    }),
    prisma.organizationMember.findFirst({
      where: {
        userId: user.id,
        status: "ACTIVE",
        organization: { status: "ACTIVE" },
      },
      select: { organization: { select: { slug: true, name: true } } },
    }),
  ]);

  return NextResponse.json({
    matrix: matrix
      ? {
          status: matrix.status,
          method: matrix.method,
          currentPeriodEnd: matrix.currentPeriodEnd.toISOString(),
        }
      : null,
    goldOrg: ownedOrg,
    deltaSeat: seat?.organization ?? null,
    diamondMultiplier: ownedOrg || seat ? 2 : 1,
  });
}
