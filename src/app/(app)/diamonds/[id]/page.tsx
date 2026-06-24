// Listing detail (/diamonds/[id]) — a single P2P diamond listing. Thin server
// shell: finds the listing in the assembled market and hands it to the client
// DiamondListingView. null → 404, same as /streams/[id].
import { notFound } from "next/navigation";
import { getDiamondListing } from "@/lib/diamonds/diamondMarketData";
import { DiamondListingView } from "@/components/diamonds/DiamondListingView";

export const dynamic = "force-dynamic";

export default async function DiamondListingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const listing = await getDiamondListing(id);
  if (!listing) notFound();

  return <DiamondListingView listing={listing} />;
}
