import { AppShell } from "@/components/nav/AppShell";
import { PaperHandsDisclosureAckHost } from "@/components/wallet/PaperHandsDisclosureAck";
import { FundingSheetHost } from "@/components/wallet/FundingSheetHost";
import { PersonDrawerHost } from "@/components/profile/phone/PersonDrawerHost";
import { TerminalModeProvider } from "@/components/nav/TerminalModeContext";
import { DemoModeProvider } from "@/components/beta/DemoModeContext";
import { getDemoMode } from "@/lib/demoModeServer";
import { DEMO_MODE } from "@/lib/demoMode";
import { CalloutRewardToaster } from "@/components/launchpad/CalloutRewardToaster";
import { getAuthUser, getCurrentUser, isFrozenSession } from "@/lib/auth";
import { hasCurrentConsent } from "@/lib/consent-shared";
import { isAdminUser, getFounderUser } from "@/lib/admin";
import { getBadgesForUser } from "@/lib/badges";
import { badgesGrantReferralAccess } from "@/lib/referralProgram";
import { computePointsWithPerps, pointsTag } from "@/lib/points";
import {
  getRankedLeaderboard,
  mergeDemoLeaderboardRows,
  type RankedUser,
} from "@/lib/points-leaderboard";
import { prisma } from "@/lib/prisma";
import { referralLink } from "@/lib/appOrigin";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { FullPageLinks } from "@/components/nav/FullPageLinks";
import { unstable_cache } from "next/cache";
import {
  ONBOARDING_PATH,
  isOnboarded,
  onboardedAtFromMeta,
  isOnboardingGateEnforced,
  safeInternalPath,
} from "@/app/onboarding/onboarding-state";

// 30s-cached wrappers for the shell chrome ONLY (drawer-header PTS pill +
// viewer badges). Profile pages, the points API and the gift flow keep
// calling computePointsForUser / getBadgesForUser directly so they always
// read fresh values. Accepted trade-off: the layout's PTS pill can lag a
// brand-new engagement by up to 30 seconds. userId is part of the cache key
// (unstable_cache keys on the wrapped function's arguments).
//
// The points come as the total, the part of it that is the perps fill
// ledger's and the multiplier it was given, from one computation
// (computePointsWithPerps is the engine computePointsForUser reads): the nav
// is told the ledger's balance by the credit route and adds only what this
// total does not hold yet (DiamondRewards.tsx, KEPT DIAMONDS). The entry is tagged per user, so that
// route can expire it when it writes and the next render here computes; a
// tag is fixed when the wrapper is made, so this one is made per user, with
// the user in its key.
const getLayoutPoints = (userId: string) =>
  unstable_cache(async () => computePointsWithPerps(userId), ["app-layout-points-with-perps", userId], {
    revalidate: 30,
    tags: [pointsTag(userId)],
  })();
const getLayoutBadges = unstable_cache(
  async (userId: string) => getBadgesForUser(userId),
  ["app-layout-badges"],
  { revalidate: 30 }
);

// The remaining shell queries were UNCACHED, so every navigation re-ran a
// six-way fan-out just to paint chrome that barely changes: a founder lookup
// + follow check, two follow counts, and the linked-accounts list. Stacked on
// the auth round-trips, that was the critical path for every page.
//
// unstable_cache keys on the ARGUMENTS, so passing userId scopes each entry
// per user — no cross-account bleed. 30s matches the points/badges helpers
// above; follower counts and the account switcher tolerate that staleness.
const getLayoutFollowCounts = unstable_cache(
  async (userId: string) => {
    const [followers, following] = await Promise.all([
      prisma.follow.count({ where: { followingId: userId } }),
      prisma.follow.count({ where: { followerId: userId } }),
    ]);
    return { followers, following };
  },
  ["app-layout-follow-counts"],
  { revalidate: 30 }
);

// Diamond rank for the left-nav counter. getRankedLeaderboard is ALREADY a
// 60s unstable_cache over the all-users points scan (the same one /leaderboard
// pays), and it is keyed globally rather than per user — so every authed page
// view in a 60s window shares one scan, not one scan each. We derive the
// viewer's position from that shared list instead of adding a second query.
function rankIn(ranked: RankedUser[], userId: string) {
  const idx = ranked.findIndex((u) => u.id === userId);
  return { rank: idx >= 0 ? idx + 1 : null, total: ranked.length };
}
// The rank is decoration on a nav counter — a failed scan must never take
// down the shell. The counter simply renders without a rank.
const NO_RANK = { rank: null, total: 0 };

// REAL rows only, like the scan it reads: this entry is cached, so the demo
// cohort never enters it (see layoutDiamondRank).
const getLayoutDiamondRank = unstable_cache(
  async (userId: string) => {
    try {
      return rankIn(await getRankedLeaderboard(), userId);
    } catch {
      return NO_RANK;
    }
  },
  ["app-layout-diamond-rank"],
  { revalidate: 60 }
);

/** The nav rank for THIS request. Switch off: the cached real-only rank.
 *  Switch on (an admin's demo view): the same cached scan with the demo
 *  cohort merged per request, outside every cache, so the rank counts the
 *  personas the /leaderboard page shows that viewer. */
async function layoutDiamondRank(userId: string, demo: boolean) {
  if (!demo) return getLayoutDiamondRank(userId);
  try {
    return rankIn(
      mergeDemoLeaderboardRows(await getRankedLeaderboard(), demo),
      userId
    );
  } catch {
    return NO_RANK;
  }
}

const getLayoutFounderPrompt = unstable_cache(
  async (userId: string) => {
    const founder = await getFounderUser();
    if (!founder || founder.id === userId) return false;
    const existing = await prisma.follow.findUnique({
      where: {
        followerId_followingId: { followerId: userId, followingId: founder.id },
      },
      select: { id: true },
    });
    return !existing;
  },
  ["app-layout-founder-prompt"],
  { revalidate: 30 }
);

// NOT cached. This used to sit behind a 30s unstable_cache that nothing
// invalidated, so after adding (or removing) a linked account the
// switcher's router.refresh() re-rendered the STALE list — the new avatar
// didn't appear and users re-linked into the rate limiter thinking it had
// failed. It is one indexed query on ownerId; correctness wins.
const getLayoutLinkedAccounts = async (userId: string) => {
    try {
      const m = (prisma as any).linkedAccount;
      if (!m?.findMany) return [];
      return await m.findMany({
        where: { ownerId: userId },
        orderBy: { lastUsedAt: "desc" },
        // select, not include — this helper's result is persisted in the
        // Next data cache; an include drags every linked account's
        // session-capable refreshToken out of Postgres into that cache.
        select: {
          id: true,
          linked: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
              // The switcher shows each linked account's wallet, so it has
              // to be SELECTED — this query returned only identity fields,
              // which is why the nav rendered no address at all. Prefer the
              // Privy embedded wallet; fall back to a connected external one.
              embeddedWalletAddress: true,
              walletAddress: true,
            },
          },
        },
      });
    } catch {
      return [];
    }
};

/** (app) routes that render for a signed-out visitor (exact paths). */
const PUBLIC_SIGNED_OUT_PATHS = new Set(["/terms", "/support"]);

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) {
    // PUBLIC (app) PAGES — the Terms and Support pages must be readable
    // before signing up and by a locked-out (or frozen) account, so they
    // render signed-out without the app shell (which needs a user). Exact
    // path match only: nothing else in this group is opened by this.
    const publicPath = ((await headers()).get("x-pathname") ?? "").split("?")[0];
    if (PUBLIC_SIGNED_OUT_PATHS.has(publicPath)) {
      return <main className="min-h-screen px-4 py-6">{children}</main>;
    }

    // A frozen account keeps a VALID Supabase session, so sending it to
    // /login deadlocked: the middleware bounces /login back to /feed while a
    // session exists, and this layout bounces /feed back to /login because
    // getCurrentUser() reports frozen users as signed out. Route them to the
    // terminal /frozen page instead (neither protected nor an auth route, so
    // nothing redirects it) where they can actually sign out.
    if (await isFrozenSession()) redirect("/frozen");

    // Preserve the destination. The middleware only appends ?next= for its
    // own protectedPaths list (/feed, /streams, /profile, /settings), so a
    // shared link to any OTHER (app) route — /posts/[id], /diamonds,
    // /diamonds/auctions/[id], /launchpad, /bag-work, /c/[mint] — fell to
    // this redirect bare and dropped the user on /feed after signing in.
    // src/lib/supabase/middleware.ts stamps the pathname on x-pathname for
    // exactly this purpose; fall back to a plain /login if it's missing.
    const pathname = (await headers()).get("x-pathname");
    redirect(
      pathname && pathname.startsWith("/") && !pathname.startsWith("//")
        ? `/login?next=${encodeURIComponent(pathname)}`
        : "/login"
    );
  }

  // ── CONSENT GATE (founder, 2026-12-20: "ask every account once") ──
  // The sign-in sheet records consent as an account is made; accounts that
  // predate it agree once on /consent (outside this group, so no loop) before
  // using the app. A dev preview session has no Supabase account and is not
  // gated. getAuthUser() is the same cached lookup getCurrentUser() used.
  const authUser = await getAuthUser();
  const consentMissing = !!authUser && !hasCurrentConsent(authUser.app_metadata);
  // The onboarding gate's own question (explained below), asked here so a
  // held account is known before either redirect.
  const onboardingMissing =
    isOnboardingGateEnforced() &&
    !isOnboarded({ ...user, onboardedAt: onboardedAtFromMeta(authUser?.app_metadata) });

  // The public pages (Terms, Support) stay readable by the accounts these two
  // gates are holding (/consent links to /terms), but bare, as a signed-out
  // visitor sees them, never in the app shell. This layout is not rendered
  // again by an in-app navigation, so a shell link followed from here would
  // walk past both gates; FullPageLinks makes every same-site link a full
  // page load, which runs them again.
  const gatePath = ((await headers()).get("x-pathname") ?? "").split("?")[0];
  if (PUBLIC_SIGNED_OUT_PATHS.has(gatePath) && (consentMissing || onboardingMissing)) {
    return (
      <main className="min-h-screen px-4 py-6">
        <FullPageLinks>{children}</FullPageLinks>
      </main>
    );
  }

  if (consentMissing) {
    const from = safeInternalPath((await headers()).get("x-pathname"), "/feed");
    redirect(
      from === "/feed" ? "/consent" : `/consent?next=${encodeURIComponent(from)}`
    );
  }

  // ── ONBOARDING GATE ──────────────────────────────────────────
  // A user must have chosen their @handle before they reach the feed
  // (founder, 2026-12-20: "Handle required, rest optional"; the profile
  // steps set a durable flag when they end, finished or skipped). This is THE gate, and it is here
  // rather than in a client effect for the obvious reason: a client
  // redirect is decoration — the RSC payload for /feed has already been
  // rendered and shipped by the time it runs. This layout is the single
  // place every authenticated (app) route funnels through, and it is a
  // server component, so nothing routes around it.
  //
  // WHAT IS EXEMPT, AND WHY EACH IS SAFE — the exemption list is the
  // route tree itself, not a path matcher, so it cannot drift:
  //   · /onboarding (+ /onboarding/*) — outside the (app) group, so this
  //     layout never runs for it. This is the anti-loop: the destination
  //     of the redirect can never re-fire the redirect.
  //   · /login, /signup — the (auth) group, also outside this layout. A
  //     user who cannot sign in has nothing to onboard.
  //   · /api/** — route handlers do not render layouts. Critical: the
  //     onboarding screen itself calls /api/users/check-handle,
  //     /api/upload/{avatar,banner}, /api/me/bootstrap and PATCH /api/me.
  //     Gating those would make the gate unsatisfiable.
  //   · static assets + /_next/** — never rendered through a layout, and
  //     the root middleware already excludes them from its matcher.
  //   · /frozen — outside this group on purpose. getCurrentUser() reports
  //     frozen accounts as signed out, so they are handled above and can
  //     always reach a page that lets them sign out.
  //   · /welcome — outside this group; it runs the SAME check itself (see
  //     src/app/welcome/page.tsx) so it is covered without being able to
  //     bounce anywhere except /onboarding.
  //   · the dev-only *-preview routes — outside this group, `notFound()`
  //     unless NODE_ENV === "development", and sessionless by design.
  //
  // isOnboarded() is the ONE predicate (src/app/onboarding/onboarding-state.ts).
  // /onboarding decides the opposite direction from the same function, so
  // the two can never disagree and ping-pong. There is no `onboardedAt`
  // column yet — the frozen-database handover carries the ALTER TABLE, and
  // swapping to it is a one-line change inside that predicate.
  if (onboardingMissing) {
    // Preserve the destination the same way the sign-in redirect above
    // does, so a shared deep link survives setup instead of dumping the
    // user on /feed. safeInternalPath rejects anything not same-origin
    // and refuses to point back at /onboarding.
    const from = safeInternalPath((await headers()).get("x-pathname"), "/feed");
    redirect(
      from === "/feed"
        ? ONBOARDING_PATH
        : `${ONBOARDING_PATH}?next=${encodeURIComponent(from)}`
    );
  }

  // ── Access gate RETIRED 2026-07-01 ───────────────────────────
  // The $18 subscription gate that used to live here (redirect to
  // /subscribe unless the viewer had an ACTIVE/GRACE_PERIOD/PAST_DUE
  // membership, an active owned org, or admin/founder status) was
  // removed by product decision: the app is free to enter. The $18
  // product returns later as a COSMETIC BADGE, so the Stripe/USDC
  // checkout rails (/subscribe + /api/subscriptions/**) live on for
  // that — only enforcement is gone. Auth above still applies.

  // The viewer's demo switch (beta header toggle). Read once here: it is
  // handed to the client as a prop, so server render and hydration agree,
  // and it decides whether the nav rank counts the demo cohort.
  const demoOn = await getDemoMode();

  // Everything below only feeds the shell chrome and depends solely on
  // user.id (and the switch above), so it runs as ONE parallel join
  // (previously four sequential await stages).
  const [
    // "Follow founder" banner — only when the founder account exists, the
    // viewer isn't the founder, and the viewer doesn't already follow them.
    showFollowFounderPrompt,
    // Mobile drawer header needs follower/following counts + the
    // user's current engagement points + their badges (gold checkmark
    // for the founder, affiliate badges for active org members — see
    // getBadgesForUser for the gating rules), so the header lands
    // fully populated on first paint.
    followersCount,
    followingCount,
    layoutPoints,
    viewerBadges,
    // Mobile drawer footer needs the user's linked accounts so the
    // ⋯ menu can show their avatars next to the Sigma symbol.
    // Defensive against a missing model when prisma generate hasn't
    // run yet — the drawer simply renders no avatars in that case.
    linkedAccounts,
    diamondRank,
  ] = await Promise.all([
    // All six are now cached per user (30s) — see the helpers at the top of
    // this file. This block used to run six uncached queries on EVERY
    // navigation just to paint shell chrome.
    getLayoutFounderPrompt(user.id),
    getLayoutFollowCounts(user.id).then((c) => c.followers),
    getLayoutFollowCounts(user.id).then((c) => c.following),
    getLayoutPoints(user.id),
    getLayoutBadges(user.id),
    getLayoutLinkedAccounts(user.id).then((rows: any[]) =>
      rows.map((r) => ({ id: r.id, user: r.linked }))
    ),
    layoutDiamondRank(user.id, demoOn),
  ]);

  // The nav's referral link is ENTITLEMENT-GATED: only holders of the $18
  // Matrix subscription or a $9 Delta seat get a link, because only they can
  // be paid on it (src/lib/referralProgram.ts). Decided from the
  // already-fetched, already-cached viewerBadges — the same source the
  // server-side gate uses — so this costs zero extra queries and can never
  // disagree with it.
  const referralCode = (user as { referralCode?: string | null }).referralCode;
  const referralUrl =
    badgesGrantReferralAccess(viewerBadges) && referralCode
      ? await referralLink(referralCode)
      : null;

  return (
    // Every signed-in viewer on a beta build (founder 2026-10-24: "my team …
    // should see exactly what I see"). Was admin-only (2026-10-19); this
    // layout only renders for a signed-in user, so DEMO_MODE alone gates it.
    <DemoModeProvider on={demoOn} controls={DEMO_MODE}>
    <TerminalModeProvider>
    <AppShell
      username={user.username}
      userId={user.id}
      displayName={user.displayName}
      avatarUrl={user.avatarUrl}
      isAdmin={isAdminUser(user)}
      followersCount={followersCount}
      followingCount={followingCount}
      points={layoutPoints.points}
      perpsPoints={layoutPoints.perps}
      pointsMultiplier={layoutPoints.multiplier}
      diamondRank={diamondRank.rank}
      diamondTotal={diamondRank.total}
      viewerBadges={viewerBadges}
      linkedAccounts={linkedAccounts}
      embeddedWalletAddress={
        (user as { embeddedWalletAddress?: string | null }).embeddedWalletAddress ?? null
      }
      referralUrl={referralUrl}
      showFollowFounderPrompt={showFollowFounderPrompt}
    >
      {children}
      {/* App-wide listener for "your call is climbing" Diamond-Point
          toasts (resolver cron broadcasts on callouts:<userId>). */}
      <CalloutRewardToaster userId={user.id} />
      {/* The paper-hands acknowledgement the sell path asks through
          (requestPaperHandsAck): the founder's P7 sentence, confirmed once
          per claimed token on this device before the first sell is signed. */}
      <PaperHandsDisclosureAckHost />
      {/* The ONE funding sheet: every Deposit / Fund / Buy-crypto control
          opens it through openFundingSheet() (components/wallet/fundingSheet). */}
      <FundingSheetHost />
      {/* On a phone, a tap on anybody opens their drawer (profile/phone/openPerson). */}
      <PersonDrawerHost me={{ id: user.id, username: user.username, avatarUrl: user.avatarUrl }} />
    </AppShell>
    </TerminalModeProvider>
    </DemoModeProvider>
  );
}
