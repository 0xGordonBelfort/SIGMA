// Stripe Checkout for an org subscription.
//
// Three branches:
//   1. Whitelisted user → flip the org ACTIVE for free, no Stripe at all.
//   2. Discount code passed → resolve + apply via a Stripe coupon.
//   3. Normal path → straight Stripe Checkout for $99 base + $9 per seat.
//
// Returns JSON the client can act on: either { activated: true } for the
// whitelist path, or { checkoutUrl } for both paid paths. The previous
// HTML-form redirect flow is gone — the OrgDashboard now POSTs JSON.
import { NextResponse } from "next/server";
import { z } from "zod";
import { stripe } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import {
  resolveOrgDiscountCode,
  bumpDiscountRedemption,
  isUserOrgWhitelisted,
} from "@/lib/org-billing";
import { resolveReferrer } from "@/lib/referral";

const Schema = z.object({
  discountCode: z.string().min(1).max(40).nullable().optional(),
  // Purchase-time referral entry (code or @handle) — distinct from the
  // discount code: it never changes the price, it credits the referrer.
  referral: z.string().max(40).nullable().optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { slug } = await params;
  // Filtered count: seats are billed for ACTIVE members only — the bare
  // `_count.members` also counted REMOVED rows and inflated the quote.
  const org = await prisma.organization.findUnique({
    where: { slug },
    include: {
      _count: { select: { members: { where: { status: "ACTIVE" } } } },
    },
  });
  if (!org) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (org.ownerId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Best-effort body parse — empty body is fine.
  let parsed: z.infer<typeof Schema> = {};
  try {
    parsed = Schema.parse(await req.json());
  } catch {
    /* no body, no discount */
  }

  // Purchase-time referral (optional) — resolved server-side, stamped
  // into the Checkout metadata below; the webhook attaches it only when
  // the buyer has no referrer yet (Affiliate.referredId is immutable).
  // Invalid input is a hard 400 — typed attribution must never be
  // silently dropped.
  let purchaseReferrer: { id: string; referralCode: string } | null = null;
  if (parsed.referral?.trim()) {
    const resolvedRef = await resolveReferrer(parsed.referral, user.id);
    if (!resolvedRef) {
      return NextResponse.json({ error: "REFERRAL_INVALID" }, { status: 400 });
    }
    purchaseReferrer = {
      id: resolvedRef.id,
      referralCode: resolvedRef.referralCode,
    };
  }

  // 1) Whitelist path — activate immediately, skip Stripe entirely.
  if (await isUserOrgWhitelisted(user.id)) {
    const monthFromNow = new Date();
    monthFromNow.setMonth(monthFromNow.getMonth() + 1);
    await prisma.organization.update({
      where: { id: org.id },
      data: { status: "ACTIVE", currentPeriodEnd: monthFromNow },
    });
    return NextResponse.json({ activated: true, free: true });
  }

  const basePrice = process.env.STRIPE_PRICE_ID_ORG_BASE;
  const seatPrice = process.env.STRIPE_PRICE_ID_ORG_SEAT;
  if (!basePrice || !seatPrice || basePrice.includes("xxx") || seatPrice.includes("xxx")) {
    return NextResponse.json(
      {
        error:
          "STRIPE_PRICE_ID_ORG_BASE and STRIPE_PRICE_ID_ORG_SEAT must be configured.",
      },
      { status: 500 }
    );
  }

  // Initial seat count = max(1, current ACTIVE members) — the _count
  // above is status-filtered, so removed members never bill a seat.
  const seats = Math.max(1, org._count.members);

  // 2) Optional discount code → mint a one-shot Stripe coupon at the
  //    resolved percent off and pass it to the Checkout session. The
  //    redemption counter on our side increments here; we trust the
  //    customer to complete the session (a Stripe webhook should
  //    decrement on session.expired if you want strictness).
  let discountSession: { id: string } | null = null;
  let appliedDiscount: { code: string; percentOff: number } | null = null;
  if (parsed.discountCode) {
    const resolved = await resolveOrgDiscountCode(parsed.discountCode);
    if (!resolved) {
      return NextResponse.json({ error: "CODE_REQUIRED" }, { status: 400 });
    }
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    const coupon = await stripe.coupons.create({
      percent_off: resolved.percentOff,
      duration: "forever",
      name: `Sigma org code: ${resolved.code}`,
      metadata: { sigmaCodeId: resolved.id, sigmaCode: resolved.code },
    });
    discountSession = { id: coupon.id };
    appliedDiscount = {
      code: resolved.code,
      percentOff: resolved.percentOff,
    };
    bumpDiscountRedemption(resolved.id).catch(() => {});
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer_email: user.email,
    client_reference_id: user.id,
    line_items: [
      { price: basePrice, quantity: 1 },
      { price: seatPrice, quantity: seats },
    ],
    metadata: {
      orgId: org.id,
      ownerId: user.id,
      kind: "org_subscription",
      // Purchase-time referral — attached by the webhook's org branch
      // before the first invoice's payout lookup.
      purchaseReferrerId: purchaseReferrer?.id ?? "",
      purchaseReferralCode: purchaseReferrer?.referralCode ?? "",
      ...(appliedDiscount
        ? {
            sigmaDiscountCode: appliedDiscount.code,
            sigmaDiscountPercent: String(appliedDiscount.percentOff),
          }
        : {}),
    },
    subscription_data: {
      metadata: {
        orgId: org.id,
        ownerId: user.id,
        // Duplicated onto the subscription so redeliveries/renewal
        // events can re-attach idempotently.
        purchaseReferrerId: purchaseReferrer?.id ?? "",
        purchaseReferralCode: purchaseReferrer?.referralCode ?? "",
      },
    },
    ...(discountSession
      ? { discounts: [{ coupon: discountSession.id }] }
      : {}),
    success_url: `${process.env.NEXT_PUBLIC_APP_URL}/orgs/${slug}/dashboard?sub=success`,
    cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/orgs/${slug}/dashboard?sub=cancel`,
  });

  return NextResponse.json({ checkoutUrl: session.url });
}
