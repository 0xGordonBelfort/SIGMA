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
import { addOneMonth } from "@/lib/utils";
import { z } from "zod";
import type Stripe from "stripe";
import { stripe, createDiscountCoupon, resolvePriceId } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { bumpDiscountRedemption, isUserOrgWhitelisted } from "@/lib/org-billing";
import {
  resolveDiscountCode,
  computeDiscountCents,
  recordDiscountRedemption,
  type DiscountKindKey,
} from "@/lib/discounts";
import { resolveReferrer } from "@/lib/referral";
import { referralField } from "@/lib/payments/referral";

const Schema = z.object({
  discountCode: z.string().min(1).max(40).nullable().optional(),
  // Purchase-time referral entry (code or @handle) — distinct from the
  // discount code: it never changes the price, it credits the referrer.
  referral: referralField,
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

  // ── NEVER START A SECOND SUBSCRIPTION ──
  // A bound, still-live Stripe subscription means the org is already
  // billed by card. A PAST_DUE org's "Renew with card" used to open a
  // brand-new Checkout here while Stripe kept dunning the old
  // subscription — two subscriptions, double billing the moment the old
  // card recovered. Instead: an overdue org is sent to the OPEN invoice
  // of the subscription it already has (paying it is the renewal), and
  // anything else live is a 409. Only a canceled / expired subscription
  // (or none) may start a fresh Checkout.
  if (org.stripeSubscriptionId) {
    let existing: Stripe.Subscription | null = null;
    try {
      existing = await stripe.subscriptions.retrieve(org.stripeSubscriptionId, {
        expand: ["latest_invoice"],
      });
    } catch (err) {
      // resource_missing → the bound id no longer exists at Stripe; any
      // other failure is an outage, and guessing "dead" there is how the
      // double subscription happens — fail closed.
      const code = (err as { code?: string } | null)?.code;
      if (code !== "resource_missing") {
        console.error("[orgs/checkout] subscription lookup failed:", err);
        return NextResponse.json(
          { error: "Card checkout is temporarily unavailable — please try again." },
          { status: 503 }
        );
      }
    }
    if (
      existing &&
      existing.status !== "canceled" &&
      existing.status !== "incomplete_expired"
    ) {
      const invoice =
        existing.latest_invoice && typeof existing.latest_invoice !== "string"
          ? existing.latest_invoice
          : null;
      if (invoice && invoice.status === "open" && invoice.hosted_invoice_url) {
        return NextResponse.json({
          checkoutUrl: invoice.hosted_invoice_url,
          payExistingInvoice: true,
        });
      }
      return NextResponse.json(
        { error: "SUBSCRIPTION_EXISTS" },
        { status: 409 }
      );
    }
  }

  // Best-effort body parse — empty body is fine.
  let parsed: z.infer<typeof Schema> = {};
  try {
    parsed = Schema.parse(await req.json());
  } catch {
    /* no body, no discount */
  }

  // Purchase-time referral (optional) — resolved server-side, stamped
  // into the Checkout metadata below; the webhook stamps it onto the ORG
  // row (setOrganizationReferrer — unconditional) and resolvePayoutPayee
  // ranks it ABOVE the signup Affiliate row. Only the Affiliate ROW is
  // immutable (referredId is @unique, created and never re-pointed) — the
  // signup referrer is the legacy fallback, not the winner.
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
    const monthFromNow = addOneMonth(new Date());
    await prisma.organization.update({
      where: { id: org.id },
      data: { status: "ACTIVE", currentPeriodEnd: monthFromNow },
    });
    return NextResponse.json({ activated: true, free: true });
  }

  // Monthly is the only cadence sold today. resolvePriceId centralises the
  // env lookup + placeholder rejection this route used to inline, and hard
  // -fails "year" until annual price ids exist (see @/lib/stripe).
  const base = resolvePriceId("ORG_BASE", "month");
  const seat = resolvePriceId("ORG_SEAT", "month");
  if (!base.ok || !seat.ok) {
    return NextResponse.json(
      {
        error:
          "STRIPE_PRICE_ID_ORG_BASE and STRIPE_PRICE_ID_ORG_SEAT must be configured.",
      },
      { status: 500 }
    );
  }
  const basePrice = base.priceId;
  const seatPrice = seat.priceId;

  // Initial seat count = current ACTIVE members (the _count above is
  // status-filtered, so removed members never bill a seat).
  //
  // A memberless org (the normal state at purchase — orgs are created with
  // no owner member row) gets NO seat line item: a Checkout line item at
  // quantity 0 is dropped, and the old max(1, n) floor billed $108 on a
  // dashboard that quoted $99. The seat item is created lazily by the
  // members route (syncOrgSeatQuantity in @/lib/org-seat-billing) the first
  // time a member is added, so the seat still bills from then on.
  const seats = org._count.members;

  // 2) Optional discount code → mint a one-shot Stripe coupon at the
  //    resolved percent OR flat amount off (createDiscountCoupon owns the
  //    kind→Stripe-field translation) and pass it to the Checkout session.
  //    The redemption counter on our side increments once the session
  //    exists (see below); we trust the customer to complete it (a Stripe
  //    webhook should decrement on session.expired if you want strictness).
  let discountSession: { id: string } | null = null;
  let appliedDiscount: {
    id: string;
    code: string;
    kind: DiscountKindKey;
    percentOff: number;
    amountOffCents: number | null;
  } | null = null;
  if (parsed.discountCode) {
    // userId is passed so a per-user cap (maxPerUser) is enforced here, not
    // just on the preview endpoint.
    const resolved = await resolveDiscountCode(parsed.discountCode, {
      userId: user.id,
    });
    if (!resolved) {
      return NextResponse.json({ error: "CODE_REQUIRED" }, { status: 400 });
    }
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    const couponId = await createDiscountCoupon({
      kind: resolved.kind,
      percentOff: resolved.percentOff,
      amountOffCents: resolved.amountOffCents,
      name: `Sigma org code: ${resolved.code}`,
      metadata: { sigmaCodeId: resolved.id, sigmaCode: resolved.code },
    });
    discountSession = { id: couponId };
    appliedDiscount = {
      id: resolved.id,
      code: resolved.code,
      kind: resolved.kind,
      percentOff: resolved.percentOff,
      amountOffCents: resolved.amountOffCents,
    };
  }

  // Wrapped so a Stripe-side failure (bad key mode, deleted price between
  // verification and use, API outage) answers in this route's JSON contract
  // instead of leaking an unstructured 500 the OrgDashboard's fetch can't
  // read — same treatment the Matrix rail gives its session create.
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: user.email,
      client_reference_id: user.id,
      line_items: [
        { price: basePrice, quantity: 1 },
        ...(seats > 0 ? [{ price: seatPrice, quantity: seats }] : []),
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
              // Kept under its original key so nothing reading the old
              // metadata shape breaks. For a FIXED code this is "0" and the
              // real value is sigmaDiscountAmountOffCents.
              sigmaDiscountPercent: String(appliedDiscount.percentOff),
              sigmaDiscountKind: appliedDiscount.kind,
              ...(appliedDiscount.amountOffCents !== null
                ? {
                    sigmaDiscountAmountOffCents: String(
                      appliedDiscount.amountOffCents
                    ),
                  }
                : {}),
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
  } catch (err) {
    console.error("[orgs/checkout] stripe session create failed:", err);
    return NextResponse.json(
      { error: "Card checkout is temporarily unavailable — please try again." },
      { status: 503 }
    );
  }

  // Redemption accounting runs only once a payable session EXISTS: bumping
  // before the create burned a code's remaining capacity on every Stripe
  // outage, for a checkout the customer never got. Ledger the cents STRIPE
  // itself discounted on the session, so the row can never drift from the
  // invoice — no local price math to keep in sync with the price ids.
  // Written here rather than on payment success so it means the same thing
  // as the redemptionCount bump (both are consumed-at-quote, both
  // over-count abandoned checkouts). .catch keeps a ledger hiccup from
  // 500-ing a response whose Checkout session already exists and is payable.
  if (appliedDiscount) {
    // Deliberately NOT a refusal here (the USDC rail counts a code once it is
    // paid for). By this point the Stripe Checkout session already exists WITH
    // the coupon applied, so declining would mean cancelling a payable session
    // — and the bump was moved to after session creation on purpose, so a
    // Stripe outage cannot burn a code's remaining capacity (findings.ts:2206).
    //
    // But a discarded `false` meant an over-redemption left no trace anywhere.
    // Logging it makes the known race observable instead of invisible; closing
    // it properly requires reserving the redemption before session creation
    // and releasing it on failure, which is a product decision about whether
    // maxRedemptions counts holds or sales (findings.ts:504).
    bumpDiscountRedemption(appliedDiscount.id)
      .then((consumed) => {
        if (!consumed) {
          console.warn(
            `[org-billing] discount ${appliedDiscount.code} exceeded its ` +
              `redemption cap: a payable Stripe session was created for org ` +
              `${slug} after the cap was exhausted by a concurrent checkout.`
          );
        }
      })
      .catch(() => {});
    await recordDiscountRedemption({
      codeId: appliedDiscount.id,
      userId: user.id,
      orgSlug: slug,
      amountOffCents:
        session.total_details?.amount_discount ??
        computeDiscountCents(appliedDiscount, session.amount_subtotal ?? 0),
      channel: "stripe",
    }).catch(() => {});
  }

  return NextResponse.json({ checkoutUrl: session.url });
}
