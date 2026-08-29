import "server-only";

// Auctions — single-auction detail loader. Unlike getAuctions (board, LIVE
// only) this loads ANY non-DRAFT status so the detail page can show the
// settled winner + claim state. Bundles the top bidder, the seller badges,
// the winner handle, and the opening bid history.

import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import { toDisplay } from "./clientUnits";
import type { AuctionCurrency, AuctionDetailVM, BidRowVM, LootOddsVM } from "./types";

export async function getAuctionDetail(
  id: string,
  viewerId: string | null
): Promise<AuctionDetailVM | null> {
  const a = await prisma.auction.findFirst({
    where: { id, status: { not: "DRAFT" } },
    select: {
      id: true,
      kind: true,
      title: true,
      description: true,
      imageUrl: true,
      glyph: true,
      tier: true,
      currency: true,
      startPrice: true,
      minIncrement: true,
      reservePrice: true,
      currentBid: true,
      bidCount: true,
      endsAt: true,
      status: true,
      odds: true,
      sellerUserId: true,
      assetId: true,
      winnerUserId: true,
      winningBid: true,
      settledAt: true,
      claimExpiresAt: true,
      claimedAt: true,
      seller: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      winner: { select: { username: true } },
      bids: {
        orderBy: { createdAt: "desc" },
        take: 30,
        select: {
          id: true,
          amount: true,
          outbid: true,
          createdAt: true,
          bidder: { select: { username: true } },
        },
      },
    },
  });
  if (!a) return null;

  const currency = a.currency as AuctionCurrency;
  const current = a.currentBid ?? a.startPrice;
  let badges = new Map<string, import("@/components/org/BadgeIcon").UserBadge[]>();
  try {
    badges = await getBadgesForUsers([a.sellerUserId]);
  } catch {
    /* cosmetic */
  }

  const history: BidRowVM[] = a.bids.map((b) => ({
    id: b.id,
    bidder: b.bidder.username,
    amount: toDisplay(b.amount, currency),
    at: b.createdAt.toISOString(),
    outbid: b.outbid,
  }));

  return {
    id: a.id,
    kind: a.kind,
    title: a.title,
    description: a.description,
    imageUrl: a.imageUrl,
    glyph: a.glyph,
    tier: (a.tier as AuctionDetailVM["tier"]) ?? null,
    currency,
    currentBid: toDisplay(current, currency),
    minIncrement: toDisplay(a.minIncrement, currency),
    startPrice: toDisplay(a.startPrice, currency),
    reservePrice: a.reservePrice != null ? toDisplay(a.reservePrice, currency) : null,
    bids: a.bidCount,
    endsAt: a.endsAt.toISOString(),
    status: a.status as AuctionDetailVM["status"],
    reserveMet: a.reservePrice == null ? null : (a.currentBid ?? 0n) >= a.reservePrice,
    seller: {
      username: a.seller.username,
      displayName: a.seller.displayName,
      avatarUrl: a.seller.avatarUrl,
      badges: badges.get(a.sellerUserId) ?? [],
    },
    odds: (a.odds as LootOddsVM[] | null) ?? undefined,
    // assetId is seller-supplied and never checked on-chain, so no trust
    // claim is derived from it (full reasoning at the same field in
    // getAuctions.ts, changed in the same commit).
    verified: false,
    topBidder: a.bids.find((b) => !b.outbid)?.bidder.username ?? null,
    viewerIsSeller: !!viewerId && a.sellerUserId === viewerId,
    // detail-only
    winner: a.winner?.username ?? null,
    winningBid: a.winningBid != null ? toDisplay(a.winningBid, currency) : null,
    settledAt: a.settledAt?.toISOString() ?? null,
    claimExpiresAt: a.claimExpiresAt?.toISOString() ?? null,
    claimedAt: a.claimedAt?.toISOString() ?? null,
    viewerIsWinner: !!viewerId && a.winnerUserId === viewerId,
    history,
  } as AuctionDetailVM;
}
