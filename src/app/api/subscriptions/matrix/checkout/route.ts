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
// backstop covers the check-then-act window of the 409 guard below ONLY
// for Stripe-vs-Stripe duplicates: its query is scoped to method "STRIPE"
// on purpose (see the banner in src/lib/stripe-webhook.ts — the unscoped
// version marked settled USDC rows CANCELED with no refund path). The 409
// guard below is method-agnostic, so the cross-rail overlap it can miss —
// a Checkout session opened before a USDC Matrix purchase and completed
// after — leaves BOTH rows live and Stripe billing monthly. That case is
// console.warn'd for ops and left intact by design; resolving it (fold the
// months, or refund) is a pending product decision, not a webhook's call.
import { NextResponse } from "next/server";
import { z } from "zod";
import { stripe, matrixPriceId } from "@/lib/stripe";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolveReferrer } from "@/lib/referral";
import { referralField } from "@/lib/payments/referral";
import { appOrigin } from "@/lib/appOrigin";

// Optional body — { referral } is the purchase-time referral entry
// (code or @handle); { from: "dashboard" } is the phone's dashboard, which the
// checkout then comes back to. The body may be absent entirely (legacy callers).
const BodySchema = z.object({
  referral: referralField,
  from: z.literal("dashboard").optional(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Purchase-time referral (optional). Resolved server-side and stamped
  // into the Checkout metadata; the webhook stamps it onto the purchased
  // Subscription row (setSubscriptionReferrer — unconditional), and
  // resolvePayoutPayee ranks that purchase referrer ABOVE the signup
  // Affiliate row. This is per-purchase attribution: the signup referrer
  // does NOT win, it is the legacy last-resort fallback. What stays
  // immutable is the Affiliate ROW itself (referredId is @unique and is
  // only ever created, never re-pointed), so a stale submit cannot rewrite
  // signup attribution — but it DOES take this purchase's payouts. An
  // INVALID entry is a 400 (never silently drop attribution the buyer
  // typed); the UI locks the field for a buyer who already has a referrer.
  let referralInput: string | null = null;
  let back = "/settings?matrix=";
  try {
    const raw = await req.text();
    if (raw) {
      const body = BodySchema.parse(JSON.parse(raw));
      referralInput = body.referral ?? null;
      if (body.from) back = "/portfolio?page=4&matrix=";
    }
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
      // Guarded origin (src/lib/appOrigin.ts): a missing or dev-valued
      // NEXT_PUBLIC_APP_URL must not send a paying customer to
      // "undefined/…" or localhost after checkout.
      success_url: `${appOrigin(req)}${back}success`,
      cancel_url: `${appOrigin(req)}${back}cancel`,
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
