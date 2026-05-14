// Remove a member from the org. Decrements Stripe seat quantity.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { stripe } from "@/lib/stripe";

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ slug: string; memberId: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { slug, memberId } = await params;
  const org = await prisma.organization.findUnique({
    where: { slug },
    include: { _count: { select: { members: true } } },
  });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  await prisma.organizationMember.update({
    where: { id: memberId },
    data: { status: "REMOVED", removedAt: new Date() },
  });

  if (org.stripeSubscriptionId && org.seatSubscriptionItem) {
    const newSeatCount = Math.max(0, (org._count.members ?? 0) - 1);
    try {
      await stripe.subscriptionItems.update(org.seatSubscriptionItem, {
        quantity: newSeatCount,
        proration_behavior: "create_prorations",
      });
    } catch (e) {
      console.error("Stripe seat qty update failed:", e);
    }
  }

  return NextResponse.json({ ok: true });
}
