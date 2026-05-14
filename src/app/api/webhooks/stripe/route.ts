// Stripe webhook — handle subscription lifecycle + record affiliate payouts
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { stripe, affiliateCutCents } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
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

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const subId = session.subscription as string;
      const kind = session.metadata?.kind;
      if (!subId) break;

      const stripeSub = await stripe.subscriptions.retrieve(subId);

      // Org subscription path — bind subscription to org, capture price item ids
      if (kind === "org_subscription") {
        const orgId = session.metadata?.orgId;
        if (!orgId) break;

        const baseItem = stripeSub.items.data.find(
          (i) => i.price.id === process.env.STRIPE_PRICE_ID_ORG_BASE
        );
        const seatItem = stripeSub.items.data.find(
          (i) => i.price.id === process.env.STRIPE_PRICE_ID_ORG_SEAT
        );

        await prisma.organization.update({
          where: { id: orgId },
          data: {
            status: "ACTIVE",
            stripeSubscriptionId: subId,
            stripeCustomerId: stripeSub.customer as string,
            baseSubscriptionItem: baseItem?.id ?? null,
            seatSubscriptionItem: seatItem?.id ?? null,
            currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
          },
        });
        break;
      }

      // Personal $18 subscription path
      const userId = session.metadata?.userId;
      if (!userId) break;

      await prisma.subscription.upsert({
        where: { externalId: subId },
        update: {
          status: "ACTIVE",
          currentPeriodStart: new Date(stripeSub.current_period_start * 1000),
          currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
        },
        create: {
          userId,
          method: "STRIPE",
          externalId: subId,
          status: "ACTIVE",
          currentPeriodStart: new Date(stripeSub.current_period_start * 1000),
          currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
        },
      });
      break;
    }

    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      const subId = invoice.subscription as string;
      if (!subId) break;

      // ── Org subscription path ────────────────────────────────
      // Org billings flow through here on every renewal. Update
      // the org status, then ALSO record a Payment + an
      // AffiliatePayout at the org rate (20%) so the org owner's
      // referrer gets paid out monthly just like the membership
      // path below. Without this branch, org subs would have
      // paid out $0 to affiliates — a bug, since the marketing
      // copy promises the same lifetime split for both tiers.
      const org = await prisma.organization.findUnique({
        where: { stripeSubscriptionId: subId },
      });
      if (org) {
        const stripeSub = await stripe.subscriptions.retrieve(subId);
        await prisma.organization.update({
          where: { id: org.id },
          data: {
            status: "ACTIVE",
            currentPeriodEnd: new Date(stripeSub.current_period_end * 1000),
          },
        });

        // Record the Payment against the org owner (Payment.userId
        // requires a User; subscriptionId is optional and stays null
        // since org subs don't have a personal Subscription row).
        const orgPayment = await prisma.payment.upsert({
          where: { externalId: invoice.id! },
          update: { status: "succeeded" },
          create: {
            userId: org.ownerId,
            amountUsdCents: invoice.amount_paid,
            method: "STRIPE",
            externalId: invoice.id!,
            status: "succeeded",
          },
        });

        // Affiliate payout (20% — AFFILIATE_PERCENTAGE_ORG in
        // src/lib/stripe.ts). $99 * 0.20 = $19.80 → 1980¢, marketed
        // as "$20/mo to the referrer".
        const orgAffiliate = await prisma.affiliate.findUnique({
          where: { referredId: org.ownerId },
        });
        if (orgAffiliate) {
          await prisma.affiliatePayout.upsert({
            where: { id: `${orgPayment.id}-affiliate` },
            update: {},
            create: {
              id: `${orgPayment.id}-affiliate`,
              affiliateId: orgAffiliate.id,
              paymentId: orgPayment.id,
              payeeId: orgAffiliate.referrerId,
              amountUsdCents: affiliateCutCents(invoice.amount_paid, "org"),
              method: "STRIPE",
              status: "pending",
            },
          });
        }
        break;
      }

      // ── Personal Sigma Membership path ───────────────────────
      const sub = await prisma.subscription.findUnique({
        where: { externalId: subId },
      });
      if (!sub) break;

      const payment = await prisma.payment.upsert({
        where: { externalId: invoice.id! },
        update: { status: "succeeded" },
        create: {
          userId: sub.userId,
          subscriptionId: sub.id,
          amountUsdCents: invoice.amount_paid,
          method: "STRIPE",
          externalId: invoice.id!,
          status: "succeeded",
        },
      });

      // Affiliate payout (39% — AFFILIATE_PERCENTAGE in src/lib/stripe.ts).
      // $18 * 0.39 = $7.02 → 702¢, marketed as "$7/mo to the referrer".
      const affiliate = await prisma.affiliate.findUnique({
        where: { referredId: sub.userId },
      });
      if (affiliate) {
        await prisma.affiliatePayout.upsert({
          where: { id: `${payment.id}-affiliate` },
          update: {},
          create: {
            id: `${payment.id}-affiliate`,
            affiliateId: affiliate.id,
            paymentId: payment.id,
            payeeId: affiliate.referrerId,
            amountUsdCents: affiliateCutCents(invoice.amount_paid, "membership"),
            method: "STRIPE",
            status: "pending",
          },
        });
      }
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      // Personal subscription
      await prisma.subscription
        .update({
          where: { externalId: sub.id },
          data: { status: "CANCELED", canceledAt: new Date() },
        })
        .catch(() => {});
      // Org subscription
      await prisma.organization
        .update({
          where: { stripeSubscriptionId: sub.id },
          data: { status: "CANCELED" },
        })
        .catch(() => {});
      break;
    }

    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription;
      // Reflect status changes (past_due, etc.) on the org row
      await prisma.organization
        .update({
          where: { stripeSubscriptionId: sub.id },
          data: {
            status:
              sub.status === "active"
                ? "ACTIVE"
                : sub.status === "past_due"
                  ? "PAST_DUE"
                  : sub.status === "canceled"
                    ? "CANCELED"
                    : "PENDING_PAYMENT",
            currentPeriodEnd: new Date(sub.current_period_end * 1000),
          },
        })
        .catch(() => {});
      break;
    }
  }

  return NextResponse.json({ received: true });
}
