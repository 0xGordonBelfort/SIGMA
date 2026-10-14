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
// stands in. getDashboardDemo() hardcodes `demo: true`, so the hub flags itself
// accordingly and nothing invented reads as real.
//
// FOUNDER TOOLS ARE DELIBERATELY ABSENT. On the real page they arrive as a
// server-rendered slot gated by isAdminUser(); there is no viewer here to gate
// on, so passing them would show founder tooling on an unauthenticated route.
// Omitted, not stubbed. Demo mode never mutates; nothing here moves funds.
// Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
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
  const data = { ...getPortfolioDemo(), greenDiamonds: 12_480 };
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
            badgeRows={[]}
            pendingCents={10278}
            paidCents={71076}
          />
        }
        data={data}
        creator={getDashboardDemo()}
        creatorRevenue={<CreatorRevenueSections />}
      />
    </div>
  );
}
