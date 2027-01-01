// List the current user's affiliate stats and pending payouts.
//
// WHO GETS A CODE: every account. Since 2026-12-23 every account may refer and earn (src/lib/referralProgram.ts has the founder's words), so
// `programAccess` is true and `referralCode` is the viewer's own for every
// caller. The route still asks the one rule (hasReferralProgramAccess) and
// still has the locked shape (`referralCode` NULL, `programAccess` false,
// `lockedReason`, `unlockLabel`) that it returned while the program required
// the $18 Matrix subscription or a $9 Delta seat: a locked user must never
// be handed a code the server would refuse to pay on, and if a rule returns
// that is where it shows. EARNINGS always come back in full.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasReferralProgramAccess } from "@/lib/referral";
import { referralMoney } from "@/lib/referralTrades";
import {
  REFERRAL_LOCKED_REASON,
  REFERRAL_UNLOCK_LABEL,
} from "@/lib/referralProgram";

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const [programAccess, referrals, money, recentPayouts] = await Promise.all([
    hasReferralProgramAccess(user.id),
    prisma.affiliate.findMany({
      where: { referrerId: user.id },
      include: { referred: { select: { username: true, createdAt: true } } },
    }),
    // Subscriptions and trades together (referralTrades.ts).
    //
    // `processing` is its OWN bucket, not folded into pending: those rows are
    // in a claim whose transfer is not known yet to have landed (see the claim
    // route), so they are owed but NOT claimable, and a claim only ever takes
    // what is `pending`. Reporting them separately is what stops accrued money
    // from disappearing out of every total for the duration of a claim.
    referralMoney(user.id),
    prisma.affiliatePayout.findMany({
      where: { payeeId: user.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  return NextResponse.json({
    // ONE code, both sides — but only handed out while entitled.
    referralCode: programAccess ? user.referralCode : null,
    programAccess,
    lockedReason: programAccess ? null : REFERRAL_LOCKED_REASON,
    unlockLabel: programAccess ? null : REFERRAL_UNLOCK_LABEL,
    referrals,
    // Accrued money is NOT gated (perk-only lapse). Three buckets covering
    // every status the payout writers actually produce, so nothing owed is
    // invisible: paid (settled), pending (claimable now), processing (claim
    // in flight).
    paidUsdCents: money.paid,
    pendingUsdCents: money.pending,
    processingUsdCents: money.processing,
    // The transfer alone: one under way has more written beside it (referralClaim.ts).
    recentPayouts: recentPayouts.map((p) => ({ ...p, externalId: p.externalId?.split("@")[0] ?? null })),
  });
}
