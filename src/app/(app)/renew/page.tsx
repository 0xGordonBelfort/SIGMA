// /renew — the renewal deep-link target for SUBSCRIPTION_RENEWAL_DUE /
// SUBSCRIPTION_PAYMENT_FAILED notifications (and the Membership tab's
// renew CTAs). The Notification model has no payload column, so this
// route resolves WHAT is due server-side from the session:
//
//   • `?kind=matrix` → straight to the Matrix pay surface (the caller knows
//     it is about the badge — never bounce it to an org);
//   • `?kind=org`    → the most-due owned USDC org, if any;
//   • no kind        → whichever is MORE urgent: a lapsed payment (Matrix in
//     GRACE_PERIOD/PAST_DUE, org PAST_DUE) beats one merely inside the 7-day
//     window; on a tie the earlier period end wins. A Matrix renewal-due or
//     payment-failed notice used to be unreachable for any org owner,
//     because the org check ran first and unconditionally.
//
// Founder-whitelisted org owners owe nothing — the renewals cron rolls their
// currentPeriodEnd a month at a time, so every month they sat inside the
// window and got bounced into an org renewal flow for a free org. They are
// excluded from the org branch entirely.
//
// The Matrix surface is the REAL BadgesModal, open, over the app background
// (its USDC rail extends a live SOLANA sub and its status fetch shows
// Active/grace states honestly). The org surface is the org dashboard,
// whose billing card is already in renew mode.
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isUserOrgWhitelisted } from "@/lib/org-billing";
import { RenewClient } from "./RenewClient";

export const dynamic = "force-dynamic";

const RENEWAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export default async function RenewPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string | string[] }>;
}) {
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const sp = await searchParams;
  const kindRaw = Array.isArray(sp.kind) ? sp.kind[0] : sp.kind;
  const kind = kindRaw === "matrix" || kindRaw === "org" ? kindRaw : null;
  if (kind === "matrix") return <RenewClient />;

  const windowEnd = new Date(Date.now() + RENEWAL_WINDOW_MS);

  const [whitelisted, dueOrg, dueMatrix] = await Promise.all([
    isUserOrgWhitelisted(me.id),
    prisma.organization.findFirst({
      where: {
        ownerId: me.id,
        stripeSubscriptionId: null,
        OR: [
          { status: "PAST_DUE" },
          { status: "ACTIVE", currentPeriodEnd: { not: null, lte: windowEnd } },
        ],
      },
      // Most-overdue first when several orgs qualify.
      orderBy: { currentPeriodEnd: "asc" },
      select: { slug: true, status: true, currentPeriodEnd: true },
    }),
    kind === "org"
      ? Promise.resolve(null)
      : prisma.subscription.findFirst({
          where: {
            userId: me.id,
            kind: "GREEN_MATRIX",
            method: "SOLANA",
            OR: [
              { status: { in: ["GRACE_PERIOD", "PAST_DUE"] } },
              { status: "ACTIVE", currentPeriodEnd: { lte: windowEnd } },
            ],
          },
          orderBy: { currentPeriodEnd: "asc" },
          select: { status: true, currentPeriodEnd: true },
        }),
  ]);

  const org = whitelisted ? null : dueOrg;
  if (!org) return <RenewClient />;
  if (!dueMatrix) redirect(`/orgs/${org.slug}/dashboard`);

  // Both are due — send the viewer to the more urgent one.
  const orgLapsed = org.status === "PAST_DUE";
  const matrixLapsed = dueMatrix.status !== "ACTIVE";
  if (orgLapsed !== matrixLapsed) {
    if (orgLapsed) redirect(`/orgs/${org.slug}/dashboard`);
    return <RenewClient />;
  }
  const orgEnd = org.currentPeriodEnd?.getTime() ?? 0;
  if (orgEnd < dueMatrix.currentPeriodEnd.getTime()) redirect(`/orgs/${org.slug}/dashboard`);
  return <RenewClient />;
}
