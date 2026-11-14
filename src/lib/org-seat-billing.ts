// Org Δ-seat billing sync — the ONE place that makes the Stripe seat
// quantity match the org's ACTIVE member count.
//
// Two jobs the members routes used to get wrong:
//   1. LAZY SEAT ITEM. Card checkout no longer bills a phantom seat for a
//      memberless org (orgs/[slug]/checkout), so a subscription can exist
//      with no ORG_SEAT item. The first member add creates it here, and
//      the item id is stored on the org so later adds/removes update it.
//   2. HONEST RESULT. A Stripe failure used to be swallowed while the UI
//      said "prorated on your card now". The caller now gets `synced:
//      false` and must say the seat was NOT billed yet.
import { prisma } from "@/lib/prisma";
import { stripe, resolvePriceId } from "@/lib/stripe";

export interface SeatSyncResult {
  /** True when Stripe now bills exactly `seats`, or the org has no live card
   *  subscription to sync (USDC / pending orgs bill at their next payment;
   *  a CANCELED org's ended subscription bills nothing). */
  synced: boolean;
}

export async function syncOrgSeatQuantity(org: {
  id: string;
  stripeSubscriptionId: string | null;
  seatSubscriptionItem: string | null;
  status: string;
}): Promise<SeatSyncResult & { seats: number }> {
  const seats = await prisma.organizationMember.count({
    where: { organizationId: org.id, status: "ACTIVE" },
  });
  if (!org.stripeSubscriptionId) return { synced: true, seats };
  // A CANCELED org keeps its binding, but Stripe has ended the subscription:
  // there is no card to bill and an item update would only be refused. The
  // seat count is billed afresh by whatever checkout reactivates the org.
  if (org.status === "CANCELED") return { synced: true, seats };

  try {
    if (org.seatSubscriptionItem) {
      await stripe.subscriptionItems.update(org.seatSubscriptionItem, {
        quantity: seats,
        proration_behavior: "create_prorations",
      });
      return { synced: true, seats };
    }
    // No seat item yet (memberless at checkout). Nothing to bill at 0.
    if (seats === 0) return { synced: true, seats };
    const price = resolvePriceId("ORG_SEAT", "month");
    if (!price.ok) {
      console.error("[org-seats] STRIPE_PRICE_ID_ORG_SEAT is not configured");
      return { synced: false, seats };
    }
    const item = await stripe.subscriptionItems.create({
      subscription: org.stripeSubscriptionId,
      price: price.priceId,
      quantity: seats,
      proration_behavior: "create_prorations",
    });
    await prisma.organization.update({
      where: { id: org.id },
      data: { seatSubscriptionItem: item.id },
    });
    return { synced: true, seats };
  } catch (e) {
    // Stripe ended the subscription before our row caught up (the
    // customer.subscription.deleted event not yet processed): nothing is
    // billed, so there is nothing to report as unsynced.
    const sub = await stripe.subscriptions
      .retrieve(org.stripeSubscriptionId)
      .catch(() => null);
    if (sub && (sub.status === "canceled" || sub.status === "incomplete_expired")) {
      return { synced: true, seats };
    }
    console.error(
      `[org-seats] Stripe seat sync failed for org ${org.id} (want ${seats}):`,
      e
    );
    return { synced: false, seats };
  }
}
