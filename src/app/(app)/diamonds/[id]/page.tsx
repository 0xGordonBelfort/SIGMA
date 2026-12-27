// Listing detail (/diamonds/[id]) — a single P2P diamond listing. Thin server
// shell: finds the listing in the assembled market and hands it to the client
// DiamondListingView. null → 404, same as /streams/[id].
//
// It also hands over the MARKET CONTEXT around the listing (the seller's other
// asks + where this tier's floor sits). Both are DERIVED from the same market
// the grid renders, so nothing here can disagree with the page you came from —
// and an empty market simply yields no context sections.
//
// A phone has it open over its own marketplace.
import { notFound, redirect } from "next/navigation";
import { getDiamondListingDetail } from "@/lib/diamonds/diamondMarketData";
import { getDemoMode } from "@/lib/demoModeServer";
import { DiamondListingView } from "@/components/diamonds/DiamondListingView";
import { likelyPhone } from "@/lib/likelyPhone";

export const dynamic = "force-dynamic";

export default async function DiamondListingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // A demo listing exists only with the viewer's demo switch on; off, its id
  // 404s like any listing that is not in the market.
  const detail = await getDiamondListingDetail(id, await getDemoMode());
  if (!detail) notFound();
  if (await likelyPhone()) redirect(`/diamonds?one=${encodeURIComponent(id)}`);

  return (
    <DiamondListingView
      listing={detail.listing}
      moreFromSeller={detail.moreFromSeller}
      tierStats={detail.tierStats}
    />
  );
}
