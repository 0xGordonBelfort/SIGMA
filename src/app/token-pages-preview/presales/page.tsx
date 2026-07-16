// Pre-Sales preview — DEV-ONLY no-auth route rendering the REAL
// PreSalesView over REAL PUMP_MAX rows (same filter semantics as
// /api/launchpad/live?kind=presale). Hard-404s outside `next dev`.

import { notFound } from "next/navigation";
import { getPresaleCards } from "@/lib/cuecards/data";
import { PreSalesView } from "@/components/cuecards/PreSalesView";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Pre-Sales — Preview",
};

export default async function PreSalesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const items = await getPresaleCards();
  return (
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 px-4 py-6 sm:px-7">
        <PreSalesView items={items} />
      </div>
    </DiamondRewardsProvider>
  );
}
