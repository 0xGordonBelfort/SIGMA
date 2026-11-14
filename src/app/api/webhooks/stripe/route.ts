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

/** True when STRIPE_WEBHOOK_SECRET is absent, still the .env.example
 *  placeholder (whsec_xxx…), or NOT A WEBHOOK SIGNING SECRET AT ALL.
 *  With any of those, every signature check would "fail"
 *  indistinguishably from a forged request — so we answer 503 with a
 *  distinct body instead, and Stripe's retry + the dashboard failure
 *  count make the misconfiguration visible instead of silent.
 *
 *  The prefix test is the load-bearing part. Signing secrets always begin
 *  `whsec_`; an API key (`sk_live_…` / `sk_test_…` / `rk_…`) pasted into
 *  this variable used to sail past a check that only looked for empties
 *  and "xxx", and then constructEvent threw a generic 400 on every
 *  delivery — the exact silent failure this guard exists to prevent. */
function webhookSecretMissing(secret: string | undefined): secret is undefined {
  if (!secret || secret === "whsec_" || /xxx/i.test(secret)) return true;
  return !secret.startsWith("whsec_");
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
        "[stripe-webhook] STRIPE_WEBHOOK_SECRET is missing, a placeholder, or not a signing " +
          "secret (it must start with `whsec_` — an sk_/rk_ API key pasted here is a common " +
          "mix-up and cannot verify a signature). EVERY Stripe event is being rejected with 503, " +
          "so subscriptions/orgs will not activate. Fix: create the webhook endpoint in the " +
          "Stripe dashboard and set its signing secret (exact steps: docs/stripe-webhook-setup.md)."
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
    // Fixed body: the constructEvent message describes why verification
    // failed (missing header, timestamp tolerance, ...) — useful to us,
    // a probing aid to anyone else. Stripe only reads the status code.
    console.warn(
      "[webhooks/stripe] signature verification failed:",
      (err as Error).message
    );
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 400 });
  }

  await processStripeEvent(event);

  return NextResponse.json({ received: true });
}
