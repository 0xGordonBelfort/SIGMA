// Creator Dashboard preview — DEV-ONLY no-auth route (OUTSIDE the (app)
// group), following the /membership-preview + /referrals-preview
// convention. Renders the REAL DashboardView (round 31 build-out:
// Membership / Golden Hour / Engagement tabs, token-management links,
// Big Red contracts card, Creator revenue section) on the demo dataset
// with the Membership + creator-subs cards frozen on canned data so
// every section is screenshotable without a session. Demo mode never
// mutates. Hard-404s outside `next dev`.
import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/lib/demoMode";
import { getDashboardDemo } from "@/lib/dashboard/demo";
import type { MembershipDemo } from "@/components/wallet/PanelMembershipTab";
import type { CreatorSubsState } from "@/app/(app)/settings/CreatorSubsCard";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { CreatorRevenueSections } from "@/app/(app)/dashboard/CreatorRevenueSections";
import { ManagedListsSection } from "@/components/dashboard/ManagedListsSection";
import { PhoneDashboard } from "@/components/rewards/phone/PhoneDashboard";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { likelyPhone } from "@/lib/likelyPhone";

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

export default async function DashboardPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  // Preview route outside (app): the build flag stands in for the viewer's
  // demo switch. With the flag off this is the EMPTY hub (no legacy sample).
  const data = getDashboardDemo(DEMO_MODE);
  const desktop = (
    <div className="min-h-screen bg-[#0e100e] px-6 py-8 font-sans text-white antialiased">
      <DashboardView
        data={data}
        membershipDemo={MEMBERSHIP}
        creatorSubsDemo={CREATOR_SUBS}
      />
      {/* Managed lists, as the real /dashboard mounts it. Under DEMO_MODE the
          Pre-launch tab reads the fixture campaigns (one Open, one Whitelist
          with changes not yet saved on chain, one Founder-curated —
          lib/dashboard/demo.ts preLaunchDemoDetail); staged edits apply
          to an in-memory copy and nothing can be signed. */}
      <ManagedListsSection launches={data.launches} demo={data.demo} />
      {/* The creator-revenue band the real /dashboard shell appends below the
          tab panel (earnings over time / referrals / subscribers / payouts).
          DEMO_MODE-only — renders nothing with the flag off. */}
      <CreatorRevenueSections />
    </div>
  );
  // On a phone, the pages the real addresses give it.
  const phone = (
    <div className="font-sans antialiased">
      <PhoneDashboard handle="preview" creator={data} plans={[]} founderTools={null} />
    </div>
  );
  return <TwoLayouts desktop={desktop} phone={phone} likelyPhone={await likelyPhone()} />;
}
