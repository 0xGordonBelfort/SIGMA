// Trade View V2 — no-auth DESIGN PREVIEW of the expanded trading view, rendered
// from the TV2_DEMO_TOKEN fixture.
//
// The real, mint-resolved view lives at /trade-view-v2/[mint]. This route exists
// only so the design can be opened without a live token; it drives the exact
// same components through the same Tv2TokenProvider, so the two never drift.
//
// CHANGE #1: now renders inside the REAL <AppShell/> (LeftSidebar nav + chrome,
// unmodified) with a mock viewer — the Pump sidebar is gone, replaced by our
// app's normal left navigation. Same pattern as /token-trade-full; AppShell is
// self-contained (provides all its own contexts) and only needs display props.
//
// DEV-ONLY: hard-404 outside `next dev` (same gate as every *-preview sandbox,
// e.g. cue-card-review/page.tsx) — otherwise any logged-out visitor in prod
// gets the full app chrome rendered as a fake signed-in "degen" viewer.

import { notFound } from "next/navigation";
import { AppShell } from "@/components/nav/AppShell";
import { TradeViewV2Preview } from "@/components/launchpad/tradeViewV2/TradeViewV2Preview";
import { TV2_DEMO_TOKEN } from "@/components/launchpad/tradeViewV2/TradeViewV2";

export const metadata = {
  title: "Trade View V2 — Design Preview",
};

export const dynamic = "force-dynamic";

export default function TradeViewV2Page() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <>
      {/* The route-scoped palette (recoloring the app's neutral "ink" chrome —
          LeftSidebar + nav divider — to the page's green-tinted tones) is now
          provided by <TwoToneTheme/>, mounted inside <TradeViewV2/>. The frozen
          LeftSidebar component itself is still never touched. */}
      <AppShell
        username="degen"
        userId="preview-viewer"
        displayName="Degen"
        avatarUrl={null}
        isAdmin={false}
        followersCount={0}
        followingCount={0}
        points={0}
        viewerBadges={[]}
        linkedAccounts={[]}
        embeddedWalletAddress={null}
        referralUrl={null}
        showFollowFounderPrompt={false}
      >
        <TradeViewV2Preview token={TV2_DEMO_TOKEN} />
      </AppShell>
    </>
  );
}
