// Cancel a subscription owned by the current viewer.
//
// STRIPE subs: ask Stripe to cancel at period end FIRST, and only touch
// the DB after Stripe confirms — fail closed, otherwise Stripe keeps
// billing a sub the app shows as canceled. The row stays ACTIVE with
// canceledAt stamped (pending cancellation); the
// customer.subscription.deleted webhook flips it to CANCELED when the
// period actually ends, so access continues until currentPeriodEnd.
//
// SOLANA subs: there's no external biller to call, but there is also no
// auto-renew (USDC is paid a month at a time), so cancel can only ever
// mean "do not renew" — same as the Stripe rail. Stamp canceledAt and
// leave the row ACTIVE: the month is already paid for, and flipping to
// CANCELED on the spot forfeited up to ~30 days of a badge the user had
// bought, at the same $18 the Stripe rail honors in full. No further
// payment is taken (nothing charges USDC automatically); the renewals
// cron rolls the row out of ACTIVE at currentPeriodEnd and
// freeze-overdue retires the badge from there. Paying again before then
// extends the sub and clears canceledAt (subscriptions/solana/create).
//
// A sub with no paid remainder left — GRACE_PERIOD or PAST_DUE (period
// already elapsed), or an ACTIVE row the renewals cron hasn't swept yet
// — has nothing to honor, so it still flips to CANCELED immediately.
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
      // Lazy import to keep the Stripe SDK off the SOLANA cancel path. NOT
      // because @/lib/stripe throws at module load without STRIPE_SECRET_KEY —
      // it falls back to a placeholder key so modules load and env guards run;
      // an unconfigured deploy fails at the first API call instead.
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

  if (sub.canceledAt) {
    // Idempotent — cancellation already requested; the renewals cron
    // ends the sub at period close.
    return NextResponse.json({ ok: true, subscription: sub });
  }

  // Paid remainder left → pending cancellation. Perks run to
  // currentPeriodEnd and the renewals cron lapses the row from there.
  // gracePeriodEndsAt is deliberately NOT cleared here: this branch only
  // fires on ACTIVE rows (no grace window is open), and blanking it on a
  // row inside one would strand the sub in GRACE_PERIOD with the badge
  // alive forever — freeze-overdue keys the flip off that deadline.
  if (sub.status === "ACTIVE" && sub.currentPeriodEnd > new Date()) {
    const pending = await prisma.subscription.update({
      where: { id: sub.id },
      data: { canceledAt: new Date() },
    });
    return NextResponse.json({ ok: true, subscription: pending });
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
