// Trade View V2 — no-auth standalone preview of the Pump.fun-style coin page
// recreation (design bake-off candidate vs /token-trade-full).
//
// CHANGE #1: now renders inside the REAL <AppShell/> (LeftSidebar nav + chrome,
// unmodified) with a mock viewer — the Pump sidebar is gone, replaced by our
// app's normal left navigation. Same pattern as /token-trade-full; AppShell is
// self-contained (provides all its own contexts) and only needs display props.

import { AppShell } from "@/components/nav/AppShell";
import { TradeViewV2Preview } from "@/components/launchpad/tradeViewV2/TradeViewV2Preview";

export const metadata = {
  title: "Trade View V2 — Pump-style Preview",
};

export const dynamic = "force-dynamic";

export default function TradeViewV2Page() {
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
        <TradeViewV2Preview />
      </AppShell>
    </>
  );
}
