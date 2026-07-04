// Stripe webhook — signature verification only. All event handling lives in
// src/lib/stripe-webhook.ts (processStripeEvent) so the subscription/org/
// affiliate logic can be exercised directly by harnesses without forging a
// Stripe signature. Keep this file dumb: verify, delegate, ack.
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { stripe } from "@/lib/stripe";
import { processStripeEvent } from "@/lib/stripe-webhook";
import type Stripe from "stripe";

// Important: Stripe needs raw body for signature verification
export async function POST(req: Request) {
  const sig = (await headers()).get("stripe-signature");
  if (!sig) return new NextResponse("No signature", { status: 400 });

  const rawBody = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      rawBody,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET!
    );
  } catch (err) {
    return new NextResponse(`Webhook Error: ${(err as Error).message}`, {
      status: 400,
    });
  }

  await processStripeEvent(event);

  return NextResponse.json({ received: true });
}
