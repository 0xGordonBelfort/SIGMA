import { headers } from "next/headers";
import { AppShell } from "@/components/nav/AppShell";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { CalloutRewardToaster } from "@/components/launchpad/CalloutRewardToaster";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser, getFounderUser } from "@/lib/admin";
import { getBadgesForUser } from "@/lib/badges";
import { computePointsForUser } from "@/lib/points";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";

/**
 * Routes inside (app) that should NOT redirect to /subscribe even
 * when the viewer has no active subscription. Most are part of the
 * "complete your subscription" flow itself:
 *
 *   • /orgs/new      — the Organization tier checkout entry point
 *   • /orgs          — browse, mostly informational
 *   • /welcome       — post-subscription welcome screen
 *   • /settings      — the user can manage account / email here
 *                      even before completing a subscription
 *
 * Everything else under (app) requires the user to have completed
 * one of the two subscription tiers (or be an admin/founder).
 */
const SUBSCRIPTION_GATE_EXEMPT_PREFIXES = [
  "/orgs/new",
  "/orgs",
  "/welcome",
  "/settings",
];

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // ── Subscription gate ────────────────────────────────────────
  // Users must have either an active Sigma membership OR an active
  // owned organization to access the main app. If they have neither,
  // bounce them to /subscribe — except on the gate-exempt routes
  // listed above (so they can complete org setup, browse orgs, see
  // the welcome screen, or fix their email/account in Settings).
  // Admins and founders always pass.
  if (!isAdminUser(user)) {
    const pathname = (await headers()).get("x-pathname") ?? "";
    const isExempt = SUBSCRIPTION_GATE_EXEMPT_PREFIXES.some((p) =>
      pathname.startsWith(p)
    );
    if (!isExempt) {
      const [hasMembership, hasOwnedActiveOrg] = await Promise.all([
        prisma.subscription.findFirst({
          where: {
            userId: user.id,
            status: { in: ["ACTIVE", "GRACE_PERIOD", "PAST_DUE"] as any },
          },
          select: { id: true },
        }),
        prisma.organization.findFirst({
          where: { ownerId: user.id, status: "ACTIVE" },
          select: { id: true },
        }),
      ]);
      if (!hasMembership && !hasOwnedActiveOrg) {
        redirect(`/subscribe?handle=${encodeURIComponent(user.username)}`);
      }
    }
  }

  // Decide if we should show the "follow founder" banner — only when:
  //  - the founder account exists,
  //  - the viewer isn't the founder,
  //  - the viewer doesn't already follow them.
  let showFollowFounderPrompt = false;
  const founder = await getFounderUser();
  if (founder && founder.id !== user.id) {
    const existing = await prisma.follow.findUnique({
      where: {
        followerId_followingId: {
          followerId: user.id,
          followingId: founder.id,
        },
      },
      select: { id: true },
    });
    showFollowFounderPrompt = !existing;
  }

  // Mobile drawer header needs follower/following counts + the
  // user's current engagement points + their badges (gold checkmark
  // for the founder, affiliate badges for active org members — see
  // getBadgesForUser for the gating rules). Fan out so the header
  // lands fully populated on first paint.
  const [followersCount, followingCount, points, viewerBadges] =
    await Promise.all([
      prisma.follow.count({ where: { followingId: user.id } }),
      prisma.follow.count({ where: { followerId: user.id } }),
      computePointsForUser(user.id),
      getBadgesForUser(user.id),
    ]);

  // Mobile drawer footer needs the user's linked accounts so the
  // ⋯ menu can show their avatars next to the Sigma symbol.
  // Defensive against a missing model when prisma generate hasn't
  // run yet — the drawer simply renders no avatars in that case.
  let linkedAccounts: {
    id: string;
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    };
  }[] = [];
  try {
    const m = (prisma as any).linkedAccount;
    if (m?.findMany) {
      const rows = await m.findMany({
        where: { ownerId: user.id },
        orderBy: { lastUsedAt: "desc" },
        include: {
          linked: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
        },
      });
      linkedAccounts = rows.map((r: any) => ({
        id: r.id,
        user: r.linked,
      }));
    }
  } catch {
    /* ignore — falls back to empty list */
  }

  return (
    <TerminalModeProvider>
    <AppShell
      username={user.username}
      userId={user.id}
      displayName={user.displayName}
      avatarUrl={user.avatarUrl}
      isAdmin={isAdminUser(user)}
      followersCount={followersCount}
      followingCount={followingCount}
      points={points}
      viewerBadges={viewerBadges}
      linkedAccounts={linkedAccounts}
      embeddedWalletAddress={
        (user as { embeddedWalletAddress?: string | null }).embeddedWalletAddress ?? null
      }
      showFollowFounderPrompt={showFollowFounderPrompt}
    >
      {children}
      {/* App-wide listener for "your call is climbing" Diamond-Point
          toasts (resolver cron broadcasts on callouts:<userId>). */}
      <CalloutRewardToaster userId={user.id} />
    </AppShell>
    </TerminalModeProvider>
  );
}
