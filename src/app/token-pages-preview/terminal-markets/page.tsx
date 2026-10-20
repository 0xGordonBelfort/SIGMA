// DEV-ONLY smoke/review mount of the REAL prediction-markets page layout
// (PredictionMarketsPageLayout) — the exact component /prediction-markets
// AND the Terminal's Predictions tab render — over the real open-market
// feed, so the cue-card grid swap can be reviewed without a session.
// Hard-404s outside `next dev`.

import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/lib/demoMode";
import { getOpenPredictionMarkets } from "@/lib/predictions/getOpenMarkets";
import { PredictionMarketsPageLayout } from "@/components/prediction-markets/PredictionMarketsPageLayout";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Thesis Markets (real layout) — Preview",
};

export default async function TerminalMarketsSmokePage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const markets = await getOpenPredictionMarkets(DEMO_MODE);
  return (
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 px-4">
        <div className="mx-auto max-w-[640px]">
          <PredictionMarketsPageLayout markets={markets} />
        </div>
      </div>
    </DiamondRewardsProvider>
  );
}
