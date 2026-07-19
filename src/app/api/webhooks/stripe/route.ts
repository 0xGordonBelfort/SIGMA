// Stripe webhook — signature verification only. All event handling lives in
// src/lib/stripe-webhook.ts (processStripeEvent) so the subscription/org/
// affiliate logic can be exercised directly by harnesses without forging a
// Stripe signature. Keep this file dumb: verify, delegate, ack.
//
// Ops: setting up the Stripe-side endpoint (URL, events, signing secret)
// is documented step-by-step in docs/stripe-webhook-setup.md.
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { stripe } from "@/lib/stripe";
import { processStripeEvent } from "@/lib/stripe-webhook";
import type Stripe from "stripe";

/** True when STRIPE_WEBHOOK_SECRET is absent or still the .env.example
 *  placeholder (whsec_xxx…). With a placeholder every signature check
 *  would "fail" indistinguishably from a forged request — so we answer
 *  503 with a distinct body instead, and Stripe's retry + the dashboard
 *  failure count make the misconfiguration visible instead of silent. */
function webhookSecretMissing(secret: string | undefined): secret is undefined {
  return !secret || secret === "whsec_" || /xxx/i.test(secret);
}

// Warn once per server process, not once per delivery attempt — Stripe
// retries for up to 3 days and the log should stay readable.
let warnedMissingSecret = false;

// Important: Stripe needs raw body for signature verification
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (webhookSecretMissing(secret)) {
    if (!warnedMissingSecret) {
      warnedMissingSecret = true;
      console.error(
        "[stripe-webhook] STRIPE_WEBHOOK_SECRET is missing or still the whsec_xxx placeholder — " +
          "EVERY Stripe event is being rejected with 503, so subscriptions/orgs will not activate. " +
          "Fix: create the webhook endpoint in the Stripe dashboard and set the signing secret " +
          "(exact steps: docs/stripe-webhook-setup.md)."
      );
    }
    return NextResponse.json(
      { error: "WEBHOOK_SECRET_NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  const sig = (await headers()).get("stripe-signature");
  if (!sig) return new NextResponse("No signature", { status: 400 });

  const rawBody = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, secret);
  } catch (err) {
    return new NextResponse(`Webhook Error: ${(err as Error).message}`, {
      status: 400,
    });
  }

  await processStripeEvent(event);

  return NextResponse.json({ received: true });
}
