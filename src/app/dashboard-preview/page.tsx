// Creator Dashboard preview — DEV-ONLY no-auth route (OUTSIDE the (app)
// group), following the /membership-preview + /referrals-preview
// convention. Renders the REAL DashboardView (round 31 build-out:
// Membership / Golden Hour / Engagement tabs, token-management links,
// Big Red contracts card, Creator revenue section) on the demo dataset
// with the Membership + creator-subs cards frozen on canned data so
// every section is screenshotable without a session. Demo mode never
// mutates. Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
import { getDashboardDemo } from "@/lib/dashboard/demo";
import type { MembershipDemo } from "@/components/wallet/PanelMembershipTab";
import type { CreatorSubsState } from "@/app/(app)/settings/CreatorSubsCard";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { CreatorRevenueSections } from "@/app/(app)/dashboard/CreatorRevenueSections";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Creator Dashboard — Preview",
};

const IN_20_DAYS = new Date(Date.now() + 20 * 86400e3).toISOString();

/** Matrix-badge holder — the common single-creator case. */
const MEMBERSHIP: MembershipDemo = {
  summary: {
    matrix: {
      id: "demo-sub-1",
      status: "ACTIVE",
      method: "SOLANA",
      currentPeriodEnd: IN_20_DAYS,
      priceUsd: 18,
      cancelPending: false,
      renewalDue: false,
    },
    goldOrg: null,
    deltaSeat: null,
    diamondMultiplier: 1,
  },
};

/** Subs configured + live — shows the toggle/price/net-revenue state. */
const CREATOR_SUBS: CreatorSubsState = {
  migrated: true,
  entitled: true,
  enabled: true,
  priceUsd: 5,
  subscriberCount: 128,
  estMonthlyNetUsd: 595.2,
};

export default function DashboardPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="min-h-screen bg-[#0e100e] px-6 py-8 font-sans text-white antialiased">
      <DashboardView
        data={getDashboardDemo()}
        membershipDemo={MEMBERSHIP}
        creatorSubsDemo={CREATOR_SUBS}
      />
      {/* The creator-revenue band the real /dashboard shell appends below the
          tab panel (earnings over time / referrals / subscribers / payouts).
          DEMO_MODE-only — renders nothing with the flag off. */}
      {/* Fed the demo launches so the whitelist block is reviewable here —
          with no launches it correctly renders its empty state, which shows
          nothing of the picker or the curated list. */}
      <CreatorRevenueSections
        launches={getDashboardDemo()
          .launches.filter((l) => l.kind === "PUMP_MAX")
          .map((l) => ({
            mint: l.mint,
            name: l.name,
            symbol: l.ticker,
            kind: "presale" as const,
          }))}
      />
    </div>
  );
}
