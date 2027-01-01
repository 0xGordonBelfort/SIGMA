// Dashboard preview (/portfolio-preview) — DEV-ONLY no-auth route (OUTSIDE the
// (app) group), following the /dashboard-preview + /referrals-preview
// convention. /portfolio itself is auth-gated and 307s to /login, so this is
// the only way to render the REAL PortfolioView and check that the DEMO_MODE
// fixture actually reaches the screen.
//
// Since the 2026-10-09 merge that means BOTH halves: the Holdings mode
// (net-worth hero, five KPI tiles, six tabs) and the Creator mode (the embedded
// creator hub). Use the Holdings ⇄ Creator switch under the header.
//
// ⚠️ THE CREATOR HALF USES THE DEMO SAMPLE HERE, NOT A REAL READ. The live page
// gets it from loadCreatorHub(), which queries TokenLaunch — that is
// server-only (prisma) and there is no session on this route, so the fixture
// stands in. getDashboardDemo(DEMO_MODE) flags itself `demo: true` under the
// flag, so nothing invented reads as real; with the flag off it is the EMPTY
// hub (the legacy sample is gone), and getPortfolioDemo(DEMO_MODE) likewise
// returns an empty portfolio.
//
// FOUNDER TOOLS ARE DELIBERATELY ABSENT. On the real page they arrive as a
// server-rendered slot gated by isAdminUser(); there is no viewer here to gate
// on, so passing them would show founder tooling on an unauthenticated route.
// Omitted, not stubbed. Demo mode never mutates; nothing here moves funds.
// Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/lib/demoMode";
import { getPortfolioDemo } from "@/lib/portfolio/demo";
import { getDashboardDemo } from "@/lib/dashboard/demo";
import { PortfolioView } from "@/components/portfolio/PortfolioView";
import { ReferralsScreen } from "@/components/referrals/ReferralsScreen";
import { CreatorRevenueSections } from "@/app/(app)/dashboard/CreatorRevenueSections";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Dashboard — Preview",
};

export default function PortfolioPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  // Stands in for the viewer's real persisted User.greenDiamonds.
  const data = { ...getPortfolioDemo(DEMO_MODE), greenDiamonds: 12_480 };
  return (
    <div className="min-h-screen bg-[#0e100e] px-6 py-8 font-sans text-white antialiased">
      {/* The Rewards tab needs a server-rendered slot on the real page; here
          it gets shape-only props so the tab can be reviewed sessionless.
          The token half still fetches /api/wallet/referrals-summary, exactly
          as it does in production. */}
      <PortfolioView
        rewards={
          <ReferralsScreen
            referralUrl="https://sigma.fun/signup?ref=PREVIEW"
            programAccess
            badgeMonthlyUsd={37.8}
            badgeRows={[
              {
                key: "demo-matrix",
                username: "kirawave",
                displayName: "Kira",
                avatarUrl: null,
                tier: "MATRIX",
                status: "ACTIVE",
                monthlyUsd: 7.02,
              },
              {
                key: "demo-gold",
                username: "leofounder",
                displayName: "Leo",
                avatarUrl: null,
                tier: "GOLD",
                status: "ACTIVE",
                orgName: "Leo Labs",
                seats: 6,
                monthlyUsd: 30.6,
              },
            ]}
            pendingCents={10278}
            paidCents={71076}
            /* ⚠️ PREVIEW ONLY, AND DELIBERATELY NOT ON /portfolio.
               The Token Trading (DEX) card read "Couldn't load — refresh to
               retry" here because its data comes from
               /api/wallet/referrals-summary, which needs a session this
               sessionless route does not have. That is the card working
               correctly, not a bug.

               `demoToken` makes it render so the design can be reviewed. It
               is passed HERE and nowhere else: the real Rewards tab on
               /portfolio shows a creator their own earnings, and seeding
               fabricated referral money into that surface is not a design
               decision, it is a false statement about what they are owed. */
            demoToken={{
              totals: {
                referredCount: 12,
                launchVolumeSol: 412.8,
                dexVolumeSol: 1864.2,
                dexEarningsSol: 0,
                tradeEarningsUsd: 167.76,
              },
              referred: [
                {
                  username: "kirawave",
                  displayName: "Kira",
                  avatarUrl: null,
                  joinedAt: "2026-06-02T00:00:00.000Z",
                  launchVolumeSol: 180.4,
                  dexVolumeSol: 902.1,
                },
                {
                  username: "tobimakes",
                  displayName: "Tobi",
                  avatarUrl: null,
                  joinedAt: "2026-07-14T00:00:00.000Z",
                  launchVolumeSol: 142.0,
                  dexVolumeSol: 661.9,
                },
              ],
            }}
          />
        }
        data={data}
        creator={getDashboardDemo(DEMO_MODE)}
        creatorRevenue={<CreatorRevenueSections />}
      />
    </div>
  );
}
