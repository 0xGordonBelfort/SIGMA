// Stripe Checkout for the $18/mo GREEN_MATRIX badge subscription — the
// hollow matrix-green checkmark personal tier (badge only: the 2x
// Diamond multiplier belongs to the org tiers — subscriptionPerks.ts).
//
// Contract (frozen — the settings/badge UI builds against this):
//   200 { url }                         → redirect the browser to Stripe
//   401 { error: "UNAUTHORIZED" }
//   409 { error: "ALREADY_SUBSCRIBED" } → user already has a live Matrix sub
//   503 { error: "STRIPE_NOT_CONFIGURED" }
//
// Unlike the form-post rail (subscriptions/stripe/checkout — 303 redirect,
// repurposed from the retired ACCESS tier to mint this same GREEN_MATRIX
// session shape), this returns JSON like the org checkout does; the client
// window.location's to `url`. The webhook's enforceSingleLiveMatrixSub
// backstop covers the check-then-act window of the 409 guard below.
import { NextResponse } from "next/server";
import { z } from "zod";
import { stripe, matrixPriceId } from "@/lib/stripe";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolveReferrer } from "@/lib/referral";

// Optional body — { referral } is the purchase-time referral entry
// (code or @handle). The body may be absent entirely (legacy callers).
const BodySchema = z.object({
  referral: z.string().max(40).nullable().optional(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Purchase-time referral (optional). Resolved server-side and stamped
  // into the Checkout metadata; the webhook attaches it when (and only
  // when) the buyer has no referrer yet — Affiliate.referredId is
  // immutable, so an existing signup referrer always wins. An INVALID
  // entry is a 400 (never silently drop attribution the buyer typed);
  // a buyer who already has a referrer sends nothing (the UI locks the
  // field), but a stale submit is tolerated and simply won't override.
  let referralInput: string | null = null;
  try {
    const raw = await req.text();
    if (raw) referralInput = BodySchema.parse(JSON.parse(raw)).referral ?? null;
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  let purchaseReferrer: { id: string; referralCode: string } | null = null;
  if (referralInput?.trim()) {
    const resolved = await resolveReferrer(referralInput, user.id);
    if (!resolved) {
      return NextResponse.json({ error: "REFERRAL_INVALID" }, { status: 400 });
    }
    purchaseReferrer = { id: resolved.id, referralCode: resolved.referralCode };
  }

  // Honest 503 when the rails aren't wired: no secret key, or neither
  // STRIPE_PRICE_ID_MATRIX nor the legacy STRIPE_PRICE_ID_MONTHLY fallback
  // holds a real, VERIFIED price id — matrixPriceId rejects the "xxx"
  // placeholders AND live-checks the price against Stripe (active, USD,
  // $18, monthly) so a repointed env var can't silently sell the badge at
  // the wrong amount or blow up sessions.create with a one-time price.
  const price = await matrixPriceId();
  if (!price || !process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json(
      { error: "STRIPE_NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  // One live Matrix sub per user. GRACE_PERIOD still counts as subscribed —
  // the badge honors it, so selling a second sub during the grace window
  // would double-bill.
  const existing = await prisma.subscription.findFirst({
    where: {
      userId: user.id,
      kind: "GREEN_MATRIX",
      status: { in: ["ACTIVE", "GRACE_PERIOD"] },
    },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.json({ error: "ALREADY_SUBSCRIBED" }, { status: 409 });
  }

  // Attach affiliate attribution like the legacy route — invoice.paid pays
  // the referrer 39% of every Matrix renewal via the same payout path.
  const affiliate = await prisma.affiliate.findUnique({
    where: { referredId: user.id },
  });

  // Users don't persist a stripeCustomerId (only Organizations do), so we
  // follow the legacy personal route's pattern: hand Stripe the email and
  // let Checkout create/reuse the customer.
  //
  // Wrapped so a Stripe-side failure (bad key mode, deleted price between
  // verification and use, API outage) still answers in the frozen contract
  // shape — Stripe being unusable IS "not configured" from the client's
  // point of view — instead of leaking an unstructured 500 that BadgesModal
  // can't explain to the user.
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: user.email,
      client_reference_id: user.id,
      line_items: [{ price, quantity: 1 }],
      // { sigmaUserId, kind } goes on BOTH the session and the subscription
      // itself so the webhook can attribute from whichever object an event
      // carries (checkout.session.completed vs later subscription events).
      metadata: {
        sigmaUserId: user.id,
        kind: "GREEN_MATRIX",
        affiliateId: affiliate?.id ?? "",
        referrerId: affiliate?.referrerId ?? "",
        // Purchase-time referral — resolved above; the webhook attaches
        // it (empty-update upsert) before the first payout lookup.
        purchaseReferrerId: purchaseReferrer?.id ?? "",
        purchaseReferralCode: purchaseReferrer?.referralCode ?? "",
      },
      subscription_data: {
        metadata: {
          sigmaUserId: user.id,
          kind: "GREEN_MATRIX",
          // Duplicated onto the subscription itself so the invoice.paid
          // self-heal path (session event lost/late) can still attach.
          purchaseReferrerId: purchaseReferrer?.id ?? "",
          purchaseReferralCode: purchaseReferrer?.referralCode ?? "",
        },
      },
      success_url: `${process.env.NEXT_PUBLIC_APP_URL}/settings?matrix=success`,
      cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/settings?matrix=cancel`,
    });
  } catch (err) {
    console.error("[matrix/checkout] stripe session create failed:", err);
    return NextResponse.json(
      { error: "STRIPE_NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  return NextResponse.json({ url: session.url });
}
