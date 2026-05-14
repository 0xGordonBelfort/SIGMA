// Subscribe — required third step of the signup flow.
//
// Lives OUTSIDE the (app) route group so it doesn't render the
// AppShell chrome (sidebar, mobile nav, etc.). The screen is meant
// to feel like the focused, premium subscription gate it is — same
// posture as the signup screens that came before it. Once the user
// completes one of the two tiers and lands back in the app, the
// (app) layout's subscription gate (see /(app)/layout.tsx) will
// stop redirecting them here.
//
// Structure:
//   - Server component: auth check + render the client-side picker.
//     Anonymous users get bounced to /login. Founders / admins are
//     waved through directly to /feed (they don't need to subscribe).
//     Users who already have an active subscription OR own an active
//     org are also waved through — they're done with this gate.
//
//   - Client component: the actual two-card UI lives in
//     ./SubscribeContent.tsx so we can keep this file tiny and
//     server-rendered.

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { SubscribeContent } from "./SubscribeContent";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Choose your plan · Sigma",
  description:
    "Pick between Sigma Membership ($18/month) and the Organization / Founder tier ($99/month) to finish setting up your Sigma account.",
};

export default async function SubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ handle?: string; ref?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // Founders and admins always pass — they shouldn't be billed for the
  // platform they're running.
  if (isAdminUser(user)) redirect("/feed");

  // If the user already has a paid relationship with Sigma (active
  // membership OR an active org they own), they don't need to be on
  // the subscription gate. Send them straight to the feed.
  const hasMembership = await prisma.subscription.findFirst({
    where: {
      userId: user.id,
      status: { in: ["ACTIVE", "GRACE_PERIOD", "PAST_DUE"] as any },
    },
    select: { id: true },
  });
  const hasOwnedActiveOrg = await prisma.organization.findFirst({
    where: { ownerId: user.id, status: "ACTIVE" },
    select: { id: true },
  });
  if (hasMembership || hasOwnedActiveOrg) redirect("/feed");

  const params = await searchParams;
  return (
    <SubscribeContent
      handle={params.handle ?? user.username}
      initialReferralCode={params.ref ?? ""}
    />
  );
}
