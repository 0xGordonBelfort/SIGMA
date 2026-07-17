"use client";

// Diamonds landing (:3040 preview) — design-review sandbox for /diamonds.
// Renders the REAL AppShell (frozen LeftSidebar, mock viewer) + the
// platform-standard top bar (the ONE allowed difference vs :3000), and below
// it the REAL DiamondsView over the demo market — so the tabs, spacing,
// carousels, and table are byte-identical to localhost:3000/diamonds by
// construction. Iterate here; approved changes cherry-pick to the
// feat/diamonds-integration branch that :3000 serves.

import { useMemo, useState } from "react";
import { AppShell } from "@/components/nav/AppShell";
import { SigmaTopBar } from "@/components/chrome/SigmaTopBar";
import { DiamondsView } from "@/components/diamonds/DiamondsView";
import { DiamondAccountProvider } from "@/components/diamonds/DiamondAccountProvider";
import { demoDiamondMarket } from "@/lib/diamonds/demo";

export function DiamondsLandingPreview() {
  // The top-bar search is the editing-convenience header only — the landing
  // below renders its own search, exactly like :3000.
  const [search, setSearch] = useState("");
  const data = useMemo(() => ({ ...demoDiamondMarket(), balance: 12480 }), []);
  return (
    <AppShell
      username="degen"
      userId="preview-viewer"
      displayName="Degen"
      avatarUrl={null}
      isAdmin={false}
      followersCount={0}
      followingCount={0}
      points={12480}
      viewerBadges={[]}
      linkedAccounts={[]}
      embeddedWalletAddress={null}
      referralUrl={null}
      showFollowFounderPrompt={false}
    >
      {/* Universal app chrome: flush to the top + edges of the content column
          (cancels AppShell main's px-4 / lg:pt-4 around it). */}
      <div className="-mx-4 lg:-mt-4">
        <SigmaTopBar search={search} onSearchChange={setSearch} />
      </div>
      {/* Same provider the real /diamonds route layout seeds (demo play-money
          settlement — onchainLive=false in the sandbox). */}
      <DiamondAccountProvider initialSolBalance={data.solBalance} onchainLive={false}>
        <div className="pt-4">
          <DiamondsView data={data} canCreateAuctions={false} canLootAuctions={false} viewerId="preview-viewer" demoAuctionBoard />
        </div>
      </DiamondAccountProvider>
    </AppShell>
  );
}
