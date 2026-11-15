// Stripe Checkout — form-post rail for the $18/mo personal subscription.
//
// REPURPOSED for the badge-revenue pivot: this used to mint the retired
// $18 ACCESS membership (metadata.userId only → the webhook's legacy
// branch → a kind=ACCESS row that grants NO badge — real money for a
// product that no longer exists). It now creates the SAME GREEN_MATRIX
// session shape as /api/subscriptions/matrix/checkout, so the two
// surviving HTML-form surfaces (settings SubscriptionCard, /subscribe
// SubscribeContent) sell the real Matrix tier: the hollow matrix-green
// seal (badge only — the 2x Diamond multiplier is an org-tier perk).
//
// Kept as a separate route (rather than repointing the forms) because
// these callers are plain <form method="POST"> submissions that need a
// 303 redirect, while the matrix route's frozen contract returns JSON
// { url } for fetch() callers. Same rail, two transports — the webhook
// attributes both identically via { sigmaUserId, kind } metadata.
import { NextResponse } from "next/server";
import { stripe, matrixPriceId } from "@/lib/stripe";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { appOrigin } from "@/lib/appOrigin";

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Guarded: never "undefined" (redirect throws) and never a dev localhost
  // value on a deployed build — see src/lib/appOrigin.ts.
  const appUrl = appOrigin(req);

  // Honest not-configured state. This is a browser form post, so a JSON
  // body would render as raw text — redirect to settings with a flag
  // instead (the JSON 503 contract belongs to the matrix fetch route).
  // matrixPriceId live-verifies the price against Stripe (active, USD,
  // $18, monthly) before we sell against it — see its doc comment.
  const price = await matrixPriceId();
  if (!price || !process.env.STRIPE_SECRET_KEY) {
    return NextResponse.redirect(`${appUrl}/settings?matrix=unconfigured`, {
      status: 303,
    });
  }

  // One live Matrix sub per user — same guard as the matrix route
  // (GRACE_PERIOD still counts: the badge honors it, so a second
  // sub would double-bill). Form-post transport → redirect
  // rather than a 409 JSON body. The webhook's
  // enforceSingleLiveMatrixSub backstop covers the check-then-act race.
  const existing = await prisma.subscription.findFirst({
    where: {
      userId: user.id,
      kind: "GREEN_MATRIX",
      status: { in: ["ACTIVE", "GRACE_PERIOD"] },
    },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.redirect(`${appUrl}/settings?matrix=already`, {
      status: 303,
    });
  }

  // Affiliate attribution — invoice.paid pays the referrer 39% of every
  // Matrix renewal via the same payout path.
  const affiliate = await prisma.affiliate.findUnique({
    where: { referredId: user.id },
  });

  // Wrapped like the matrix JSON route: a Stripe-side failure on a browser
  // form post would otherwise surface as a raw Next 500 page — redirect to
  // the same honest "unconfigured" settings state instead.
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: user.email,
      client_reference_id: user.id,
      line_items: [{ price, quantity: 1 }],
      // { sigmaUserId, kind } goes on BOTH the session and the subscription
      // itself so the webhook can attribute from whichever object an event
      // carries — identical to the matrix JSON route.
      metadata: {
        sigmaUserId: user.id,
        kind: "GREEN_MATRIX",
        affiliateId: affiliate?.id ?? "",
        referrerId: affiliate?.referrerId ?? "",
      },
      subscription_data: {
        metadata: {
          sigmaUserId: user.id,
          kind: "GREEN_MATRIX",
        },
      },
      success_url: `${appUrl}/settings?matrix=success`,
      cancel_url: `${appUrl}/settings?matrix=cancel`,
    });
  } catch (err) {
    console.error("[stripe/checkout] stripe session create failed:", err);
    return NextResponse.redirect(`${appUrl}/settings?matrix=unconfigured`, {
      status: 303,
    });
  }

  return NextResponse.redirect(session.url!, { status: 303 });
}
