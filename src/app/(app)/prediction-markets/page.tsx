// /prediction-markets — server entry for the prediction-markets
// page. Loads the OPEN market set and hands it off to the
// PredictionMarketsPageLayout client component, which owns the
// 3-column UX (LeftSidebar from AppShell | middle cue-card stack |
// right rail registered via the AppShell override context).
//
// `dynamic = "force-dynamic"` matches the feed page — these rows
// change on every bet, so the page should never be statically
// cached at build time.
//
// The fetch + card-mapping logic now lives in the shared helper
// getOpenPredictionMarkets() so this page and the Sigma Terminal
// "Sigma Predictions" tab (/launchpad) render identical payloads.

import { PredictionMarketsPageLayout } from "@/components/prediction-markets/PredictionMarketsPageLayout";
import { getOpenPredictionMarkets } from "@/lib/predictions/getOpenMarkets";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Prediction Markets · Sigma",
};

export default async function PredictionMarketsPage() {
  const markets = await getOpenPredictionMarkets();
  return <PredictionMarketsPageLayout markets={markets} />;
}
