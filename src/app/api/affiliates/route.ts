// List the current user's affiliate stats and pending payouts
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const [referrals, paidAgg, pendingAgg, recentPayouts] = await Promise.all([
    prisma.affiliate.findMany({
      where: { referrerId: user.id },
      include: { referred: { select: { username: true, createdAt: true } } },
    }),
    prisma.affiliatePayout.aggregate({
      where: { payeeId: user.id, status: "paid" },
      _sum: { amountUsdCents: true },
    }),
    prisma.affiliatePayout.aggregate({
      where: { payeeId: user.id, status: "pending" },
      _sum: { amountUsdCents: true },
    }),
    prisma.affiliatePayout.findMany({
      where: { payeeId: user.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  return NextResponse.json({
    referralCode: user.referralCode,
    referrals,
    paidUsdCents: paidAgg._sum.amountUsdCents ?? 0,
    pendingUsdCents: pendingAgg._sum.amountUsdCents ?? 0,
    recentPayouts,
  });
}
