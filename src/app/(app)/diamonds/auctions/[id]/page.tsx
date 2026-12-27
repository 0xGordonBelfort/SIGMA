// Auction detail (/diamonds/auctions/[id]) — a single auction, full screen.
// Thin server shell: loads the auction (any non-DRAFT status) + the viewer,
// hands it to the client AuctionDetailView. null → 404.
//
// A phone has the ones it lists open over its own marketplace: those that can be
// bid on, and one the viewer has won and not claimed yet.
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getAuctionDetail } from "@/lib/auctions/getAuctionDetail";
import { AuctionDetailView } from "@/components/auctions/AuctionDetailView";
import { likelyPhone } from "@/lib/likelyPhone";

export const dynamic = "force-dynamic";

export default async function AuctionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const auction = await getAuctionDetail(id, user?.id ?? null);
  if (!auction) notFound();
  const { currency, status, viewerIsWinner, claimedAt, claimExpiresAt } = auction;
  const toClaim = viewerIsWinner && !claimedAt && (!claimExpiresAt || Date.parse(claimExpiresAt) > Date.now());
  if (currency === "DIAMONDS" && (status === "LIVE" || toClaim) && (await likelyPhone())) {
    redirect(`/diamonds?tab=auctions&one=${encodeURIComponent(id)}`);
  }

  return <AuctionDetailView auction={auction} viewerId={user?.id ?? null} />;
}
