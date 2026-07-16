// Prediction Markets preview — DEV-ONLY no-auth route rendering the REAL
// MarketsView over the REAL open-market feed (getOpenPredictionMarkets,
// the same helper /prediction-markets uses). Hard-404s outside `next dev`.

import { notFound } from "next/navigation";
import { getMarketCards } from "@/lib/cuecards/data";
import { MarketsView } from "@/components/cuecards/MarketsView";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Prediction Markets — Preview",
};

export default async function MarketsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const items = await getMarketCards();
  return (
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 px-4 py-6 sm:px-7">
        <MarketsView items={items} />
      </div>
    </DiamondRewardsProvider>
  );
}
