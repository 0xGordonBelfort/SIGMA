// Cancel a subscription owned by the current viewer. Sets status to
// CANCELED and stamps canceledAt. The current period continues until
// currentPeriodEnd; we don't proactively delete data or freeze the user.
//
// For SOLANA subs this is the canonical end-state — there's no external
// system to call. For STRIPE subs, in production we'd also call
// stripe.subscriptions.cancel() with the externalId; that's left as a
// follow-up so this endpoint stays single-purpose.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;
  const sub = await prisma.subscription.findUnique({ where: { id } });
  if (!sub) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (sub.userId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (sub.status === "CANCELED" || sub.status === "EXPIRED") {
    // Idempotent — already canceled.
    return NextResponse.json({ ok: true, subscription: sub });
  }

  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: {
      status: "CANCELED",
      canceledAt: new Date(),
      // Reset any pending grace window — it's moot once canceled.
      gracePeriodEndsAt: null,
    },
  });

  return NextResponse.json({ ok: true, subscription: updated });
}
