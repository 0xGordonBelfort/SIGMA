// Marketplace preview — DEV-ONLY no-auth route (round 29): the REAL /diamonds
// composition (DiamondsView fed by getDiamondMarketData) under the REAL shell
// chrome (TopBarProvider + shell TwoToneTheme + ShellTopBar), so the merged
// four-tab marketplace (Diamonds · Collections · Auctions · The Vault) can be
// verified sessionless. The real route keeps its auth gate; this hard-404s
// outside `next dev`. (The older /diamonds-preview is the collections arc's
// standalone design sandbox with its own mock chrome — not the real page.)

import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/lib/demoMode";
import { getDiamondMarketData } from "@/lib/diamonds/diamondMarketData";
import { DiamondsView } from "@/components/diamonds/DiamondsView";
import {
  ShellTopBar,
  TopBarProvider,
} from "@/components/chrome/TopBarContext";
import { TwoToneTheme } from "@/components/chrome/TwoToneTheme";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import { DiamondAccountProvider } from "@/components/diamonds/DiamondAccountProvider";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Marketplace — Preview",
};

export default async function MarketplacePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  // Preview route outside (app): the build flag stands in for the viewer's
  // demo switch.
  const data = await getDiamondMarketData(DEMO_MODE);
  return (
    <DiamondRewardsProvider>
      {/* Same provider the real /diamonds layout seeds. */}
      <DiamondAccountProvider
        initialSolBalance={data.solBalance}
        onchainLive={data.live === true}
      >
      <TopBarProvider>
        <div className="min-h-screen bg-ink-900 px-4 pt-4 pb-6 sm:px-7">
          <TwoToneTheme />
          <ShellTopBar />
          <DiamondsView
            data={data}
            canCreateAuctions={false}
            canLootAuctions={false}
            viewerId={null}
          />
        </div>
      </TopBarProvider>
      </DiamondAccountProvider>
    </DiamondRewardsProvider>
  );
}
