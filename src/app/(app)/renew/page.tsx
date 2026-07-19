// /renew — the renewal deep-link target for SUBSCRIPTION_RENEWAL_DUE /
// SUBSCRIPTION_PAYMENT_FAILED notifications (and the Membership tab's
// renew CTAs). The Notification model has no payload column, so this
// route resolves WHAT is due server-side from the session:
//
//   • an owned USDC org (no Stripe sub) that's PAST_DUE or inside the
//     7-day renewal window → its dashboard hosts the org renew flow
//     (redirect there; the billing card is already in renew mode);
//   • otherwise → the Matrix pay surface: the REAL BadgesModal, open,
//     over the app background (its USDC rail extends a live SOLANA sub
//     and its status fetch shows Active/grace states honestly).
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { RenewClient } from "./RenewClient";

export const dynamic = "force-dynamic";

const RENEWAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export default async function RenewPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const dueOrg = await prisma.organization.findFirst({
    where: {
      ownerId: me.id,
      stripeSubscriptionId: null,
      OR: [
        { status: "PAST_DUE" },
        {
          status: "ACTIVE",
          currentPeriodEnd: {
            not: null,
            lte: new Date(Date.now() + RENEWAL_WINDOW_MS),
          },
        },
      ],
    },
    // Most-overdue first when several orgs qualify.
    orderBy: { currentPeriodEnd: "asc" },
    select: { slug: true },
  });
  if (dueOrg) redirect(`/orgs/${dueOrg.slug}/dashboard`);

  return <RenewClient />;
}
