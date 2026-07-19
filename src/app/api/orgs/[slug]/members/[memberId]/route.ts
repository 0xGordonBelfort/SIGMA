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
  const org = await prisma.organization.findUnique({ where: { slug } });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Scope the row to THIS org — an unscoped `{ id }` update let any org
  // owner flip membership rows belonging to other orgs.
  const updated = await prisma.organizationMember.updateMany({
    where: { id: memberId, organizationId: org.id },
    data: { status: "REMOVED", removedAt: new Date() },
  });
  if (updated.count === 0) {
    return NextResponse.json({ error: "MEMBER_NOT_FOUND" }, { status: 404 });
  }

  // Sync the Stripe seat quantity from a recount of ACTIVE rows AFTER
  // the removal — the old `_count.members - 1` counted REMOVED rows too,
  // so every historical member kept inflating the billed quantity.
  if (org.stripeSubscriptionId && org.seatSubscriptionItem) {
    const newSeatCount = await prisma.organizationMember.count({
      where: { organizationId: org.id, status: "ACTIVE" },
    });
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
