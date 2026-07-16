// Auction detail (/diamonds/auctions/[id]) — a single auction, full screen.
// Thin server shell: loads the auction (any non-DRAFT status) + the viewer,
// hands it to the client AuctionDetailView. null → 404.
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getAuctionDetail } from "@/lib/auctions/getAuctionDetail";
import { AuctionDetailView } from "@/components/auctions/AuctionDetailView";

export const dynamic = "force-dynamic";

export default async function AuctionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const auction = await getAuctionDetail(id, user?.id ?? null);
  if (!auction) notFound();

  return <AuctionDetailView auction={auction} viewerId={user?.id ?? null} />;
}
