// Cancel a subscription owned by the current viewer.
//
// STRIPE subs: ask Stripe to cancel at period end FIRST, and only touch
// the DB after Stripe confirms — fail closed, otherwise Stripe keeps
// billing a sub the app shows as canceled. The row stays ACTIVE with
// canceledAt stamped (pending cancellation); the
// customer.subscription.deleted webhook flips it to CANCELED when the
// period actually ends, so access continues until currentPeriodEnd.
//
// SOLANA subs: there's no external biller to call, so the immediate
// CANCELED flip is the canonical end-state.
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

  if (sub.method === "STRIPE" && sub.externalId) {
    if (sub.canceledAt) {
      // Idempotent — cancellation already requested; Stripe ends the sub
      // at period close and the webhook flips the status.
      return NextResponse.json({ ok: true, subscription: sub });
    }
    try {
      // Lazy import: @/lib/stripe throws at module load when
      // STRIPE_SECRET_KEY is unset, and this route must still serve
      // SOLANA cancels in that case.
      const { stripe } = await import("@/lib/stripe");
      await stripe.subscriptions.update(sub.externalId, {
        cancel_at_period_end: true,
      });
    } catch {
      // Fail closed: without Stripe's confirmation billing would
      // continue, so the row must not be marked canceled.
      return NextResponse.json(
        { error: "STRIPE_CANCEL_FAILED" },
        { status: 502 }
      );
    }
    const updated = await prisma.subscription.update({
      where: { id: sub.id },
      data: { canceledAt: new Date() },
    });
    return NextResponse.json({ ok: true, subscription: updated });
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
