// Remove a member from the org. Decrements Stripe seat quantity.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { syncOrgSeatQuantity } from "@/lib/org-seat-billing";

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
  // the removal. A failed sync is reported (stripeSyncFailed) instead of
  // silently leaving a removed seat on the card.
  const { synced } = await syncOrgSeatQuantity(org);
  if (!synced) {
    return NextResponse.json({ ok: true, stripeSyncFailed: true });
  }

  return NextResponse.json({ ok: true });
}
