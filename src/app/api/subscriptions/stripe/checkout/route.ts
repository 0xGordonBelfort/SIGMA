// Create Stripe Checkout session for $18/mo subscription
import { NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Look up affiliate to attach to metadata for the webhook
  const affiliate = await prisma.affiliate.findUnique({
    where: { referredId: user.id },
  });

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer_email: user.email,
    client_reference_id: user.id,
    line_items: [
      {
        price: process.env.STRIPE_PRICE_ID_MONTHLY!,
        quantity: 1,
      },
    ],
    metadata: {
      userId: user.id,
      affiliateId: affiliate?.id ?? "",
      referrerId: affiliate?.referrerId ?? "",
    },
    success_url: `${process.env.NEXT_PUBLIC_APP_URL}/settings?sub=success`,
    cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/settings?sub=cancel`,
  });

  return NextResponse.redirect(session.url!, { status: 303 });
}
