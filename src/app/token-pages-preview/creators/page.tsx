// Creator Tokens preview — DEV-ONLY no-auth route rendering the REAL
// CreatorTokensView over REAL TokenLaunch rows (same filter semantics as
// /api/launchpad/live). Hard-404s outside `next dev`.

import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/lib/demoMode";
import { getCreatorsGrid } from "@/lib/cuecards/data";
import { CreatorTokensView } from "@/components/cuecards/CreatorTokensView";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Creator Tokens — Preview",
};

export default async function CreatorsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  // Preview route: the build flag stands in for the viewer's demo switch.
  const items = await getCreatorsGrid(DEMO_MODE);
  return (
    // The app shell normally mounts the DiamondRewards bus; the preview
    // mounts its own so heart-tap FX behave identically here.
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 px-4 py-6 sm:px-7">
        <CreatorTokensView items={items} />
      </div>
    </DiamondRewardsProvider>
  );
}
